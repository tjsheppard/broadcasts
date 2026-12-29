import type { Theme } from "../palette.js";

const MEDIA_FILE_PATH = "/_emdash/api/media/file/";

/** One piece of the email, in both versions. */
export interface Rendered {
    html: string;
    text: string;
}

/** What every part of the body needs, plus what it reports back. The arrays, sets and maps are shared by nested blocks. */
export interface RenderContext {
    siteUrl: string;
    /** Absolute public URL of the entry; without one, unsupported blocks are skipped instead of cutting the email. */
    entryUrl: string | null;
    theme: Theme;
    /** Whether the site can make smaller versions of its pictures (see `forEmail`). */
    resizeImages: boolean;
    /** Problems that block sending. */
    errors: string[];
    /** Types of the blocks that could not be rendered. */
    skipped: string[];
    /** Simplifications the editor should know about. */
    notes: Set<string>;
    /** Items rendered so far per numbered list, so a list interrupted by other blocks carries on counting. */
    listCounts: Map<string, number>;
    depth: number;
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** The provider fills in {{{placeholders}}}. Code should show them as written, so this keeps it from finding any. */
export const codeHtml = (html: string) => html.replaceAll("{", "&#123;");
/** The same for plain text, with spaces of no width between the braces. Fewer than three are left alone, to copy cleanly. */
export const codeText = (text: string) => text.replace(/\{{3,}/g, (braces) => [...braces].join("\u200b"));

const SAFE_PROTOCOLS = new Set(["https:", "http:", "mailto:", "tel:"]);

/**
 * Resolve to an absolute http(s), mailto or tel URL, or null. Relative URLs use the site base, which can be empty.
 * Braces are encoded, as the provider would fill in {{{placeholders}}} and so give a reader's details to whoever runs the address.
 */
export function safeUrl(href: unknown, base: string): string | null {
    if (typeof href !== "string" || href.trim() === "") return null;
    try {
        const url = new URL(href.trim(), base || undefined);
        return SAFE_PROTOCOLS.has(url.protocol) ? url.toString().replaceAll("{", "%7B").replaceAll("}", "%7D") : null;
    } catch {
        return null;
    }
}

/** Where a link leads. A link to a heading on the same page has to open that page, as the email has no such place. */
export function linkUrl(href: unknown, c: RenderContext): string | null {
    const fragment = str(href).startsWith("#");
    if (fragment && (str(href) === "#" || !c.entryUrl)) return null;
    return safeUrl(href, fragment && c.entryUrl ? c.entryUrl : c.siteUrl);
}

/** A link in the plain-text version. */
export const linkText = (text: string, href: string) =>
    href.replace(/^(mailto|tel):/, "") === text ? text : `${text} (${href})`;

/** Like safeUrl, but only for something a browser can load. */
export function webUrl(href: unknown, base: string): string | null {
    const url = safeUrl(href, base);
    return url && /^https?:/.test(url) ? url : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function records(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function str(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

export function positiveNumber(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/** Public URL for an image field value or Portable Text image asset. */
export function mediaUrl(value: unknown, siteUrl: string): string | null {
    if (typeof value === "string") return webUrl(value, siteUrl);
    if (!isRecord(value)) return null;
    const asset = isRecord(value.asset) ? value.asset : {};
    for (const candidate of [value.src, value.url, asset.url, asset.src]) {
        const resolved = webUrl(candidate, siteUrl);
        if (resolved) return resolved;
    }
    // Another provider's asset id means nothing to this site's media route.
    const provider = str(asset.provider) || str(value.provider);
    if (provider && provider !== "local") return null;

    // Media placed by a site seed carries its storage key here instead of a URL.
    for (const meta of [value.meta, asset.meta]) {
        const key = isRecord(meta) ? str(meta.storageKey) : "";
        if (key) return webUrl(`${MEDIA_FILE_PATH}${key.split("/").map(encodeURIComponent).join("/")}`, siteUrl);
    }
    const id = [value.id, asset._ref, asset.id].map(str).find(Boolean);
    if (!id) return null;
    // Imported content can hold the image address itself as the reference.
    return webUrl(/^(https?:\/)?\//.test(id) ? id : `${MEDIA_FILE_PATH}${encodeURIComponent(id)}`, siteUrl);
}

/** Twice the width of the email, which is sharp on any screen. */
const RESIZED_WIDTH = 1200;

/**
 * The address where EmDash makes a smaller version of a picture in the media library. Photos stay JPEG. The rest becomes a PNG
 * with fewer colours, a quarter of the size of a full one, which keeps transparency and shows in classic Outlook. A GIF can
 * move, an SVG is small already, and not every host reads AVIF, so those are left alone. When it cannot resize a picture,
 * EmDash answers with the original.
 */
function resizedUrl(src: string, siteUrl: string): string | null {
    const { origin, pathname } = new URL(src);
    const [, extension] = /^\/_emdash\/api\/media\/file\/[\w.-]+\.(jpe?g|png|webp)$/i.exec(pathname) ?? [];
    if (!extension || !siteUrl || origin !== new URL(siteUrl).origin) return null;
    const [quality, format] = /^jpe?g$/i.test(extension) ? ["82", "jpeg"] : ["90", "png"];
    // EmDash redirects any other order of these.
    return `${origin}/_image?${new URLSearchParams({ href: pathname, w: String(RESIZED_WIDTH), q: quality, f: format })}`;
}

/** A picture as emails load it. */
export const forEmail = (src: string, c: RenderContext): string => (c.resizeImages && resizedUrl(src, c.siteUrl)) || src;

/** The address of an image, noting formats classic Outlook cannot be relied on to show. */
export function imageUrl(value: unknown, c: RenderContext): string | null {
    const original = mediaUrl(value, c.siteUrl);
    const src = original && forEmail(original, c);
    if (src && /\.(webp|avif|svg)$/i.test(new URL(src).pathname)) {
        c.notes.add("Classic Outlook for Windows may leave WebP, AVIF and SVG images blank. JPG and PNG work everywhere.");
    }
    return src;
}

export function imageText(alt: string, caption = "", href?: string | null): string {
    return `${alt ? `[Image: ${alt}]` : "[Image]"}${href ? ` (${href})` : ""}${caption && `\n${caption}`}`;
}

export const quoteText = (text: string) =>
    text
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
