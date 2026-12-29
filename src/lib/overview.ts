import type { Block } from "@emdash-cms/blocks";
import type { StorageCollection } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { content } from "./ctx.js";
import { getDismissed } from "./settings.js";
import { isStale, recordId } from "./state.js";
import type { BroadcastRecord, Settings } from "./types.js";
import { audienceLabel, divided, entryLink, fmtTime } from "./ui.js";

type TableBlock = Extract<Block, { type: "table" }>;
type Row = Record<string, unknown>;

const NAME = { key: "name", label: "Name" };
const AUDIENCE = { key: "audience", label: "Audience" };
const action = (key: string) => ({ key, label: "", format: "element" as const });

function retryButton(record: BroadcastRecord) {
    return {
        type: "button",
        action_id: "retry",
        label: "Retry",
        style: "secondary",
        value: recordId(record.collection, record.entryId),
        confirm: {
            title: "Retry sending?",
            text: "This sends the email as it was scheduled, unless it already went out the first time.",
            confirm: "Retry",
            deny: "Cancel",
            style: "danger",
        },
    };
}

const clearButton = (id: string) => ({
    type: "button",
    action_id: "clear",
    label: "Clear",
    style: "secondary",
    value: id,
    confirm: {
        title: "Clear this entry?",
        text: "Nothing is sent. The entry leaves this list, and the segment, subject and other broadcast choices saved for it are forgotten. The entry itself does not change, and you can still send it later.",
        confirm: "Clear",
        deny: "Cancel",
    },
});

/** A heading, a line of help and a table. */
function list(title: string, help: string, table: Omit<TableBlock, "type">, more = false): Block[] {
    return [
        { type: "section", text: title },
        { type: "context", text: more ? `${help} Showing the first ${table.rows.length}.` : help },
        { type: "table", ...table },
    ];
}

/** Scheduled entries that nobody has scheduled a broadcast for. */
async function entriesWithoutBroadcast(ctx: PluginContext, settings: Settings, approved: Set<string>): Promise<Row[]> {
    const rows: Row[] = [];
    const dismissed = await getDismissed(ctx);
    for (const slug of settings.enabledCollections) {
        const result = await content(ctx).list(slug, { where: { status: "scheduled" }, limit: 100 });
        for (const item of result.items) {
            const id = recordId(slug, item.id);
            if (approved.has(id) || (item.scheduledAt && dismissed[id] === item.scheduledAt)) continue;
            const title = item.data[settings.fieldMaps[slug]?.title ?? "title"];
            rows.push({
                name: typeof title === "string" && title ? title : (item.slug ?? item.id),
                status: "No broadcast",
                detail: "The entry is scheduled, but no email will go out with it.",
                when: fmtTime(item.scheduledAt),
                entry: entryLink(slug, item.id),
                clear: clearButton(id),
            });
        }
    }
    return rows;
}

interface Pending {
    /** What will not send until someone acts on it, with the most recent first. */
    attention: Row[];
    /** What is scheduled, with the first to go out on top. */
    scheduled: BroadcastRecord[];
}

/** Everything that has not been sent. `limit` is how many of each kind of problem to look for. */
export async function loadPending(ctx: PluginContext, settings: Settings, limit: number): Promise<Pending> {
    const store = ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
    const newest = (status: BroadcastRecord["status"], most: number) => store.query({ where: { status }, orderBy: { updatedAt: "desc" }, limit: most });
    const [sending, lapsed, failed, approved] = await Promise.all([newest("sending", limit), newest("lapsed", limit), newest("failed", limit), newest("approved", 100)]);
    const scheduled = approved.items.map(({ data }) => data).sort((a, b) => (a.sendAfter ?? "").localeCompare(b.sendAfter ?? ""));

    const stopped = (status: string, record: BroadcastRecord): Row => ({
        name: record.title || record.entryId,
        status,
        detail: record.error ?? "",
        when: fmtTime(record.sendAfter ?? record.updatedAt),
        entry: entryLink(record.collection, record.entryId),
        ...(record.status === "lapsed" ? {} : { retry: retryButton(record) }),
        clear: clearButton(recordId(record.collection, record.entryId)),
    });
    const interrupted = "The send did not finish. Retry checks whether the email went out before sending it.";
    const attention = [
        ...sending.items.filter(({ data }) => isStale(data)).map(({ data }) => stopped("Interrupted", { ...data, error: interrupted })),
        ...failed.items.map(({ data }) => stopped("Failed", data)),
        ...lapsed.items.map(({ data }) => stopped("Lapsed", data)),
        ...(await entriesWithoutBroadcast(ctx, settings, new Set(scheduled.map((record) => recordId(record.collection, record.entryId))))),
    ];
    return { attention, scheduled };
}

/** What still has to happen. What was sent is in the Reports tab. `rows` is the most each list may show. */
export async function overviewBlocks(ctx: PluginContext, settings: Settings, rows: number): Promise<Block[]> {
    const { attention, scheduled } = await loadPending(ctx, settings, rows + 1);
    if (attention.length + scheduled.length === 0) {
        return [
            {
                type: "empty",
                title: "Nothing is scheduled",
                description:
                    settings.enabledCollections.length > 0
                        ? "Open an entry and use its Send as broadcast panel. Scheduled broadcasts are listed here, and sent ones in Reports."
                        : "First choose which collections can send broadcasts, in the Collections tab. An administrator can do this.",
            },
        ];
    }

    const lists: Block[][] = [];
    if (attention.length > 0) {
        lists.push(
            list(
                "Needs attention",
                "These will not send until someone acts on them.",
                {
                    columns: [
                        NAME,
                        { key: "status", label: "Status", format: "badge" },
                        { key: "detail", label: "Reason" },
                        { key: "when", label: "Date" },
                        action("entry"),
                        action("retry"),
                        action("clear"),
                    ],
                    rows: attention.slice(0, rows),
                    page_action_id: "latest",
                },
                attention.length > rows,
            ),
        );
    }
    lists.push(
        list(
            "Scheduled",
            "Each one sends when its entry publishes.",
            {
                columns: [NAME, AUDIENCE, { key: "when", label: "Sends" }, action("entry")],
                rows: scheduled.slice(0, rows).map((record) => ({
                    name: record.title || record.entryId,
                    audience: audienceLabel(record),
                    when: fmtTime(record.sendAfter ?? record.updatedAt),
                    entry: entryLink(record.collection, record.entryId),
                })),
                page_action_id: "latest",
                empty_text: "No broadcasts are scheduled.",
            },
            scheduled.length > rows,
        ),
    );
    return divided(lists);
}
