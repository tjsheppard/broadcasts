import type { PluginContext, PluginResponse, SandboxedRouteContext } from "emdash/plugin";
import { pluginResponse } from "emdash/plugin";
import { frugal } from "./ctx.js";
import { safeUrl } from "./render.js";
import { drawSwatch } from "./swatch.js";
import { isSitePath, loadSettings } from "./settings.js";
import type { BroadcastRecord, PictureHome, Settings } from "./types.js";
import { isAdmin } from "./ui.js";

/**
 * Emails do not load the logo and icon as they were uploaded, as a file can be huge, or of a kind that Outlook does not show.
 * The preview page makes small PNG copies in the browser, as a plugin cannot resize pictures. An email holds the address of its
 * pictures and loads them each time it is opened, so a copy has to stay where it was when the email went out. The site owner
 * chooses where that is:
 *
 * - in the media library, as an ordinary file that the page adds to a folder of its own. Emails then do not need the plugin,
 *   but anyone can delete it.
 * - in the plugin, which serves it. Nobody can delete it, but it is gone from sent emails when the plugin is.
 *
 * The plugin has a copy in both cases, to show in EmDash, and never deletes one. The Appearance tab shows the earlier ones,
 * without a button to delete them, as that could only break emails.
 */

/** The widest a copy can be, by its height. Emails use the largest, three times what they show. The Appearance tab uses the others. */
const SIZES = { 32: 160, 40: 160, 120: 480 } as const;
type Height = keyof typeof SIZES;
type Files = Record<Height, string>;
const HEIGHTS = Object.keys(SIZES).map(Number) as Height[];

/** In base64. A photo at the largest size stays well below it. */
const MAX_LENGTH = 400_000;
/** Pictures that were tried but not saved, of which the copies are still known. */
const TRIED = 10;

const fileKey = (id: string) => `picture:${id}`;

const decode = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** Whether this is a PNG that is no larger than it should be. */
function isCopy(value: unknown, height: Height): value is string {
    if (typeof value !== "string" || value.length > MAX_LENGTH) return false;
    try {
        const bytes = decode(value);
        const view = new DataView(bytes.buffer);
        const signature = view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a;
        // The size comes first in every PNG, at a fixed place.
        const [wide, high] = [view.getUint32(16), view.getUint32(20)];
        return signature && wide > 0 && high > 0 && wide <= SIZES[height] && high <= height;
    } catch {
        return false;
    }
}

/** Keeps the copy that the preview page made of a picture in the media library. */
export async function handleSavePicture(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<{ problem?: string }> {
    if (!isAdmin(routeCtx.user)) return { problem: "Only administrators can change the appearance." };
    const { url, files } = (routeCtx.input ?? {}) as { url?: unknown; files?: Record<string, unknown> };
    if (typeof url !== "string" || url.length > 500 || !isSitePath(url) || !HEIGHTS.every((height) => isCopy(files?.[height], height))) {
        return { problem: "This picture could not be read. Choose another one." };
    }
    const ctx = frugal(rawCtx);
    const settings = await loadSettings(ctx);
    const { logoUrl, iconUrl, pictureCopies } = settings;
    const copy = Object.fromEntries(HEIGHTS.map((height) => [height, files?.[height]])) as Files;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(copy)));
    const id = [...new Uint8Array(digest).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await ctx.kv.set(fileKey(id), copy);
    const others = Object.entries(pictureCopies).filter(([known]) => known !== url);
    const saved = others.filter(([known]) => known === logoUrl || known === iconUrl);
    const tried = others.filter((other) => !saved.includes(other)).slice(-TRIED);
    const copies: Settings["pictureCopies"] = Object.fromEntries([...saved, ...tried, [url, { id }]]);
    await ctx.settings.set("pictureCopies", copies);
    // The file of a saved logo can be replaced by another one with the same address.
    await keepEarlier(ctx, settings, { ...settings, pictureCopies: copies });
    return {};
}

