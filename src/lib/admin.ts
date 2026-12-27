import type { Block, BlockResponse } from "@emdash-cms/blocks";
import type { StorageCollection } from "emdash";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { content, frugal, schema } from "./ctx.js";
import { FIELD_ROLES, toEntry } from "./fields.js";
import { fail, ok, readInput, sendTestEmail, str, type Toast } from "./forms.js";
import { overviewBlocks } from "./overview.js";
import { isAccentColor, isBaseColor, isFont, isRadius } from "./palette.js";
import { describeResendError } from "./resend.js";
import { previewLink, previewPath } from "./preview.js";
import { renderSample } from "./sample.js";
import { clientFor, deleteSelection, dismiss, loadAudience, isSitePath, loadSettings, resetChoices, resetSettings } from "./settings.js";
import { type BrandingKey, connectBlocks, drawnBranding, MAPPING_ACTION, settingsTabs } from "./settings-tabs.js";
import { getCollectionInfo, getRecord, revokeApproval, sendRecord } from "./state.js";
import type { AudienceLists, BroadcastRecord, FieldMap } from "./types.js";
import { banner, countValues, isAdmin as isAdminUser, NONE_VALUE } from "./ui.js";

type Save = (ctx: PluginContext, values: Record<string, unknown>, formId: string) => Promise<Toast>;

/** Each section of the settings tabs saves only its own fields. */
const SAVES = new Map<string, Save>([
    ["save_key", saveKey],
    ["save_sender", saveSender],
    ["save_audience", saveAudience],
    ["save_collections", saveCollections],
    ["save_branding", saveBranding],
    ["save_footer", saveFooter],
    ["save_preview_page", savePreviewPage],
]);

function saveFor(actionId = ""): Save | undefined {
    if (!actionId.startsWith(MAPPING_ACTION)) return SAVES.get(actionId);
    return (ctx, values) => saveMapping(ctx, actionId.slice(MAPPING_ACTION.length), values);
}

