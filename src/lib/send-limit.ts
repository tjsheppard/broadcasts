import type { PluginContext } from "emdash/plugin";

const SECONDS_BETWEEN = 30;
const PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Counts a test or preview email this person sends, or says why they cannot send one yet. The editor panel, the Appearance
 * tab and the preview page share this limit, and broadcasts are not part of it. Every attempt counts, also one that Resend
 * refuses. Of two requests at the same moment only one gets through.
 */
export async function countTestEmail(ctx: PluginContext, userId: string): Promise<string | null> {
    const key = `state:test-emails:${userId}`;
    const now = Date.now();
    const stored = await ctx.kv.getVersioned<number[]>(key);
    const sent = (stored?.value ?? []).filter((at) => at > now - DAY_MS);
    const wait = Math.ceil(((sent.at(-1) ?? 0) + SECONDS_BETWEEN * 1000 - now) / 1000);
    if (wait > 0) return `You just sent a test email. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`;
    if (sent.length >= PER_DAY) {
        return `You have sent ${PER_DAY} test emails in 24 hours, which is the most one person can send. Try again later.`;
    }
    const { applied } = await ctx.kv.compareAndSet(key, stored?.revision ?? null, [...sent, now]);
    return applied ? null : "A test email is already being sent.";
}
