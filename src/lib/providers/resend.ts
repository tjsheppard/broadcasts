import { ProviderError, type BroadcastResults, type FoundBroadcast, type HttpLike, type Provider, type ProviderClient } from "./provider.js";

const API = "https://api.resend.com";

interface ListResponse<T> {
    data?: T[];
    has_more?: boolean;
}

interface Named {
    id: string;
    name: string;
}

/** Resend's names for the numbers of a broadcast. */
const METRICS: Record<keyof BroadcastResults, string> = {
    sent: "sent",
    delivered: "delivered",
    opened: "unique_opened",
    clicked: "unique_clicked",
    unsubscribed: "unsubscribed",
    bounced: "bounced",
    complained: "complained",
};

const MAX_LINKS = 10;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Resend's own message, unless there is something more useful to say. Editors read it too, so it does not name Resend. */
function describe(status: number, name: string | undefined, message: string | undefined): string {
    if (name === "restricted_api_key") {
        return "This API key is restricted. An administrator needs to use one with full access.";
    }
    if (name === "missing_api_key" || name === "invalid_api_key" || status === 401) {
        return "The API key was rejected. An administrator can enter a new one in Broadcasts.";
    }
    if (status === 429) return "Too many requests at once. Try again in a moment.";
    return message ?? `The email service returned HTTP ${status}.`;
}