export async function handleAdmin(
    routeCtx: SandboxedRouteContext,
    rawCtx: PluginContext,
): Promise<BlockResponse> {
    const ctx = frugal(rawCtx);
    const input = readInput(routeCtx.input);
    const isAdmin = isAdminUser(routeCtx.user);

    const save = saveFor(input.action_id);
    let toast: Toast | undefined;
    let forceReload = false;
    let sentCursor: string | undefined;

    if (input.type === "form_submit" && save) {
        toast = isAdmin ? await save(ctx, input.values ?? {}, input.block_id ?? "") : fail("Only administrators can change these settings.");
    } else if (input.type === "form_submit" && input.action_id === "send_preview") {
        toast = isAdmin
            ? await sendPreview(ctx, routeCtx.user?.email, input.values ?? {})
            : fail("Only administrators can send a preview email.");
    } else if (input.type === "block_action") {
        if (input.action_id === "reload") forceReload = true;
        else if (input.action_id === "clear_broadcasts") {
            toast = isAdmin ? await clearBroadcasts(ctx) : fail("Only administrators can clear all broadcasts.");
        } else if (input.action_id === "reset_settings") {
            if (isAdmin) await resetSettings(ctx);
            toast = isAdmin ? ok("Settings reset. Your broadcasts were kept.") : fail("Only administrators can reset the settings.");
        } else if (input.action_id === "retry" && typeof input.value === "string") {
            toast = await retry(ctx, input.value);
        } else if (input.action_id === "clear" && typeof input.value === "string") {
            toast = await clear(ctx, input.value);
        } else if (input.action_id === "unlink" && typeof input.value === "string") {
            toast = isAdmin ? await unlink(ctx, input.value) : fail("Only administrators can unlink broadcasts.");
        } else if (input.action_id === "sent_page") {
            // EmDash's "Load more" sends { cursor, sort }.
            const { cursor } = (input.value ?? {}) as { cursor?: unknown };
            if (typeof cursor === "string") sentCursor = cursor;
        }
    }

    const blocks = await broadcastsPage(ctx, { isAdmin, forceReload, sentCursor, userEmail: routeCtx.user?.email, routeCtx });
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

interface PageOptions {
    isAdmin: boolean;
    forceReload: boolean;
    sentCursor?: string;
    userEmail?: string;
    routeCtx: SandboxedRouteContext;
}

/** Everything is a tab of one page. Editors see the broadcasts only, as the settings are for administrators. */
async function broadcastsPage(ctx: PluginContext, options: PageOptions): Promise<Block[]> {
    const { isAdmin, forceReload, sentCursor, userEmail, routeCtx } = options;
    const header: Block[] = [
        { type: "header", text: "Resend Broadcasts" },
        {
            type: "context",
            text: "Emails an entry to your Resend subscribers when it is published. This is an unofficial plugin, not made by or affiliated with Resend.",
        },
    ];
    const settings = await loadSettings(ctx);
    const client = clientFor(ctx, settings);

    if (!isAdmin) {
        const notice = client ? [] : [banner("An administrator needs to connect Resend before broadcasts can be sent.", "alert")];
        return [...header, ...notice, ...(await overviewBlocks(ctx, settings, { isAdmin, rows: 15, sentCursor }))];
    }
    if (!client) return [...header, ...connectBlocks()];

    const { panels, problem } = await settingsTabs(ctx, settings, client, {
        forceReload,
        userEmail,
        brandPreview: previewLink(routeCtx, ctx, settings, "Preview your brand"),
        maxValues: MAX_VALUES - LISTS * MIN_ROWS * VALUES_PER_ROW,
    });
    const rows = Math.floor((MAX_VALUES - countValues(panels)) / LISTS / VALUES_PER_ROW);
    const overview = await overviewBlocks(ctx, settings, { isAdmin, rows: Math.min(Math.max(rows, MIN_ROWS), 15), sentCursor });
    // Opens on whatever is left to set up.
    const firstTab = !settings.fromAddress ? 1 : settings.enabledCollections.length === 0 ? 2 : 0;
    return [
        ...header,
        ...(problem ? [problem] : []),
        {
            type: "tab",
            // Keeps the open tab open when a banner appears or goes above it.
            block_id: "tabs",
            default_tab: firstTab,
            panels: [{ label: "Overview", blocks: overview }, ...panels],
        },
    ];
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^<>@\s]+@[^<>@\s]+$|^[^<>]+<[^<>@\s]+@[^<>@\s]+>$/;

/** Checks the key with Resend before keeping it, so a mistyped one never replaces a working one. */
async function saveKey(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const current = await loadSettings(ctx);
    const apiKey = str(values.api_key, 500);
    if (!apiKey) return fail("Enter an API key first.");
    const client = clientFor(ctx, { ...current, apiKey });
    if (!client) return fail("Enter an API key first.");
    try {
        await loadAudience(ctx, client, true);
    } catch (error) {
        return fail(describeResendError(error));
    }
    await ctx.settings.set("apiKey", apiKey);
    return ok(current.apiKey ? "API key saved." : "Connected to Resend.");
}

async function saveSender(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const from = str(values.from_address);
    const replyTo = str(values.reply_to);
    if (from && !EMAIL_RE.test(from)) return fail("The From address must be an email, or Name <email>.");
    if (replyTo && !EMAIL_RE.test(replyTo)) return fail("The reply-to address must be an email, or Name <email>.");
    await ctx.settings.set("fromAddress", from);
    await ctx.settings.set("replyTo", replyTo);
    return ok("Sender saved.");
}

async function saveAudience(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const client = clientFor(ctx, await loadSettings(ctx));
    if (!client) return fail("Save a Resend API key first.");
    let lists: AudienceLists;
    try {
        lists = await loadAudience(ctx, client);
    } catch (error) {
        return fail(describeResendError(error));
    }

    const segment = str(values.segment, 100) || NONE_VALUE;
    const topic = str(values.topic, 100) || NONE_VALUE;
    if (segment !== NONE_VALUE && !lists.segments.some((s) => s.id === segment)) return fail("That segment no longer exists.");
    if (topic !== NONE_VALUE && !lists.topics.some((t) => t.id === topic)) return fail("That topic no longer exists.");

    if (segment === NONE_VALUE) await ctx.settings.delete("defaultSegmentId");
    else await ctx.settings.set("defaultSegmentId", segment);
    if (topic === NONE_VALUE) await ctx.settings.delete("defaultTopicId");
    else await ctx.settings.set("defaultTopicId", topic);
    return ok("Audience saved.");
}

async function saveCollections(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    if (!Array.isArray(values.collections)) return fail("Choose collections from the list.");
    const known = new Set((await schema(ctx).listCollections()).filter((c) => !c.hidden).map((c) => c.slug));
    const enabled = values.collections.filter((v): v is string => typeof v === "string" && known.has(v));
    await ctx.settings.set("enabledCollections", enabled);
    return ok("Collections saved.");
}

async function saveBranding(ctx: PluginContext, values: Record<string, unknown>, formId: string): Promise<Toast> {
    const logoUrl = str(values.logo_url, 500);
    const iconUrl = str(values.icon_url, 500);
    for (const [name, url] of [["logo", logoUrl], ["icon", iconUrl]]) {
        if (url && !/^https:\/\//i.test(url) && !isSitePath(url)) return fail(`The ${name} must be an https URL, or a path starting with a single /.`);
    }
    const accentColor = str(values.accent_color, 20);
    const baseColor = str(values.base_color, 20);
    const font = str(values.font, 20);
    const radius = str(values.radius, 20);
    if (accentColor && !isAccentColor(accentColor)) return fail("Choose an accent colour from the list.");
    if (baseColor && !isBaseColor(baseColor)) return fail("Choose a base colour from the list.");
    if (font && !isFont(font)) return fail("Choose a font from the list.");
    if (radius && !isRadius(radius)) return fail("Choose a corner radius from the list.");

    const current = await loadSettings(ctx);
    const drawn = drawnBranding(formId);
    const save = async (key: BrandingKey, value: string) => {
        const changedElsewhere = value === drawn[key] && value !== current[key];
        if (!changedElsewhere) await ctx.settings.set(key, value);
    };
    await save("logoUrl", logoUrl);
    await save("iconUrl", iconUrl);
    if (baseColor) await save("baseColor", baseColor);
    if (accentColor) await save("accentColor", accentColor);
    if (font) await save("font", font);
    if (radius) await save("radius", radius);
    return ok("Branding saved.");
}

async function saveFooter(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    await ctx.settings.set("senderAddress", str(values.sender_address, 500));
    await ctx.settings.set("footerText", str(values.footer_text, 500));
    return ok("Footer saved.");
}

async function savePreviewPage(ctx: PluginContext, values: Record<string, unknown>): Promise<Toast> {
    const path = previewPath(str(values.preview_path));
    if (path === null) return fail("Enter only the path of the page on this site, such as /email-preview.");
    // Another address can hold another copy of the page.
    if (path !== (await ctx.settings.get<string>("previewPath"))) await ctx.settings.set("previewPageVersion", 0);
    await ctx.settings.set("previewPath", path);
    return ok(path ? "Email preview page saved." : "Email previews are off.");
}

async function sendPreview(
    ctx: PluginContext,
    userEmail: string | undefined,
    values: Record<string, unknown>,
): Promise<Toast> {
    const settings = await loadSettings(ctx);
    return sendTestEmail(clientFor(ctx, settings), settings, {
        kind: "Preview",
        to: values.preview_to,
        userEmail,
        subject: "A sample email",
        render: renderSample(ctx, settings),
    });
}

async function saveMapping(ctx: PluginContext, slug: string, values: Record<string, unknown>): Promise<Toast> {
    const collection = (await schema(ctx).listCollections()).find((c) => c.slug === slug && !c.hidden);
    if (!collection) return fail("That collection no longer exists.");

    const map: FieldMap = {};
    for (const role of FIELD_ROLES) {
        const raw = values[role];
        if (typeof raw !== "string") continue;
        if (raw === NONE_VALUE) map[role] = null;
        else if (collection.fields.some((f) => f.slug === raw)) map[role] = raw;
        else return fail(`"${raw}" is not a field of ${collection.label}.`);
    }

    const current = await loadSettings(ctx);
    await ctx.settings.set("fieldMaps", { ...current.fieldMaps, [slug]: map });
    if (typeof values.web_page === "boolean") {
        await ctx.settings.set("webPages", { ...current.webPages, [slug]: values.web_page });
    }
    return ok(`${collection.label} settings saved.`);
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
    const entry = toEntry(await content(ctx).get(collectionSlug, entryId));
    if (!collection || !entry) return fail("The entry no longer exists.");
    if (entry.status !== "published") return fail("The entry is not published.");

    const result = await sendRecord(ctx, settings, collection, entry, { retry: true });
    return result.ok ? ok("Broadcast sent.") : fail(result.message);
}

/** Takes an entry off the "Needs attention" list, and leaves it as if the plugin had never been used on it. */
async function clear(ctx: PluginContext, value: string): Promise<Toast> {
    const ref = parseRecordId(value);
    if (!ref) return fail("Unknown entry.");
    const { collectionSlug, entryId } = ref;

    const record = await getRecord(ctx, collectionSlug, entryId);
    if (record?.status === "approved" || record?.status === "sending" || record?.status === "sent") {
        return fail("This broadcast has been scheduled or sent since, so it was not cleared.");
    }
    // Keeps the name of an attempt that may have reached Resend, so a later broadcast still checks for it.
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
