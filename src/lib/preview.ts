import type { Block } from "@emdash-cms/blocks";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { content, frugal } from "./ctx.js";
import { toEntry } from "./fields.js";
import { str } from "./forms.js";
import { ACCENT_OPTIONS, BASE_OPTIONS, FONT_OPTIONS, isAccentColor, isBaseColor, isFont } from "./palette.js";
import { prepare } from "./prepare.js";
import { renderSample } from "./sample.js";
import { loadSettings } from "./settings.js";
import { getCollectionInfo, getRecord } from "./state.js";
import type { BroadcastRecord, EntryLike, Settings } from "./types.js";
import { isAdmin } from "./ui.js";

export type Link = Extract<Extract<Block, { type: "actions" }>["elements"][number], { type: "link" }>;

interface Choice {
    name: string;
    label: string;
    value: string;
    options: Array<{ label: string; value: string }>;
}

/**
 * What examples/email-preview.astro shows. Site owners keep their own copy of that page, and an old copy has to keep
 * working, so only ever add to this. `problem` is shown in place of the email. Each of the `choices` is a dropdown, and
 * the page asks again with the picked value in its query string.
 */
type Preview =
    | { problem: string }
    | {
          title: string;
          description: string;
          note: string;
          html: { light: string; dark: string };
          choices?: Choice[];
      };

const REPO = "https://github.com/tjsheppard/resend-broadcasts";

/** The guide of the installed version, so it cannot change after the plugin is installed. */
export const previewGuideUrl = (ctx: PluginContext) =>
    `${REPO}/blob/${encodeURIComponent(`resend-broadcasts@${ctx.plugin.version}`)}/examples/email-preview.md`;

/** The path of the preview page as it is saved, or null when it is not a path on this site. */
export function previewPath(value: string): string | null {
    const path = value === "" || value.startsWith("/") ? value : `/${value}`;
    return /^(\/(?!\/|_emdash(\/|$))[^\s?#\\:]*)?$/.test(path) ? path : null;
}

/**
 * A link to the site's own preview page, or nothing when it has none. The page needs the reader's EmDash login, so it has
 * to open on the address the admin is on. Behind a proxy only the browser's Origin header has that address.
 */
export function previewLink(
    routeCtx: SandboxedRouteContext,
    ctx: PluginContext,
    settings: Settings,
    label: string,
    entry?: { collection: string; id: string },
): Link[] {
    if (!settings.previewPath) return [];
    const { headers, url } = routeCtx.request;
    const target = new URL(settings.previewPath, /^https?:\/\//.test(headers.origin ?? "") ? headers.origin : url);
    target.search = new URLSearchParams({
        plugin: ctx.plugin.id,
        ...(entry ? { collection: entry.collection, entry: entry.id } : {}),
    }).toString();
    return [{ type: "link", label, target: { kind: "external", url: target.href }, appearance: "secondary" }];
}

export async function handlePreview(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<Preview> {
    const ctx = frugal(rawCtx);
    const query = (routeCtx.input ?? {}) as Record<string, unknown>;
    const settings = await loadSettings(ctx);
    const collection = str(query.collection, 100);
    const id = str(query.entry, 100);
    if (collection && id) return previewEntry(ctx, settings, collection, id);
    return isAdmin(routeCtx.user) ? previewBrand(ctx, settings, query) : { problem: "Only administrators can preview the brand." };
}

async function previewEntry(ctx: PluginContext, settings: Settings, slug: string, id: string): Promise<Preview> {
    if (!settings.enabledCollections.includes(slug)) return { problem: "Broadcasts are not enabled for this collection." };
    const [collection, item] = await Promise.all([getCollectionInfo(ctx, slug), content(ctx).get(slug, id)]);
    const entry = toEntry(item);
    if (!collection || !entry) return { problem: "This entry no longer exists." };

    const record = await getRecord(ctx, slug, entry.id);
    // The plugin does not keep a copy, and the entry may have changed since.
    if (record?.status === "sent") return { problem: "This broadcast has been sent. Open it in Resend to see the email that went out." };
    const approved = record && approvedNote(record, entry);
    if (approved) {
        return { title: record.subject, description: record.preheader, note: approved, html: bothModes(record.html) };
    }
    const { subject, preheader, render } = await prepare(ctx, settings, collection, entry, null);
    return {
        title: subject || "No subject",
        description: preheader,
        note: "This is the last saved version. Email apps can differ, so send a test before the broadcast goes out. Links do not open here.",
        html: bothModes(render.html),
    };
}

/** Says why the approved email is shown instead of the entry as it is now, or null when it should not be. */
function approvedNote(record: BroadcastRecord, entry: EntryLike): string | null {
    if (record.status === "approved" || record.status === "sending") {
        return "This is the email as it was approved, and as it will be sent. Links do not open here.";
    }
    if (record.status === "failed" && entry.status === "published") {
        return "This is the email as it was approved. Retrying the broadcast sends this version. Links do not open here.";
    }
    return null;
}

/** The sample email in colours and a font that are being tried out. Nothing is saved. */
function previewBrand(ctx: PluginContext, settings: Settings, query: Record<string, unknown>): Preview {
    const baseColor = isBaseColor(query.base) ? query.base : settings.baseColor;
    const accentColor = isAccentColor(query.accent) ? query.accent : settings.accentColor;
    const font = isFont(query.font) ? query.font : settings.font;
    return {
        title: "Your brand",
        description: "A sample email with your saved logo and footer.",
        note: "Nothing you choose here is saved. When you like a combination, choose the same names in the Appearance tab of Broadcasts. Links do not open here.",
        html: bothModes(renderSample(ctx, { ...settings, baseColor, accentColor, font }).html),
        choices: [
            { name: "base", label: "Base colour", value: baseColor, options: BASE_OPTIONS },
            { name: "accent", label: "Accent colour", value: accentColor, options: ACCENT_OPTIONS },
            { name: "font", label: "Font", value: font, options: FONT_OPTIONS },
        ],
    };
}

/** An email follows the reader's device. The preview needs it fixed to one mode, whatever device it is opened on. */
function bothModes(html: string): { light: string; dark: string } {
    const headEnd = Math.max(html.indexOf("</head>"), 0);
    const fix = (mode: "light" | "dark") =>
        html
            .slice(0, headEnd)
            .replace("(prefers-color-scheme:dark)", mode === "dark" ? "all" : "not all")
            .replace(/(color-schemes?(?::|" content="))light dark/g, `$1${mode}`) +
        // The page's frame may not open windows, so this stops every link from going anywhere.
        `<base target="_blank">${html.slice(headEnd)}`;
    return { light: fix("light"), dark: fix("dark") };
}
