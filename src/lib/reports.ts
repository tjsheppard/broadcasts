import type { Block } from "@emdash-cms/blocks";
import type { StorageCollection } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { describeError, type BroadcastResults, type ClickedLink, type ProviderClient } from "./providers/provider.js";
import { recordId } from "./state.js";
import { subscribersBlocks } from "./subscribers.js";
import type { BroadcastRecord, Settings } from "./types.js";
import { audienceLabel, banner, entryLink, fmtDate, fmtNumber, fmtTime } from "./ui.js";

type Stat = Extract<Block, { type: "stats" }>["items"][number];

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------

/** The days a report is about, both included, in UTC like every time in EmDash. */
export interface Period {
    /** A key of `PRESETS`, or two dates joined by an underscore. Buttons carry it, so nothing has to be saved. */
    value: string;
    label: string;
    from: string;
    to: string;
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

const PRESETS: Record<string, { label: string; days(now: Date): [string, string] }> = {
    "30d": { label: "Last 30 days", days: (now) => [day(now.getTime() - 29 * DAY_MS), day(now.getTime())] },
    "90d": { label: "Last 90 days", days: (now) => [day(now.getTime() - 89 * DAY_MS), day(now.getTime())] },
    "12m": { label: "Last 12 months", days: (now) => [day(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate() + 1)), day(now.getTime())] },
    year: { label: "This year", days: (now) => [`${now.getUTCFullYear()}-01-01`, day(now.getTime())] },
    last_year: { label: "Last year", days: (now) => [`${now.getUTCFullYear() - 1}-01-01`, `${now.getUTCFullYear() - 1}-12-31`] },
};

const DEFAULT_PERIOD = "12m";

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && day(Date.parse(value)) === value;

/** The two dates someone filled in, or null when they are not a period. */
export function customPeriod(from: string, to: string): Period | null {
    if (!isDay(from) || !isDay(to) || from > to) return null;
    return { value: `${from}_${to}`, label: `${fmtDate(from)} to ${fmtDate(to)}`, from, to };
}

/** Anything that is not a period gives the usual one. */
export function parsePeriod(value: unknown): Period {
    const text = typeof value === "string" ? value : "";
    const [first = "", second = ""] = text.split("_");
    const custom = customPeriod(first, second);
    if (custom) return custom;
    const key = Object.hasOwn(PRESETS, text) ? text : DEFAULT_PERIOD;
    const [from, to] = PRESETS[key].days(new Date());
    return { value: key, label: PRESETS[key].label, from, to };
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const PAGE = 100;
/** Each page takes two of the calls that EmDash allows a plugin per request. */
const MAX_PAGES = 2;

interface Report {
    /** Newest first. */
    records: BroadcastRecord[];
    /** Whether the period has more than fit in a report. */
    more: boolean;
    results: Map<string, BroadcastResults>;
    problem: string | null;
}

/** The results of these broadcasts, by broadcast id. Without them the page still works, so a failure is only words. */
export async function loadResults(client: ProviderClient | null, records: BroadcastRecord[]): Promise<Pick<Report, "results" | "problem">> {
    const known = records.filter((record) => record.broadcastId);
    if (!client || known.length === 0) return { results: new Map(), problem: null };
    // The clock here can be ahead of the provider's.
    const since = day(Math.min(...known.map((record) => Date.parse(record.sentAt ?? record.updatedAt))) - DAY_MS);
    try {
        return { results: await client.getResults(known.map((record) => record.broadcastId as string), since), problem: null };
    } catch (error) {
        return { results: new Map(), problem: `The results could not be loaded. ${describeError(error)}` };
    }
}

async function loadReport(ctx: PluginContext, client: ProviderClient | null, period: Period): Promise<Report> {
    const store = ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
    const records: BroadcastRecord[] = [];
    const loading: Array<ReturnType<typeof loadResults>> = [];
    let cursor: string | undefined;
    let more = true;
    for (let page = 0; page < MAX_PAGES && more; page++) {
        const found = await store.query({
            where: { status: "sent", sentAt: { gte: period.from, lt: day(Date.parse(period.to) + DAY_MS) } },
            orderBy: { sentAt: "desc" },
            limit: PAGE,
            cursor,
        });
        const batch = found.items.map(({ data }) => data);
        records.push(...batch);
        loading.push(loadResults(client, batch));
        cursor = found.cursor;
        more = found.hasMore && cursor !== undefined;
    }
    const loaded = await Promise.all(loading);
    return {
        records,
        more,
        results: new Map(loaded.flatMap(({ results }) => [...results])),
        problem: loaded.find(({ problem }) => problem)?.problem ?? null,
    };
}

function addUp(all: BroadcastResults[]): BroadcastResults {
    const total: BroadcastResults = { sent: 0, delivered: 0, opened: 0, clicked: 0, unsubscribed: 0, bounced: 0, complained: 0 };
    for (const results of all) for (const key of Object.keys(total) as Array<keyof BroadcastResults>) total[key] += results[key];
    return total;
}

const PERCENT = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });
const share = (part: number, whole: number) => {
    if (whole <= 0) return "";
    // Rounding must not turn something into nothing.
    return part > 0 && part / whole < 0.0005 ? "under 0.1%" : PERCENT.format(part / whole);
};
const withShare = (part: number, whole: number) => `${fmtNumber(part)}${part > 0 && whole > 0 ? ` (${share(part, whole)})` : ""}`;

