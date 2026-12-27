import type { RenderContext, Rendered } from "./html.js";
import { linkCard } from "./parts.js";

const VIDEO_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com)$/;

/** A link in place of something email cannot play or load. */
export function card(title: string, label: string, href: string, c: RenderContext): Rendered {
    c.notes.add("Videos and embedded content appear as links in the email.");
    return { html: linkCard(title, label, href, c.theme), text: `${title ? `${title}\n` : ""}${label}: ${href}` };
}

/** A link to an embedded page, worded for what it holds. */
export function embedCard(title: string, href: string, c: RenderContext, provider = ""): Rendered {
    const host = new URL(href).hostname.replace(/^www\./, "");
    if (provider === "audio") return card(title, "Listen to the audio", href, c);
    if (provider === "video" || VIDEO_HOST.test(host)) return card(title, "Watch the video", href, c);
    return card(title, `View on ${host}`, href, c);
}
