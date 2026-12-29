import type { Block, BlockResponse } from "@emdash-cms/blocks";
import type { StorageCollection } from "emdash";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { content, frugal, schema } from "./ctx.js";
import { FIELD_ROLES, loadEntry, OPTIONAL_ROLES, ROLE_LABELS, toEntry } from "./fields.js";
import { fail, ok, readInput, str, type Toast } from "./forms.js";
import { DASHBOARD_PAGE, dashboardCard } from "./dashboard.js";
import { overviewBlocks } from "./overview.js";
import { checkDomain, senderDomains } from "./bimi.js";
import { AFTER_DEPLOY, pageUpdate } from "./preview-page.js";
import { keepEarlier } from "./pictures.js";
import { previewLink, previewPath, pageCheck, setupLink } from "./preview.js";
import { describeError } from "./providers/provider.js";
import { backToReports, customPeriod, parsePeriod, reportBlocks, REPORT_PAGE_ACTION, resultsBlocks, splitPeriod, type Period } from "./reports.js";
import { clientFor, deleteSelection, dismiss, isSitePath, loadAudience, loadSettings, resetChoices, resetSettings } from "./settings.js";
import { connectBlocks, DELIVERY_ACTION, MAPPING_ACTION, PICTURE_HOME_ACTION, settingsTabs } from "./settings-tabs.js";
import { canOffer, isTurnstileSecret } from "./sign-up.js";
import { getCollectionInfo, getRecord, reconcileStale, revokeApproval, sendRecord } from "./state.js";
import { countSubscribers, forgetSubscribers, subscribersBlocks } from "./subscribers.js";
import type { AudienceLists, BroadcastRecord, FieldMap } from "./types.js";
import { actions, banner, button, context, countValues, isAdmin as isAdminUser, isEditor, NONE_VALUE } from "./ui.js";

type Save = (ctx: PluginContext, values: Record<string, unknown>) => Promise<Toast>;

/** Each section of the settings tabs saves only its own fields. */
const SAVES = new Map<string, Save>([
    ["save_key", saveKey],
    ["save_sender", saveSender],
    ["save_collections", saveCollections],
    ["save_preview_page", savePreviewPage],
    [PICTURE_HOME_ACTION, savePictureHome],
    ["save_sign_up", saveSignUp],
    ["save_turnstile", saveTurnstile],
]);

function saveFor(actionId = ""): Save | undefined {
    for (const [prefix, save] of [[MAPPING_ACTION, saveMapping], [DELIVERY_ACTION, saveDelivery]] as const) {
        if (actionId.startsWith(prefix)) return (ctx, values) => save(ctx, actionId.slice(prefix.length), values);
    }
    return SAVES.get(actionId);
}

