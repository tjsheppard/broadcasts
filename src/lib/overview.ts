import type { Block } from "@emdash-cms/blocks";
import type { StorageCollection } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { content } from "./ctx.js";
import { getDismissed } from "./settings.js";
import { isStale, recordId } from "./state.js";
import type { BroadcastRecord, Settings } from "./types.js";
import { audienceLabel, divided, fmtTime } from "./ui.js";

type TableBlock = Extract<Block, { type: "table" }>;
type Row = Record<string, unknown>;

interface OverviewOptions {
    isAdmin: boolean;
    /** The most rows each list may show. */
    rows: number;
    sentCursor?: string;
}

const NAME = { key: "name", label: "Name" };
const AUDIENCE = { key: "audience", label: "Audience" };
const action = (key: string) => ({ key, label: "", format: "element" as const });

const entryLink = (collection: string, id: string) => ({
    type: "link",
    // A non-breaking space keeps the link on one line in a narrow column.
    label: "View\u00a0entry",
    target: { kind: "content", collection, id },
});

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

function unlinkButton(record: BroadcastRecord, provider: string) {
    return {
        type: "button",
        action_id: "unlink",
        label: "Unlink",
        style: "secondary",
        value: recordId(record.collection, record.entryId),
        confirm: {
            title: "Unlink this entry from its broadcast?",
            text: `The entry will forget it was ever sent and can be scheduled and emailed again, so subscribers may receive it twice. The broadcast in ${provider} is not deleted or changed.`,
            confirm: "Unlink",
            deny: "Cancel",
            style: "danger",
        },
    };
}

/** A heading, a line of help and a table. */
function list(title: string, help: string, table: Omit<TableBlock, "type">, more = false, back = false): Block[] {
    return [
        {
            type: "section",
            text: title,
            ...(back
                ? { accessory: { type: "button", action_id: "latest", label: "Back to latest", style: "secondary" } as const }
                : {}),
        },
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

export async function overviewBlocks(ctx: PluginContext, settings: Settings, options: OverviewOptions): Promise<Block[]> {
    const { isAdmin, rows, sentCursor } = options;
    const { provider } = settings;
    const store = ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
    const newest = (status: BroadcastRecord["status"], limit: number, cursor?: string) =>
        store.query({ where: { status }, orderBy: { updatedAt: "desc" }, limit, cursor });
    const [sending, lapsed, failed, approved, sent] = await Promise.all([
        newest("sending", rows + 1),
        newest("lapsed", rows + 1),
        newest("failed", rows + 1),
        newest("approved", 100),
        newest("sent", rows, sentCursor),
    ]);
    const approvedIds = new Set(approved.items.map(({ data }) => recordId(data.collection, data.entryId)));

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
        ...(await entriesWithoutBroadcast(ctx, settings, approvedIds)),
    ];

    if (attention.length + approved.items.length + sent.items.length === 0 && !sentCursor) {
        return [
            {
                type: "empty",
                title: "No broadcasts yet",
                description:
                    settings.enabledCollections.length > 0
                        ? "Open an entry and use its Send as broadcast panel. Scheduled and sent broadcasts are listed here."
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
                rows: approved.items.slice(0, rows).map(({ data }) => ({
                    name: data.title || data.entryId,
                    audience: audienceLabel(data),
                    when: fmtTime(data.sendAfter ?? data.updatedAt),
                    entry: entryLink(data.collection, data.entryId),
                })),
                page_action_id: "latest",
                empty_text: "No broadcasts are scheduled.",
            },
            approved.items.length > rows,
        ),
        list(
            "Sent",
            `Open one in ${provider.name} to see its deliveries.`,
            {
                columns: [
                    NAME,
                    AUDIENCE,
                    { key: "when", label: "Sent" },
                    action("entry"),
                    action("broadcast"),
                    ...(isAdmin ? [action("unlink")] : []),
                ],
                rows: sent.items.map(({ data }) => ({
                    name: data.title || data.entryId,
                    audience: audienceLabel(data),
                    when: fmtTime(data.sentAt ?? data.updatedAt),
                    entry: entryLink(data.collection, data.entryId),
                    ...(data.broadcastId
                        ? {
                              broadcast: {
                                  type: "link",
                                  label: `Open in ${provider.name}`,
                                  target: { kind: "external", url: provider.broadcastUrl(data.broadcastId) },
                              },
                          }
                        : {}),
                    ...(isAdmin ? { unlink: unlinkButton(data, provider.name) } : {}),
                })),
                ...(sent.hasMore && sent.cursor ? { next_cursor: sent.cursor } : {}),
                page_action_id: "sent_page",
                empty_text: "No broadcasts have been sent yet.",
            },
            false,
            sentCursor !== undefined,
        ),
    );
    return divided(lists);
}