/** The numbers of a broadcast in few words, for the narrow places. */
export function resultFields(results: BroadcastResults): Block {
    const { delivered } = results;
    return {
        type: "fields",
        fields: [
            { label: "Delivered", value: fmtNumber(delivered) },
            { label: "Opened", value: withShare(results.opened, delivered) },
            { label: "Clicked", value: withShare(results.clicked, delivered) },
            { label: "Unsubscribed", value: withShare(results.unsubscribed, delivered) },
        ],
    };
}

const ofDelivered = (part: number, { delivered }: BroadcastResults) => (delivered > 0 ? { description: `${share(part, delivered)} of delivered` } : {});

/** EmDash keeps the cards of one block on one line, so there are never more than three in it. */
function cards(first: Stat, results: BroadcastResults): Block[] {
    return [
        {
            type: "stats",
            items: [
                first,
                { label: "Opened", value: fmtNumber(results.opened), ...ofDelivered(results.opened, results) },
                { label: "Clicked", value: fmtNumber(results.clicked), ...ofDelivered(results.clicked, results) },
            ],
        },
        {
            type: "stats",
            items: [
                { label: "Unsubscribed", value: fmtNumber(results.unsubscribed), ...ofDelivered(results.unsubscribed, results) },
                { label: "Bounced", value: fmtNumber(results.bounced), ...(results.sent > 0 ? { description: `${share(results.bounced, results.sent)} of sent` } : {}) },
                { label: "Marked as spam", value: fmtNumber(results.complained), ...ofDelivered(results.complained, results) },
            ],
        },
    ];
}

const deliveredCard = (results: BroadcastResults): Stat => ({
    label: "Delivered",
    value: fmtNumber(results.delivered),
    ...(results.sent > 0 ? { description: `${share(results.delivered, results.sent)} of ${fmtNumber(results.sent)} sent` } : {}),
});

/** How far to trust the numbers, and why there may be none: the provider only counts opens and clicks when it is told to. */
function aboutNumbers(settings: Settings, results: BroadcastResults, isAdmin: boolean): Block[] {
    const { name, trackingUrl } = settings.provider;
    const missing = [...(results.opened === 0 ? ["opens"] : []), ...(results.clicked === 0 ? ["clicks"] : [])].join(" or ");
    const about: Block = {
        type: "context",
        text: "Numbers can be 15 minutes behind. Opened and clicked count each email once. Opens are an estimate, as some email apps load every picture and others none.",
    };
    if (!missing || results.delivered === 0) return [about];
    return [
        about,
        {
            type: "context",
            text: isAdmin
                ? `No ${missing} were counted. ${name} only counts them once tracking is on for your domain, and only in emails sent after that.`
                : `No ${missing} were counted. An administrator can check whether they are being tracked.`,
        },
        ...(isAdmin
            ? [{ type: "actions" as const, elements: [{ type: "link" as const, label: "How to turn on tracking", target: { kind: "external" as const, url: trackingUrl }, appearance: "inline" as const }] }]
            : []),
    ];
}