/** Remembers the file that the preview page added to the media library for a copy. */
export async function handleStoredPicture(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<{ problem?: string }> {
    if (!isAdmin(routeCtx.user)) return { problem: "Only administrators can change the appearance." };
    const { url, file } = (routeCtx.input ?? {}) as { url?: unknown; file?: unknown };
    const ctx = frugal(rawCtx);
    const { pictureCopies } = await loadSettings(ctx);
    const copy = typeof url === "string" && Object.hasOwn(pictureCopies, url) ? pictureCopies[url] : null;
    if (!copy || typeof file !== "string" || !/^\/_emdash\/api\/media\/file\/[\w.-]{1,200}$/.test(file)) {
        return { problem: "This picture could not be kept in your media library. Choose it again." };
    }
    await ctx.settings.set("pictureCopies", { ...pictureCopies, [String(url)]: { ...copy, file } });
    return {};
}

/** Open to everyone, like the media library, as inboxes load it. The address changes with the picture, so it can be cached for good. */
export async function handlePicture(routeCtx: SandboxedRouteContext, ctx: PluginContext): Promise<PluginResponse> {
    const { id, h, show, value } = (routeCtx.input ?? {}) as Record<string, unknown>;
    if (show !== undefined) {
        const drawn = await drawSwatch(show, value);
        return drawn ? pluginResponse({ headers: { "content-type": "image/png" }, body: { kind: "bytes", value: drawn } }) : pluginResponse({ status: 404 });
    }
    const files = typeof id === "string" && /^[0-9a-f]{32}$/.test(id) ? await ctx.kv.get<Files>(fileKey(id)) : null;
    const file = files?.[HEIGHTS.find((height) => String(height) === h) ?? 120];
    if (!file) return pluginResponse({ status: 404 });
    return pluginResponse({ headers: { "content-type": "image/png" }, body: { kind: "bytes", value: decode(file) } });
}

const address = (ctx: PluginContext, id: string, height: Height) =>
    `/_emdash/api/plugins/${encodeURIComponent(ctx.plugin.id)}/picture?${new URLSearchParams({ id, h: String(height) })}`;

/** The address of the picture of a choice in the Appearance tab. The version is there as a later one may draw it differently. */
export const swatchUrl = (ctx: PluginContext, choice: { show: "base" | "accent" | "font" | "radius" | "none"; value: string }) =>
    `/_emdash/api/plugins/${encodeURIComponent(ctx.plugin.id)}/picture?${new URLSearchParams({ ...choice, v: ctx.plugin.version })}`;

/** The address of the plugin's own copy of a picture, or null when the preview page has not made one yet. */
export function copyUrl(ctx: PluginContext, settings: Settings, url: string, height: Height = 120): string | null {
    const copy = settings.pictureCopies[url];
    return copy ? address(ctx, copy.id, height) : null;
}

/** Keeps what the preview page found out by asking the site for a small version of a picture, as a plugin cannot reach the site. */
export async function handleResizer(routeCtx: SandboxedRouteContext, ctx: PluginContext): Promise<{ problem?: string }> {
    if (!isAdmin(routeCtx.user)) return { problem: "Only administrators can change the appearance." };
    const { works } = (routeCtx.input ?? {}) as { works?: unknown };
    if (typeof works !== "boolean") return { problem: "This is not an answer." };
    await ctx.settings.set("resizer", works);
    return {};
}

/**
 * The logo and icon as emails load them. A copy that belongs in the media library and is not there yet is loaded from the
 * plugin, as the original is never sent when there is a copy. The Advanced tab says when that is so.
 */
export function emailPictures(ctx: PluginContext, settings: Settings, siteUrl: string): { logoUrl: string | null; iconUrl: string | null } {
    const load = (url: string) => {
        const file = settings.pictureHome === "library" ? settings.pictureCopies[url]?.file : undefined;
        return safeUrl(file ?? copyUrl(ctx, settings, url) ?? url, siteUrl);
    };
    return { logoUrl: load(settings.logoUrl), iconUrl: load(settings.iconUrl) };
}

/** Which of the logo and icon have a copy that the preview page has yet to add to the media library. */
export function notInLibrary({ pictureHome, pictureCopies, logoUrl, iconUrl }: Settings): Array<"logo" | "icon"> {
    const is = (url: string) => pictureHome === "library" && Boolean(pictureCopies[url] && !pictureCopies[url].file);
    return [...(is(logoUrl) ? ["logo" as const] : []), ...(is(iconUrl) ? ["icon" as const] : [])];
}

// ---------------------------------------------------------------------------
// Earlier logos and icons
// ---------------------------------------------------------------------------

/** A copy that was in use, with the number of broadcasts that went out with it. */
interface Used {
    role: "logo" | "icon";
    sent: number;
    /** When it was last sent, or replaced if it never was. */
    at: string;
    /** Where the emails that were sent load it from. It can be both. */
    homes: PictureHome[];
}

/** Kept apart from the broadcasts, so that clearing those does not forget which pictures sent emails still load. */
const LOG = "state:pictures";

async function updateLog(ctx: PluginContext, change: (log: Record<string, Used>) => Record<string, Used>): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const stored = await ctx.kv.getVersioned<Record<string, Used>>(LOG);
        const { applied } = await ctx.kv.compareAndSet(LOG, stored?.revision ?? null, change(stored?.value ?? {}));
        if (applied) return;
    }
}

