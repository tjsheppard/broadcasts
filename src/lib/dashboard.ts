import type { Block } from "@emdash-cms/blocks";
import type { StorageCollection } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { loadPending } from "./overview.js";
import { loadResults, resultFields } from "./reports.js";
import { clientFor, loadSettings } from "./settings.js";
import type { BroadcastRecord } from "./types.js";
import { banner, broadcastsLink, fmtTime, NO_API_KEY } from "./ui.js";

/** How EmDash asks for the card on its dashboard, which is declared in emdash-plugin.jsonc. */
export const DASHBOARD_PAGE = "widget:latest";

const MANY = 10;

/** The last broadcast and how it did, the next one, and whether anything is stuck. */
export async function dashboardCard(ctx: PluginContext): Promise<Block[]> {
    const settings = await loadSettings(ctx);
    const client = clientFor(ctx, settings);
    if (!client) return [{ type: "context", text: NO_API_KEY }, broadcastsLink()];

    const store = ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
    const [{ attention, scheduled }, sent] = await Promise.all([
        loadPending(ctx, settings, MANY),
        store.query({ where: { status: "sent" }, orderBy: { sentAt: "desc" }, limit: 1 }),
    ]);
    const last = sent.items[0]?.data;
    const [next] = scheduled;
    const { results, problem } = await loadResults(client, last ? [last] : []);
    const found = results.get(last?.broadcastId ?? "");
    const stuck = attention.length >= MANY ? `${MANY} or more entries` : attention.length === 1 ? "One entry" : `${attention.length} entries`;

    return [
        ...(attention.length > 0 ? [banner(`${stuck} will not send until someone acts on ${attention.length === 1 ? "it" : "them"}.`, "alert", "Needs attention")] : []),
        ...(last
            ? [
                  { type: "section" as const, text: last.title || last.entryId },
                  { type: "context" as const, text: `Sent ${fmtTime(last.sentAt)}` },
                  found ? resultFields(found) : { type: "context" as const, text: problem ?? "Results can take 15 minutes to appear." },
              ]
            : [{ type: "context" as const, text: "No broadcasts have been sent yet." }]),
        { type: "divider" },
        { type: "context", text: next ? `Next: ${next.title || next.entryId}, ${fmtTime(next.sendAfter)}` : "Nothing is scheduled." },
        broadcastsLink(),
    ];
}
