import { describe, expect, it } from "vitest";
import { ProviderError } from "../src/lib/providers/provider";
import { createResendClient } from "../src/lib/providers/resend";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function fakeHttp(...responses: Array<Response | Error>) {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const queue = [...responses];
    return {
        calls,
        http: {
            async fetch(url: string, init?: RequestInit) {
                calls.push({ url, init });
                const next = queue.shift();
                if (!next) throw new Error("unexpected request");
                if (next instanceof Error) throw next;
                return next;
            },
        },
    };
}

const noSleep = async () => { };

describe("resend client", () => {
    it("pages through segments", async () => {
        const { http, calls } = fakeHttp(
            json({ data: [{ id: "a", name: "A" }], has_more: true }),
            json({ data: [{ id: "b", name: "B" }], has_more: false }),
        );
        const segments = await createResendClient(http, "key", noSleep).listSegments();
        expect(segments.map((s) => s.id)).toEqual(["a", "b"]);
        expect(calls[1].url).toBe("https://api.resend.com/segments?limit=100&after=a");
    });

    const BROADCAST = { segmentId: "seg", topicId: "top", from: "a@b.c", subject: "S", html: "<p>x</p>", text: "x", name: "N" };

    it("creates a broadcast as a draft, and sends it by its id", async () => {
        const { http, calls } = fakeHttp(json({ id: "bc_1" }), new Response(null));
        const client = createResendClient(http, "key", noSleep);
        expect(await client.createBroadcast(BROADCAST)).toEqual({ id: "bc_1" });
        const body = JSON.parse(String(calls[0].init?.body));
        expect(body).toMatchObject({ segment_id: "seg", topic_id: "top", name: "N" });
        expect(body.send).toBeUndefined();
        expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer key");

        await client.sendBroadcast("bc_1");
        expect(calls[1]).toMatchObject({ url: "https://api.resend.com/broadcasts/bc_1/send", init: { method: "POST" } });
    });

    it("retries once after a 429", async () => {
        const { http, calls } = fakeHttp(json({ message: "slow" }, 429, { "retry-after": "1" }), json({ data: [] }));
        await createResendClient(http, "key", noSleep).listTopics();
        expect(calls.length).toBe(2);
    });

    it("maps restricted keys to a helpful message without leaking the key", async () => {
        const { http } = fakeHttp(json({ name: "restricted_api_key", message: "nope" }, 401));
        const error = await createResendClient(http, "re_secret", noSleep)
            .listSegments()
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ProviderError);
        expect((error as ProviderError).message).toContain("restricted");
        expect((error as ProviderError).message).not.toContain("re_secret");
    });

    it("flags 5xx and network failures on writes as uncertain", async () => {
        const send = (http: Parameters<typeof createResendClient>[0]) =>
            createResendClient(http, "k", noSleep).sendBroadcast("bc_1").catch((e: unknown) => e) as Promise<ProviderError>;
        expect((await send(fakeHttp(json({ message: "boom" }, 500)).http)).uncertain).toBe(true);
        expect((await send(fakeHttp(new Error("socket closed")).http)).uncertain).toBe(true);
        expect((await send(fakeHttp(json({ message: "invalid" }, 422)).http)).uncertain).toBe(false);
    });

    it("reads the numbers of each broadcast, counting every email once", async () => {
        const { http, calls } = fakeHttp(json({ data: [{ broadcast_id: "a", sent: 10, delivered: 9, unique_opened: 4, unique_clicked: 2, unsubscribed: 1, bounced: 1 }] }));
        const results = await createResendClient(http, "k", noSleep).getResults(["a", "b"], "2026-01-01");
        expect([...results]).toEqual([["a", { sent: 10, delivered: 9, opened: 4, clicked: 2, unsubscribed: 1, bounced: 1, complained: 0 }]]);
        const url = new URL(calls[0].url);
        expect(url.pathname).toBe("/emails/metrics");
        expect(Object.fromEntries(url.searchParams)).toEqual({
            start_date: "2026-01-01",
            dimensions: "broadcast",
            metrics: "sent,delivered,unique_opened,unique_clicked,unsubscribed,bounced,complained",
            broadcast_id: "a,b",
        });
    });

    it("tells a draft from a broadcast that went out and from one that is gone", async () => {
        const { http } = fakeHttp(json({ status: "draft", sent_at: null }), json({ status: "sent", sent_at: "2026-12-01 09:00:00+00" }), json({ message: "gone" }, 404), json({}, 404), json({}, 500));
        const client = createResendClient(http, "k", noSleep);
        expect(await client.getBroadcast("x")).toEqual({ isDraft: true });
        expect(await client.getBroadcast("x")).toEqual({ isDraft: false, sentAt: "2026-12-01T09:00:00.000Z" });
        expect(await client.getBroadcast("x")).toBeNull();
        await client.deleteBroadcast("x");
        await expect(client.getBroadcast("x")).rejects.toThrow("HTTP 500");
    });
});
