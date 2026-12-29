import type { Block } from "@emdash-cms/blocks";
import type { PluginContext } from "emdash/plugin";
import type { AudienceItem, ProviderClient } from "./providers/provider.js";
import { fmtNumber, fmtTime } from "./ui.js";

/**
 * The provider has no total to ask for, so subscribers are counted a page of people at a time. Only the numbers are kept.
 * EmDash allows a plugin 30 calls per request, so a long list takes more than one press of the button.
 */
const PAGES_PER_PRESS = 18;
/** By then too much can have changed to go on with a count that was left halfway. */
const UNFINISHED_MS = 60 * 60 * 1000;

const KEY = "cache:subscribers";

interface Count extends AudienceItem {
    count: number;
}

interface Counted {
    /** The last count that was finished. */
    last?: { at: string; segments: Count[] };
    /** One that is not. `after` is where the last of its segments was left, and absent once that one is done. */
    going?: { startedAt: number; segments: Count[]; after?: string };
}

const load = async (ctx: PluginContext): Promise<Counted> => (await ctx.kv.get<Counted>(KEY)) ?? {};

/** For when the site is connected to another account. */
export const forgetSubscribers = (ctx: PluginContext) => ctx.kv.delete(KEY);

/** Counts on from where the last press got to. What was counted is kept when the provider fails halfway. */
export async function countSubscribers(ctx: PluginContext, client: ProviderClient, segments: AudienceItem[]): Promise<{ finished: boolean }> {
    const counted = await load(ctx);
    const fresh = counted.going && Date.now() - counted.going.startedAt < UNFINISHED_MS;
    const going = fresh && counted.going ? counted.going : { startedAt: Date.now(), segments: [] };
    let pages = 0;
    try {
        for (const { id, name } of segments) {
            let item = going.segments.find((segment) => segment.id === id);
            if (item && !(going.after && item === going.segments.at(-1))) continue;
            if (pages >= PAGES_PER_PRESS) break;
            if (!item) going.segments.push((item = { id, name, count: 0 }));
            do {
                const page = await client.countSubscribers(id, going.after);
                item.count += page.count;
                going.after = page.next;
                pages++;
            } while (going.after && pages < PAGES_PER_PRESS);
            if (going.after) break;
        }
    } catch (error) {
        // A segment that was not reached must not show as empty.
        if (!going.after) going.segments = going.segments.slice(0, -1);
        await ctx.kv.set(KEY, { ...counted, going });
        throw error;
    }
    const finished = !going.after && segments.every(({ id }) => going.segments.some((segment) => segment.id === id));
    await ctx.kv.set(KEY, finished ? { last: { at: new Date().toISOString(), segments: going.segments } } : { ...counted, going });
    return { finished };
}

/** The last count and the button for a new one, at the end of the Reports tab and on the page that button leads to. */
export async function subscribersBlocks(ctx: PluginContext, client: ProviderClient | null): Promise<Block[]> {
    const { last, going } = await load(ctx);
    const unfinished = going && Date.now() - going.startedAt < UNFINISHED_MS;
    const soFar = unfinished ? going.segments.reduce((sum, segment) => sum + segment.count, 0) : 0;
    return [
        { type: "section", text: "Subscribers" },
        {
            type: "context",
            text: `How many people are in each segment, without those who unsubscribed from everything. Someone in two segments counts in both.${last ? ` Counted ${fmtTime(last.at)}.` : ""}`,
        },
        ...(last
            ? [
                  {
                      type: "table" as const,
                      columns: [
                          { key: "name", label: "Segment" },
                          { key: "count", label: "Subscribers" },
                      ],
                      rows: last.segments.slice(0, MAX_SEGMENTS).map(({ name, count }) => ({ name, count: fmtNumber(count) })),
                      page_action_id: "reports",
                      empty_text: "There are no segments yet.",
                  },
              ]
            : []),
        ...(unfinished ? [{ type: "context" as const, text: `${fmtNumber(soFar)} counted so far. Long lists take a few presses.` }] : []),
        ...(client
            ? [
                  {
                      type: "actions" as const,
                      elements: [
                          {
                              type: "button" as const,
                              action_id: "count_subscribers",
                              label: unfinished ? "Keep counting" : last ? "Count again" : "Count subscribers",
                              style: "secondary" as const,
                          },
                      ],
                  },
              ]
            : []),
    ];
}

/** EmDash limits how much one page can hold. */
const MAX_SEGMENTS = 30;
