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

const SAFE_PROTOCOLS = new Set(["https:", "http:", "mailto:", "tel:"]);

/** Resolve to an absolute http(s), mailto or tel URL, or null. Relative URLs use the site base. */
export function safeUrl(href: unknown, base: string): string | null {
    if (typeof href !== "string" || href.trim() === "") return null;
    try {
        const url = new URL(href.trim(), base);
        return SAFE_PROTOCOLS.has(url.protocol) ? url.toString() : null;
    } catch {
        return null;
    }
}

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