// ---------------------------------------------------------------------------
// Reports tab
// ---------------------------------------------------------------------------

export const REPORT_PAGE_ACTION = "report_page";

interface ReportOptions {
    isAdmin: boolean;
    period: Period;
    /** How many of the newest broadcasts to skip in the list. */
    offset: number;
    rows: number;
}

/** What `REPORT_PAGE_ACTION`, `reports` and `results` carry, so that a button leads back to the same report. */
export const joinPeriod = (value: string | number, period: string) => `${value}|${period}`;

export function splitPeriod(joined: unknown): { value: string; period: Period } {
    const text = typeof joined === "string" ? joined : "";
    const at = text.lastIndexOf("|");
    return { value: text.slice(0, Math.max(at, 0)), period: parsePeriod(text.slice(at + 1)) };
}

function periodBlocks(period: Period): Block[] {
    const custom = !Object.hasOwn(PRESETS, period.value);
    return [
        { type: "section", text: "Results" },
        { type: "context", text: `Broadcasts sent from ${fmtDate(period.from)} to ${fmtDate(period.to)}.` },
        {
            type: "actions",
            elements: [
                {
                    type: "menu",
                    action_id: "report_period",
                    label: custom ? "Your own dates" : period.label,
                    items: Object.entries(PRESETS).map(([value, { label }]) => ({ label, value })),
                    style: "secondary",
                },
            ],
        },
        {
            type: "accordion",
            label: "Choose your own dates",
            default_open: custom,
            blocks: [
                {
                    type: "form",
                    // A new period has to replace what is in the fields.
                    block_id: `dates:${period.value}`,
                    fields: [
                        { type: "date_input", action_id: "from", label: "From", initial_value: period.from },
                        { type: "date_input", action_id: "to", label: "To", initial_value: period.to },
                    ],
                    submit: { label: "Show these dates", action_id: "report_dates" },
                },
            ],
        },
    ];
}

export async function reportBlocks(ctx: PluginContext, settings: Settings, client: ProviderClient | null, options: ReportOptions): Promise<Block[]> {
    const { isAdmin, period, offset, rows } = options;
    const { records, more, results, problem } = await loadReport(ctx, client, period);
    const total = addUp([...results.values()]);
    const shown = records.slice(offset, offset + rows);
    const next = offset + rows;
    const last: Block[] = [{ type: "divider" }, ...(await subscribersBlocks(ctx, client))];

    if (records.length === 0) {
        return [...periodBlocks(period), { type: "empty", title: "No broadcasts in this period", description: "Choose other dates to see more.", size: "sm" }, ...last];
    }
    return [
        ...periodBlocks(period),
        ...(problem ? [banner(problem, "alert")] : []),
        ...(results.size > 0 ? [...cards(deliveredCard(total), total), ...aboutNumbers(settings, total, isAdmin)] : []),
        {
            type: "section",
            text: `${fmtNumber(records.length)}${more ? "+" : ""} ${records.length === 1 ? "broadcast" : "broadcasts"}`,
            ...(offset > 0
                ? { accessory: { type: "button", action_id: "reports", label: "Back to latest", style: "secondary", value: period.value } as const }
                : {}),
        },
        ...(more ? [{ type: "context" as const, text: `A report covers up to ${records.length} broadcasts, so these are the newest. Choose a shorter period to see the others.` }] : []),
        {
            type: "table",
            columns: [
                { key: "name", label: "Name" },
                { key: "when", label: "Sent" },
                { key: "delivered", label: "Delivered" },
                { key: "opened", label: "Opened" },
                { key: "clicked", label: "Clicked" },
                { key: "unsubscribed", label: "Unsubscribed" },
                { key: "open", label: "", format: "element" },
            ],
            rows: shown.map((record) => {
                const found = results.get(record.broadcastId ?? "");
                const count = (part: keyof BroadcastResults) => (found ? withShare(found[part], found.delivered) : "–");
                return {
                    name: record.title || record.entryId,
                    when: fmtDate(record.sentAt ?? record.updatedAt),
                    delivered: found ? fmtNumber(found.delivered) : "–",
                    opened: count("opened"),
                    clicked: count("clicked"),
                    unsubscribed: count("unsubscribed"),
                    open: { type: "button", action_id: "results", label: "Details", style: "secondary", value: joinPeriod(recordId(record.collection, record.entryId), period.value) },
                };
            }),
            ...(next < records.length ? { next_cursor: joinPeriod(next, period.value) } : {}),
            page_action_id: REPORT_PAGE_ACTION,
        },
        ...last,
    ];
}