export function createResendClient(http: HttpLike, apiKey: string, sleep = defaultSleep): ProviderClient {
    async function request<T>(method: string, path: string, body?: unknown): Promise<T | null> {
        const init: RequestInit = {
            method,
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        };

        let response: Response;
        try {
            response = await http.fetch(`${API}${path}`, init);
            if (response.status === 429) {
                const retryAfter = Number(response.headers.get("retry-after"));
                const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 600;
                await sleep(Math.min(wait, 2000));
                response = await http.fetch(`${API}${path}`, init);
            }
        } catch {
            throw new ProviderError("The email service could not be reached.", method !== "GET");
        }

        let payload: unknown = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }

        if (!response.ok) {
            const { name, message } = (payload ?? {}) as { name?: string; message?: string };
            throw new ProviderError(describe(response.status, name, message), response.status >= 500 && method !== "GET", response.status === 404);
        }
        return payload as T;
    }

    /** Null when Resend has nothing under that id, for example because someone deleted it. */
    const ifExists = <T>(result: Promise<T>): Promise<T | null> =>
        result.catch((error: unknown) => {
            if (error instanceof ProviderError && error.missing) return null;
            throw error;
        });

    const broadcastPath = (id: string) => `/broadcasts/${encodeURIComponent(id)}`;

    async function listAll<T extends { id: string }>(path: string, maxPages = 10): Promise<T[]> {
        const items: T[] = [];
        let after: string | undefined;
        for (let page = 0; page < maxPages; page++) {
            const query = `limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`;
            const response = await request<ListResponse<T>>("GET", `${path}?${query}`);
            const batch = response?.data ?? [];
            items.push(...batch);
            const last = batch[batch.length - 1];
            if (!response?.has_more || !last) break;
            after = last.id;
        }
        return items;
    }

    const listNamed = async (path: string) => (await listAll<Named>(path)).map(({ id, name }) => ({ id, name }));

    return {
        listSegments: () => listNamed("/segments"),

        listTopics: () => listNamed("/topics"),

        async createBroadcast(broadcast) {
            const response = await request<{ id?: string }>("POST", "/broadcasts", {
                segment_id: broadcast.segmentId,
                ...(broadcast.topicId ? { topic_id: broadcast.topicId } : {}),
                from: broadcast.from,
                ...(broadcast.replyTo ? { reply_to: broadcast.replyTo } : {}),
                subject: broadcast.subject,
                html: broadcast.html,
                text: broadcast.text,
                name: broadcast.name,
            });
            if (!response?.id) throw new ProviderError("The email service did not confirm the broadcast.");
            return { id: response.id };
        },

        async sendBroadcast(id) {
            await request("POST", `${broadcastPath(id)}/send`, {});
        },

        async getBroadcast(id): Promise<FoundBroadcast | null> {
            const broadcast = await ifExists(request<{ status?: string; sent_at?: string | null }>("GET", broadcastPath(id)));
            if (!broadcast) return null;
            const sentAt = new Date(broadcast.sent_at ?? "");
            return {
                isDraft: broadcast.status === "draft",
                ...(Number.isNaN(sentAt.getTime()) ? {} : { sentAt: sentAt.toISOString() }),
            };
        },

        async deleteBroadcast(id) {
            await ifExists(request("DELETE", broadcastPath(id)));
        },

        async sendEmail({ from, to, subject, html, text }) {
            await request("POST", "/emails", { from, to: [to], subject, html, text });
        },

        async subscribe(email, segmentIds, topicIds) {
            const path = `/contacts/${encodeURIComponent(email)}`;
            const contact = await ifExists(request<{ unsubscribed?: boolean }>("GET", path));
            // Someone who gets nothing now should only get what they ask for. Other subjects can be on for everyone, or be what they left.
            const others = !contact || contact.unsubscribed ? (await listAll("/topics")).filter(({ id }) => !topicIds.includes(id)) : [];
            const topics = [...topicIds.map((id) => ({ id, subscription: "opt_in" })), ...others.map(({ id }) => ({ id, subscription: "opt_out" }))];
            if (!contact) {
                await request("POST", "/contacts", { email, unsubscribed: false, segments: segmentIds.map((id) => ({ id })), topics });
                return;
            }
            // Topics first, so that nobody is in a segment without one when Resend fails halfway.
            await request("PATCH", `${path}/topics`, topics);
            const inside = new Set((await listAll(`${path}/segments`)).map(({ id }) => id));
            for (const id of segmentIds) if (!inside.has(id)) await request("POST", `${path}/segments/${encodeURIComponent(id)}`);
            if (contact.unsubscribed) await request("PATCH", path, { unsubscribed: false });
        },

        async getResults(ids, since) {
            // Without a start, Resend only looks at the last seven days.
            const query = `start_date=${since}&dimensions=broadcast&metrics=${Object.values(METRICS).join(",")}&broadcast_id=${ids.map(encodeURIComponent).join(",")}`;
            const response = await request<ListResponse<Record<string, unknown>>>("GET", `/emails/metrics?${query}`);
            return new Map(
                (response?.data ?? []).map((row) => [
                    String(row.broadcast_id),
                    Object.fromEntries(Object.entries(METRICS).map(([key, metric]) => [key, Number(row[metric]) || 0])) as unknown as BroadcastResults,
                ]),
            );
        },

        async listClickedLinks(id) {
            const response = await request<ListResponse<{ url: string; clicks: number; unique_clicks: number }>>("GET", `${broadcastPath(id)}/clicked-links?limit=${MAX_LINKS}`);
            return (response?.data ?? []).map((link) => ({ url: link.url, clicks: link.clicks, people: link.unique_clicks }));
        },

        async countSubscribers(segmentId, after) {
            const query = `limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`;
            const response = await request<ListResponse<{ id: string; unsubscribed?: boolean }>>("GET", `/segments/${encodeURIComponent(segmentId)}/contacts?${query}`);
            const people = response?.data ?? [];
            const next = response?.has_more ? people.at(-1)?.id : undefined;
            return { count: people.filter((person) => !person.unsubscribed).length, ...(next ? { next } : {}) };
        },
    };
}

export const resend: Provider = {
    name: "Resend",
    apiKeysUrl: "https://resend.com/api-keys",
    apiKeyPlaceholder: "re_...",
    unsubscribeUrl: "{{{RESEND_UNSUBSCRIBE_URL}}}",
    maxNameLength: 70,
    broadcastUrl: (id) => `https://resend.com/broadcasts/${encodeURIComponent(id)}`,
    trackingUrl: "https://resend.com/docs/dashboard/domains/tracking",
    connect: (http, apiKey) => createResendClient(http, apiKey),
};
