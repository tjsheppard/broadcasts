import { ProviderError, type FoundBroadcast, type HttpLike, type Provider, type ProviderClient } from "./provider.js";

const API = "https://api.resend.com";

interface ListResponse<T> {
    data?: T[];
    has_more?: boolean;
}

interface Named {
    id: string;
    name: string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Resend's own message, unless there is something more useful to say. */
function describe(status: number, name: string | undefined, message: string | undefined): string {
    if (name === "restricted_api_key") {
        return "The Resend API key is restricted. Use a key with Full access, or one that can read segments and topics and send broadcasts.";
    }
    if (name === "missing_api_key" || name === "invalid_api_key" || status === 401) {
        return "Resend rejected the API key. Check it in the Sending tab of Resend Broadcasts.";
    }
    if (status === 429) return "Resend is rate limiting requests. Try again in a moment.";
    return message ?? `Resend returned HTTP ${status}`;
}

export function createResendClient(http: HttpLike, apiKey: string, sleep = defaultSleep): ProviderClient {
    async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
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
            throw new ProviderError("Could not reach Resend.", method !== "GET");
        }

        let payload: unknown = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }

        if (!response.ok) {
            const { name, message } = (payload ?? {}) as { name?: string; message?: string };
            throw new ProviderError(describe(response.status, name, message), response.status >= 500 && method !== "GET");
        }
        return payload as T;
    }

    async function listAll<T extends { id: string }>(path: string, maxPages = 10): Promise<T[]> {
        const items: T[] = [];
        let after: string | undefined;
        for (let page = 0; page < maxPages; page++) {
            const query = `limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`;
            const response = await request<ListResponse<T>>("GET", `${path}?${query}`);
            const batch = response.data ?? [];
            items.push(...batch);
            const last = batch[batch.length - 1];
            if (!response.has_more || !last) break;
            after = last.id;
        }
        return items;
    }

    const listNamed = async (path: string) => (await listAll<Named>(path)).map(({ id, name }) => ({ id, name }));

    return {
        listSegments: () => listNamed("/segments"),

        listTopics: () => listNamed("/topics"),

        async sendBroadcast(broadcast) {
            const response = await request<{ id?: string }>("POST", "/broadcasts", {
                segment_id: broadcast.segmentId,
                ...(broadcast.topicId ? { topic_id: broadcast.topicId } : {}),
                from: broadcast.from,
                ...(broadcast.replyTo ? { reply_to: broadcast.replyTo } : {}),
                subject: broadcast.subject,
                html: broadcast.html,
                text: broadcast.text,
                name: broadcast.name,
                send: true,
            });
            if (!response || typeof response.id !== "string" || response.id.length === 0) {
                throw new ProviderError("Resend did not return a broadcast id", true);
            }
            return { id: response.id };
        },

        async findBroadcast(name): Promise<FoundBroadcast | null> {
            const broadcasts = await listAll<{ id: string; name?: string; status?: string; sent_at?: string | null }>(
                "/broadcasts",
                3,
            );
            const match = broadcasts.find((b) => b.name === name);
            if (!match) return null;
            const sentAt = new Date(match.sent_at ?? "");
            return {
                id: match.id,
                isDraft: match.status === "draft",
                ...(Number.isNaN(sentAt.getTime()) ? {} : { sentAt: sentAt.toISOString() }),
            };
        },

        async sendEmail({ from, to, subject, html, text }) {
            await request("POST", "/emails", { from, to: [to], subject, html, text });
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
    connect: (http, apiKey) => createResendClient(http, apiKey),
};