// ---------------------------------------------------------------------------
// One broadcast
// ---------------------------------------------------------------------------

export const backToReports = (period: string): Block => ({
    type: "actions",
    elements: [{ type: "button", action_id: "reports", label: "Back to Reports", style: "secondary", value: period }],
});

function unlinkButton(record: BroadcastRecord, provider: string) {
    return {
        type: "button" as const,
        action_id: "unlink",
        label: "Unlink",
        style: "secondary" as const,
        value: recordId(record.collection, record.entryId),
        confirm: {
            title: "Unlink this entry from its broadcast?",
            text: `It leaves the reports, and the entry can be scheduled and emailed again, so subscribers may receive it twice. The broadcast in ${provider} is not deleted or changed.`,
            confirm: "Unlink",
            deny: "Cancel",
            style: "danger" as const,
        },
    };
}

const MAX_LINK_LENGTH = 90;
const shorten = (url: string) => {
    const text = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
    return text.length > MAX_LINK_LENGTH ? `${text.slice(0, MAX_LINK_LENGTH - 1)}…` : text;
};

async function loadLinks(client: ProviderClient | null, id: string | undefined): Promise<ClickedLink[]> {
    if (!client || !id) return [];
    // The rest of the page is worth showing without them.
    return client.listClickedLinks(id).catch(() => []);
}

/** Everything about one sent broadcast. It takes the place of the whole page until someone goes back. */
export async function resultsBlocks(settings: Settings, client: ProviderClient | null, record: BroadcastRecord, period: string, isAdmin: boolean): Promise<Block[]> {
    const { provider } = settings;
    const [{ results, problem }, links] = await Promise.all([loadResults(client, [record]), loadLinks(client, record.broadcastId)]);
    const found = results.get(record.broadcastId ?? "");
    return [
        backToReports(period),
        { type: "section", text: record.title || record.entryId },
        { type: "context", text: `Sent ${fmtTime(record.sentAt ?? record.updatedAt)} to ${audienceLabel(record)}.${record.subject === record.title ? "" : ` Subject: ${record.subject}`}` },
        ...(problem ? [banner(problem, "alert")] : []),
        ...(found ? [...cards(deliveredCard(found), found), ...aboutNumbers(settings, found, isAdmin)] : problem ? [] : [banner("There are no results for this broadcast yet. They can take 15 minutes to appear.")]),
        ...(links.length > 0
            ? [
                  { type: "section" as const, text: "Most clicked links" },
                  {
                      type: "table" as const,
                      columns: [
                          { key: "url", label: "Link" },
                          { key: "people", label: "People" },
                          { key: "clicks", label: "Clicks" },
                      ],
                      rows: links.map((link) => ({ url: shorten(link.url), people: fmtNumber(link.people), clicks: fmtNumber(link.clicks) })),
                      page_action_id: "results",
                  },
              ]
            : []),
        {
            type: "actions",
            elements: [
                { ...entryLink(record.collection, record.entryId), appearance: "secondary" },
                // Editors have no account there.
                ...(isAdmin && record.broadcastId
                    ? [{ type: "link" as const, label: `Open in ${provider.name}`, target: { kind: "external" as const, url: provider.broadcastUrl(record.broadcastId) }, appearance: "secondary" as const }]
                    : []),
                ...(isAdmin ? [unlinkButton(record, provider.name)] : []),
            ],
        },
    ];
}