type Copies = Pick<NonNullable<BroadcastRecord["pictures"]>, "logo" | "icon">;

/** The copies of the logo and icon, wherever they are. */
function copiesOf({ logoUrl, iconUrl, pictureCopies }: Settings): Copies {
    const [logo, icon] = [pictureCopies[logoUrl]?.id, pictureCopies[iconUrl]?.id];
    return { ...(logo ? { logo } : {}), ...(icon ? { icon } : {}) };
}

/** The copies that an email loads when it is sent with these settings. */
export function picturesInUse(settings: Settings): NonNullable<BroadcastRecord["pictures"]> {
    const home = settings.pictureHome === "plugin" || notInLibrary(settings).length > 0 ? "plugin" : "library";
    return { home, ...copiesOf(settings) };
}

const byId = ({ logo, icon }: Copies) =>
    new Map<string, Used["role"]>([...(icon ? [[icon, "icon"] as const] : []), ...(logo ? [[logo, "logo"] as const] : [])]);

/** Remembers the logo and icon that the new settings no longer use. */
export async function keepEarlier(ctx: PluginContext, before: Settings, after?: Settings): Promise<void> {
    const now = byId(after ? copiesOf(after) : {});
    const gone = [...byId(copiesOf(before))].filter(([id]) => !now.has(id));
    if (gone.length === 0) return;
    const at = new Date().toISOString();
    await updateLog(ctx, (log) => ({ ...Object.fromEntries(gone.map(([id, role]) => [id, { role, sent: 0, at, homes: [] }])), ...log }));
}

/** Counts a broadcast that went out. It is only there to look at, so it must never get in the way of the broadcast. */
export async function countSent(ctx: PluginContext, record: BroadcastRecord): Promise<void> {
    if (!record.pictures) return;
    const { home } = record.pictures;
    const used = [...byId(record.pictures)];
    if (used.length === 0) return;
    const at = record.sentAt ?? record.updatedAt;
    try {
        await updateLog(ctx, (log) => ({
            ...log,
            ...Object.fromEntries(used.map(([id, role]) => [id, { role, sent: (log[id]?.sent ?? 0) + 1, at, homes: [...new Set([...(log[id]?.homes ?? []), home])] }])),
        }));
    } catch (error) {
        ctx.log.warn("Could not count the pictures of a broadcast", { message: error instanceof Error ? error.message : String(error) });
    }
}

export interface PictureHistory {
    /** Every logo and icon that is no longer in use, the most recent first, at the size emails show it. */
    earlier: Array<Used & { url: string }>;
    /** Whether emails were sent that lose a picture without the plugin. */
    needsPlugin: boolean;
}

export async function pictureHistory(ctx: PluginContext, settings: Settings): Promise<PictureHistory> {
    const log = (await ctx.kv.get<Record<string, Used>>(LOG)) ?? {};
    const now = byId(copiesOf(settings));
    return {
        earlier: Object.entries(log)
            .filter(([id]) => !now.has(id))
            .sort(([, a], [, b]) => b.at.localeCompare(a.at))
            .map(([id, used]) => ({ ...used, url: address(ctx, id, used.role === "logo" ? 40 : 32) })),
        needsPlugin: Object.values(log).some(({ homes }) => homes.includes("plugin")),
    };
}