export async function handleAdmin(
    routeCtx: SandboxedRouteContext,
    rawCtx: PluginContext,
): Promise<BlockResponse> {
    const ctx = frugal(rawCtx);
    const input = readInput(routeCtx.input);
    // EmDash offers the page and the card on its dashboard to everyone who can log in.
    if (!isEditor(routeCtx.user)) return { blocks: [context("Editors see the site's email broadcasts and their results here.")] };
    if (input.page === DASHBOARD_PAGE) return { blocks: await dashboardCard(ctx) };
    const isAdmin = isAdminUser(routeCtx.user);

    const adminsOnly = async (what: string, run: () => Promise<Toast>) => (isAdmin ? run() : fail(`Only administrators can ${what}.`));

    const action = input.action_id;
    /** What a button carries. */
    const value = typeof input.value === "string" ? input.value : "";
    const save = saveFor(action);
    let toast: Toast | undefined;
    let forceReload = false;
    /** Set when the answer is the Reports tab. */
    let report: ReportView | undefined;

    if (input.type === "form_submit" && action === "report_dates") {
        const period = customPeriod(str(input.values?.from, 10), str(input.values?.to, 10));
        if (!period) toast = fail("Choose two dates, with the first one before the last.");
        report = { period: period ?? parsePeriod(undefined), offset: 0 };
    } else if (input.type === "form_submit" && save) {
        toast = await adminsOnly("change these settings", () => save(ctx, input.values ?? {}));
    } else if (input.type === "block_action") {
        if (action === "reload") forceReload = true;
        else if (action === "clear_broadcasts") {
            toast = await adminsOnly("clear all broadcasts", () => clearBroadcasts(ctx));
        } else if (action === "reset_settings") {
            toast = await adminsOnly("reset the settings", async () => {
                await keepEarlier(ctx, await loadSettings(ctx));
                await resetSettings(ctx);
                return ok("Settings reset. Your broadcasts were kept.");
            });
        } else if (action === "check_page") {
            // The page has said so itself by now, when it was opened.
            const { previewPath: found } = await loadSettings(ctx);
            toast = found ? ok("Your page works. This is how your emails look now.") : fail("Your page has not been opened yet. Press Open the page first.");
        } else if (action === "check_domain") {
            toast = await adminsOnly("check a domain", () => lookUpDomain(ctx, value));
        } else if (action === "retry") {
            toast = await retry(ctx, value);
        } else if (action === "clear") {
            toast = await clear(ctx, value);
        } else if (action === "unlink") {
            toast = await adminsOnly("unlink broadcasts", () => unlink(ctx, value));
            report = { period: parsePeriod(undefined), offset: 0 };
        } else if (action === "reports" || action === "report_period") {
            report = { period: parsePeriod(input.value), offset: 0 };
        } else if (action === REPORT_PAGE_ACTION) {
            // EmDash's "Load more" sends { cursor, sort }.
            const { value: skip, period } = splitPeriod((input.value as { cursor?: unknown } | null)?.cursor);
            report = { period, offset: Math.max(Math.trunc(Number(skip)) || 0, 0) };
        } else if (action === "results") {
            const { value: id, period } = splitPeriod(value);
            const blocks = await resultsPage(ctx, id, period, isAdmin);
            if (blocks) return { blocks };
            toast = fail("That broadcast is no longer recorded as sent.");
            report = { period, offset: 0 };
        } else if (action === "count_subscribers") {
            return subscribersPage(ctx);
        }
    }

    const blocks = await broadcastsPage(ctx, { isAdmin, forceReload, report, routeCtx });
    return toast ? { blocks, toast } : { blocks };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/** EmDash rejects a page with more than 2,000 values in it, so the lists take what the settings leave. */
const MAX_VALUES = 1800;
const VALUES_PER_ROW = 32;
const LISTS = 3;
const MIN_ROWS = 3;
/** What the Reports tab holds besides its list of broadcasts. */
const REPORT_VALUES = 250;

interface ReportView {
    period: Period;
    offset: number;
}

interface PageOptions {
    isAdmin: boolean;
    forceReload: boolean;
    report?: ReportView;
    routeCtx: SandboxedRouteContext;
}

const PAGE_HEADER: Block = { type: "header", text: "Broadcasts" };

const tabs = (panels: Extract<Block, { type: "tab" }>["panels"], open: number): Block => ({
    type: "tab",
    // Keeps the open tab open when a banner appears or goes above it.
    block_id: "tabs",
    default_tab: open,
    panels,
});
const REPORTS_TAB = 1;

/** The results of one broadcast, or null when it was unlinked or cleared in the meantime. */
async function resultsPage(ctx: PluginContext, id: string, period: Period, isAdmin: boolean): Promise<Block[] | null> {
    const ref = parseRecordId(id);
    const record = ref && (await getRecord(ctx, ref.collectionSlug, ref.entryId));
    if (record?.status !== "sent") return null;
    const settings = await loadSettings(ctx);
    return [PAGE_HEADER, ...(await resultsBlocks(settings, clientFor(ctx, settings), record, period.value, isAdmin))];
}

/** Counts on a page of its own, as the calls that takes would leave too few for the tabs. */
async function subscribersPage(ctx: PluginContext): Promise<BlockResponse> {
    const client = clientFor(ctx, await loadSettings(ctx));
    let toast: Toast;
    try {
        if (!client) throw new Error("Sending is not set up yet.");
        const { finished } = await countSubscribers(ctx, client, (await loadAudience(ctx, client)).segments);
        toast = finished ? ok("Subscribers counted.") : { message: "Not finished yet. Press Keep counting to go on.", type: "info" };
    } catch (error) {
        toast = fail(`The count stopped. ${describeError(error)}`);
    }
    return { blocks: [PAGE_HEADER, backToReports(""), ...(await subscribersBlocks(ctx, client))], toast };
}

/** Everything is a tab of one page. Editors see the broadcasts and reports only, as the settings are for administrators. */
async function broadcastsPage(ctx: PluginContext, options: PageOptions): Promise<Block[]> {
    const { isAdmin, forceReload, routeCtx } = options;
    const report = options.report ?? { period: parsePeriod(undefined), offset: 0 };
    const settings = await loadSettings(ctx);
    const provider = settings.provider.name;
    const about = "Emails an entry to your subscribers when it is published, once an editor has approved it.";
    const header: Block[] = [
        PAGE_HEADER,
        context(isAdmin ? `${about} It sends with ${provider}. This is an unofficial plugin, not made by or affiliated with ${provider}.` : about),
    ];
    const client = clientFor(ctx, settings);

    if (!isAdmin) {
        const notice = client ? [] : [banner("An administrator needs to set up sending before broadcasts can go out.", "alert")];
        const [overview, reports] = await Promise.all([overviewBlocks(ctx, settings, 15), reportBlocks(ctx, settings, client, { ...report, isAdmin, rows: 15 })]);
        return [
            ...header,
            ...notice,
            tabs(
                [
                    { label: "Overview", blocks: overview },
                    { label: "Reports", blocks: reports },
                ],
                options.report ? REPORTS_TAB : 0,
            ),
        ];
    }
    if (!client) return [...header, ...connectBlocks(settings.provider)];

    const { panels, problem } = await settingsTabs(ctx, settings, client, {
        forceReload,
        appearance: previewLink(routeCtx, ctx, settings, "Open appearance"),
        setup: setupLink(routeCtx, ctx),
        maxValues: MAX_VALUES - REPORT_VALUES - LISTS * MIN_ROWS * VALUES_PER_ROW,
    });
    const room = Math.floor((MAX_VALUES - REPORT_VALUES - countValues(panels)) / LISTS / VALUES_PER_ROW);
    const rows = Math.min(Math.max(room, MIN_ROWS), 15);
    const [overview, reports] = await Promise.all([overviewBlocks(ctx, settings, rows), reportBlocks(ctx, settings, client, { ...report, isAdmin, rows })]);
    const update = pageUpdate(ctx, settings);
    // Opens on whatever is left to set up. An empty path was saved by someone who does not want the page.
    const noPage = !settings.previewPath && (await ctx.settings.get<string>("previewPath")) !== "";
    const firstTab = options.report ? REPORTS_TAB : !settings.fromAddress ? 2 : settings.enabledCollections.length === 0 ? 3 : noPage ? 4 : 0;
    return [
        ...header,
        ...(problem ? [problem] : []),
        ...(update
            ? [
                  banner(`Use your AI assistant to complete the installation of the latest update. The Appearance tab has what to give it. ${AFTER_DEPLOY} Until then, previews do not work, but your emails go out as usual.`, "alert", update.title),
                  actions(button("refresh", "Check again")),
              ]
            : []),
        ...(await pageCheck(ctx, settings)),
        tabs([{ label: "Overview", blocks: overview }, { label: "Reports", blocks: reports }, ...panels], firstTab),
    ];
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^<>@\s]+@[^<>@\s]+$|^[^<>]+<[^<>@\s]+@[^<>@\s]+>$/;

/** Either can be empty. */
function senderProblem(from: string, replyTo: string): string | null {
    if (from && !EMAIL_RE.test(from)) return "The From address must be an email, or Name <email>.";
    return replyTo && !EMAIL_RE.test(replyTo) ? "The reply-to address must be an email, or Name <email>." : null;
}

/** Checks the key with the provider before keeping it, so a mistyped one never replaces a working one. */
async function saveKey(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const current = await loadSettings(ctx);
    const apiKey = str(values.api_key, 500);
    if (!apiKey) return fail("Enter an API key first.");
    const client = clientFor(ctx, { ...current, apiKey });
    if (!client) return fail("Enter an API key first.");
    try {
        await loadAudience(ctx, client, true);
    } catch (error) {
        return fail(describeError(error));
    }
    try {
        await ctx.settings.set("apiKey", apiKey);
        await forgetSubscribers(ctx);
    } catch (error) {
        ctx.log.error("Could not save the API key", { message: describeError(error) });
        return fail("The API key could not be saved. Check that EMDASH_ENCRYPTION_KEY is set for your site.");
    }
    return ok(current.apiKey ? "API key saved." : `Connected to ${current.provider.name}.`);
}

async function lookUpDomain(ctx: PluginContext, domain: string): Promise<Toast> {
    const settings = await loadSettings(ctx);
    // Only the domains emails come from, so the button cannot be used to look up anything else.
    if (!senderDomains(settings).includes(domain)) return fail("That is not a domain you send from.");
    try {
        await checkDomain(ctx, settings, domain);
        return ok(`Checked ${domain}.`);
    } catch {
        return fail("The domain could not be looked up. Try again.");
    }
}

const FOOTER_LENGTH = 1000;
/** Refused rather than cut off, as the end of a disclaimer matters. */
const TOO_LONG = `Footer text can be up to ${FOOTER_LENGTH} characters.`;
const footerTooLong = (value: unknown) => typeof value === "string" && value.trim().length > FOOTER_LENGTH;

async function saveSender(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const from = str(values.from_address);
    const replyTo = str(values.reply_to);
    const problem = senderProblem(from, replyTo);
    if (problem) return fail(problem);
    if (footerTooLong(values.footer_text)) return fail(TOO_LONG);
    await ctx.settings.set("fromAddress", from);
    await ctx.settings.set("replyTo", replyTo);
    await ctx.settings.set("senderAddress", str(values.sender_address, 500));
    await ctx.settings.set("footerText", str(values.footer_text, FOOTER_LENGTH));
    return ok("Sender saved.");
}

/** Saves who the emails of one collection come from and go to. */
async function saveDelivery(ctx: PluginContext, slug: string, values: Record<string, unknown>): Promise<Toast> {
    const collection = (await schema(ctx).listCollections()).find((c) => c.slug === slug && !c.hidden);
    if (!collection) return fail("That collection no longer exists.");
    const fromAddress = str(values.collection_from);
    const replyTo = str(values.collection_reply_to);
    const problem = senderProblem(fromAddress, replyTo);
    if (problem) return fail(problem);

    const settings = await loadSettings(ctx);
    let audience = settings.audiences[slug];
    // The form has no segment or topic when they could not be loaded, and then the saved ones stay.
    if (typeof values.segment === "string" && typeof values.topic === "string") {
        const client = clientFor(ctx, settings);
        if (!client) return fail(`Save a ${settings.provider.name} API key first.`);
        let lists: AudienceLists;
        try {
            lists = await loadAudience(ctx, client);
        } catch (error) {
            return fail(describeError(error));
        }
        const { segment, topic } = values;
        if (segment !== NONE_VALUE && !lists.segments.some((s) => s.id === segment)) return fail("That segment no longer exists.");
        if (topic !== NONE_VALUE && !lists.topics.some((t) => t.id === topic)) return fail("That topic no longer exists.");
        const lockSegment = values.lock_segment === true;
        if (lockSegment && segment === NONE_VALUE) return fail("Choose the segment to lock.");
        audience = {
            ...(segment !== NONE_VALUE ? { segmentId: segment } : {}),
            ...(topic !== NONE_VALUE ? { topicId: topic } : {}),
            ...(lockSegment ? { lockSegment } : {}),
            ...(values.lock_topic === true ? { lockTopic: true } : {}),
        };
    }

    await ctx.settings.set("senders", { ...settings.senders, [slug]: { fromAddress, replyTo } });
    if (audience) await ctx.settings.set("audiences", { ...settings.audiences, [slug]: audience });
    return ok(`${collection.label} sender and audience saved.`);
}

async function saveCollections(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    if (!Array.isArray(values.collections)) return fail("Choose collections from the list.");
    const known = new Set((await schema(ctx).listCollections()).filter((c) => !c.hidden).map((c) => c.slug));
    const enabled = values.collections.filter((v): v is string => typeof v === "string" && known.has(v));
    await ctx.settings.set("enabledCollections", enabled);
    return ok("Collections saved.");
}

async function savePreviewPage(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const path = previewPath(str(values.preview_path));
    if (path === null) return fail("Enter only the path of the page on this site, such as /email-preview.");
    // Another address can hold another copy of the page.
    if (path !== (await ctx.settings.get<string>("previewPath"))) await ctx.settings.set("previewPageVersion", "");
    await ctx.settings.set("previewPath", path);
    return ok(path ? "Email preview page saved." : "Email previews are off.");
}

async function savePictureHome(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const home = str(values.picture_home);
    if (home !== "library" && home !== "plugin") return fail("Choose where emails load them from.");
    await ctx.settings.set("pictureHome", home);
    return ok("Saved. New emails use this.");
}

async function saveSignUp(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const privacyUrl = str(values.privacy_url, 500);
    if (privacyUrl && !isSitePath(privacyUrl) && !/^https:\/\/[^\s"<>]+$/.test(privacyUrl)) {
        return fail("The privacy notice must be a path on this site, such as /privacy, or an address that starts with https://.");
    }
    const settings = await loadSettings(ctx);
    // The form has no collections when none is ready.
    const chosen = Array.isArray(values.sign_up_collections) ? values.sign_up_collections : [];
    await ctx.settings.set("signUpCollections", settings.enabledCollections.filter((slug) => chosen.includes(slug) && canOffer(settings, slug)));
    await ctx.settings.set("privacyUrl", privacyUrl);
    return ok("Sign-up saved.");
}

/** An empty secret keeps the saved one, as the form never shows it. */
async function saveTurnstile(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const siteKey = str(values.site_key, 100);
    const secret = str(values.turnstile_secret, 200);
    if (siteKey && !/^[\w-]+$/.test(siteKey)) return fail("That is not a Turnstile site key.");
    if (secret && secret === siteKey) return fail("These are the same key. The secret key is the other one.");
    if (secret && !(await isTurnstileSecret(ctx, secret))) return fail("Cloudflare does not know this secret key. Copy it again.");
    await ctx.settings.set("turnstileSiteKey", siteKey);
    if (secret) await ctx.settings.set("turnstileSecret", secret);
    return ok("Turnstile keys saved.");
}

async function saveMapping(ctx: PluginContext, slug: string, values: Record<string, unknown>): Promise<Toast> {
    const collection = (await schema(ctx).listCollections()).find((c) => c.slug === slug && !c.hidden);
    if (!collection) return fail("That collection no longer exists.");

    const map: FieldMap = {};
    for (const role of FIELD_ROLES) {
        const raw = values[role];
        if (typeof raw !== "string") continue;
        if (raw === NONE_VALUE && !OPTIONAL_ROLES.has(role)) return fail(`Choose a field for the ${ROLE_LABELS[role].toLowerCase()}.`);
        if (raw === NONE_VALUE) map[role] = null;
        else if (collection.fields.some((f) => f.slug === raw)) map[role] = raw;
        else return fail(`"${raw}" is not a field of ${collection.label}.`);
    }

    if (footerTooLong(values.collection_footer)) return fail(TOO_LONG);

    const current = await loadSettings(ctx);
    await ctx.settings.set("fieldMaps", { ...current.fieldMaps, [slug]: map });
    if (typeof values.web_page === "boolean") {
        await ctx.settings.set("webPages", { ...current.webPages, [slug]: values.web_page });
    }
    if (typeof values.show_title === "boolean") {
        await ctx.settings.set("showTitles", { ...current.showTitles, [slug]: values.show_title });
    }
    if (typeof values.collection_footer === "string") {
        await ctx.settings.set("footerTexts", { ...current.footerTexts, [slug]: values.collection_footer.trim() });
    }
    return ok(`${collection.label} content saved.`);
}

async function clearBroadcasts(ctx: PluginContext): Promise<Toast> {
    const store = ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
    let removed = 0;
    for (; ;) {
        const page = await store.query({ limit: 100 });
        if (page.items.length > 0) removed += await store.deleteMany(page.items.map((item) => item.id));
        if (!page.hasMore) break;
    }
    await resetChoices(ctx);
    return ok(`${removed} ${removed === 1 ? "broadcast" : "broadcasts"} cleared. Your settings were kept.`);
}

// ---------------------------------------------------------------------------
// Broadcasts
// ---------------------------------------------------------------------------

/** Splits what `recordId` joined. */
function parseRecordId(id: string): { collectionSlug: string; entryId: string } | null {
    const index = id.indexOf(":");
    return index > 0 ? { collectionSlug: id.slice(0, index), entryId: id.slice(index + 1) } : null;
}

async function retry(ctx: PluginContext, value: string): Promise<Toast> {
    const ref = parseRecordId(value);
    if (!ref) return fail("Unknown entry.");
    const { collectionSlug, entryId } = ref;

    const settings = await loadSettings(ctx);
    if (!settings.enabledCollections.includes(collectionSlug)) return fail("Broadcasts are not enabled for that collection.");
    const collection = await getCollectionInfo(ctx, collectionSlug);
    const entry = await loadEntry(ctx, collectionSlug, entryId);
    if (!collection || !entry) return fail("The entry no longer exists.");
    if (entry.status !== "published") return fail("The entry is not published.");

    const record = await getRecord(ctx, collectionSlug, entryId);
    if (record && (await reconcileStale(ctx, settings, record)).status === "sent") return ok("This broadcast had already been sent.");
    const result = await sendRecord(ctx, settings, collection, entry, { retry: true });
    return result.ok ? ok("Broadcast sent.") : fail(result.message);
}

/** Takes an entry off the "Needs attention" list, and leaves it as if the plugin had never been used on it. */
async function clear(ctx: PluginContext, value: string): Promise<Toast> {
    const ref = parseRecordId(value);
    if (!ref) return fail("Unknown entry.");
    const { collectionSlug, entryId } = ref;

    let record = await getRecord(ctx, collectionSlug, entryId);
    if (record?.status === "sending") record = await reconcileStale(ctx, await loadSettings(ctx), record);
    if (record?.status === "approved" || record?.status === "sending" || record?.status === "sent") {
        return fail("This broadcast has been scheduled or sent since, so it was not cleared.");
    }
    // Keeps the id of an attempt that may have gone out, so a later broadcast still checks it.
    if (record && !(await revokeApproval(ctx, collectionSlug, entryId))) {
        return fail("This broadcast changed while it was being cleared. Try again.");
    }
    await deleteSelection(ctx, collectionSlug, entryId);
    const entry = toEntry(await content(ctx).get(collectionSlug, entryId));
    if (entry?.status === "scheduled" && entry.scheduledAt) await dismiss(ctx, value, entry.scheduledAt);
    return ok("Cleared.");
}

async function unlink(ctx: PluginContext, id: string): Promise<Toast> {
    const store = ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
    const data = await store.get(id);
    if (!data || data.status !== "sent") return fail("That broadcast is no longer recorded as sent.");
    await store.delete(id);
    return ok(`Unlinked "${data.title || data.entryId}". It can be scheduled again.`);
}
