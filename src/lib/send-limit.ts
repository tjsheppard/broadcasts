import type { PluginContext } from "emdash/plugin";

const SECONDS_BETWEEN = 60;
const PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

const limitKey = (userId: string) => `state:test-emails:${userId}`;
const secondsLeft = (sent: number[], now: number) => Math.max(0, Math.ceil(((sent.at(-1) ?? 0) + SECONDS_BETWEEN * 1000 - now) / 1000));

/** How many seconds this person still has to wait before the next test email. */
export async function testEmailWait(ctx: PluginContext, userId: string): Promise<number> {
    return secondsLeft((await ctx.kv.get<number[]>(limitKey(userId))) ?? [], Date.now());
}

const lastKey = (userId: string) => `state:last-test:${userId}`;

/** By then the email has long arrived, so nobody needs to be told that it went out. */
const RECENT_MS = 60 * 60 * 1000;

/** When this person last sent a test email that went out, or nothing when that was more than an hour ago. */
export async function lastTestAt(ctx: PluginContext, userId: string): Promise<string | null> {
    const at = await ctx.kv.get<string>(lastKey(userId));
    return at && Date.parse(at) > Date.now() - RECENT_MS ? at : null;
}

/** Keeps that time. The email has gone by now, so a failure here is only logged. */
export async function noteTestSent(ctx: PluginContext, userId: string): Promise<void> {
    try {
        await ctx.kv.set(lastKey(userId), new Date().toISOString());
    } catch (error) {
        ctx.log.warn("Could not keep the time of a test email", { error: String(error) });
    }
}

/**
 * Counts a test or preview email this person sends, or says why they cannot send one yet. The editor panel and the
 * preview page share this limit, and broadcasts are not part of it. Every attempt counts, also one that the provider refuses.
 * Of two requests at the same moment only one gets through.
 */
export async function countTestEmail(ctx: PluginContext, userId: string): Promise<string | null> {
    const key = limitKey(userId);
    const now = Date.now();
    const stored = await ctx.kv.getVersioned<number[]>(key);
    const sent = (stored?.value ?? []).filter((at) => at > now - DAY_MS);
    const wait = secondsLeft(sent, now);
    if (wait > 0) return `You just sent a test email. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`;
    if (sent.length >= PER_DAY) {
        return `You have sent ${PER_DAY} test emails in 24 hours, which is the most one person can send. Try again later.`;
    }
    const { applied } = await ctx.kv.compareAndSet(key, stored?.revision ?? null, [...sent, now]);
    return applied ? null : "A test email is already being sent.";
}
