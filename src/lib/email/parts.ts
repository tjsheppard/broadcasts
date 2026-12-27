import type { Theme } from "../palette.js";
import { escapeHtml } from "./html.js";

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
export const F = `font-family:${FONT};`;
const MONO = "font-family:Consolas,Menlo,'Courier New',monospace;";

/** Width of the body: the 600px card less its side padding. */
export const CONTENT_WIDTH = 536;

/** Tables lay out the pieces below because classic Outlook ignores padding and widths on most other elements. */
export const LAYOUT_TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;

/** Markup only classic Outlook reads. It draws email with Word; every other client sees a comment. */
export const outlookOnly = (html: string) => `<!--[if mso]>${html}<![endif]-->`;
/** Markup every client except classic Outlook reads. */
export const exceptOutlook = (html: string) => `<!--[if !mso]><!-->${html}<!--<![endif]-->`;

type Wrapper = [open: string, close: string];

/**
 * Wraps content in one element for classic Outlook and another for everyone else. Outlook has no floats and only
 * pads table cells, so it needs a table where others do better with ordinary elements.
 */
export function wrap(html: string, outlook: Wrapper, others: Wrapper): string {
    return `${outlookOnly(outlook[0])}${exceptOutlook(others[0])}${html}${exceptOutlook(others[1])}${outlookOnly(outlook[1])}`;
}

/** Space around a full-width table. Classic Outlook cannot be trusted with the margins of tables, so it gets a padded cell. */
export function spaced(html: string, space: string): string {
    return wrap(
        html,
        [`<table ${LAYOUT_TABLE} width="100%"><tr><td style="padding:${space};">`, "</td></tr></table>"],
        [`<div style="clear:both;margin:${space};">`, "</div>"],
    );
}

/** Ends the wrapping of text beside an image. Classic Outlook only obeys the old attribute. */
export const CLEAR_FLOATS = `${outlookOnly('<br clear="all" style="font-size:1px;line-height:1px;">')}<div style="clear:both;"></div>`;

export const bodyText = (t: Theme) => `${F}font-size:16px;line-height:1.6;color:${t.text};`;

export function paragraph(html: string, t: Theme, extra = ""): string {
    return `<p class="em-text" style="margin:0 0 16px;${bodyText(t)}${extra}">${html}</p>`;
}

export function divider(t: Theme): string {
    // Classic Outlook draws its own thick grey bar for an <hr>.
    const line = `<table ${LAYOUT_TABLE} width="100%"><tr><td style="border-top:1px solid ${t.rule};font-size:1px;line-height:1px;">&nbsp;</td></tr></table>`;
    return `${exceptOutlook(`<hr class="em-rule" style="clear:both;border:0;border-top:1px solid ${t.rule};margin:24px 0;">`)}${outlookOnly(`<table ${LAYOUT_TABLE} width="100%"><tr><td style="padding:24px 0;">${line}</td></tr></table>`)}`;
}

/** Classic Outlook ignores the padding of the link, so there the cell carries it instead. */
export function button(label: string, href: string, t: Theme, outline = false): string {
    const cell = outline
        ? `style="border:1px solid ${t.accent};border-radius:6px;mso-padding-alt:12px 22px;"`
        : `bgcolor="${t.accent}" style="background:${t.accent};border-radius:6px;mso-padding-alt:12px 22px;"`;
    const link = outline ? 'class="em-link" ' : "";
    const table = `<table ${LAYOUT_TABLE}><tr><td ${cell}><a href="${escapeHtml(href)}" ${link}style="display:inline-block;padding:12px 22px;mso-padding-alt:0;${F}font-size:16px;font-weight:600;color:${outline ? t.accent : t.onAccent};text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>`;
    return wrap(
        table,
        [`<table ${LAYOUT_TABLE}><tr><td style="padding:8px 0 16px;">`, "</td></tr></table>"],
        ['<div style="margin:8px 0 16px;">', "</div>"],
    );
}

export interface ImageOptions {
    src: string;
    alt: string;
    caption: string;
    /** Displayed width in pixels. Also set as an attribute, the only width classic Outlook uses for images. */
    width: number;
    href?: string | null;
}

/** An image that fills its container, with an optional link and caption. */
export function image({ src, alt, caption, width, href }: ImageOptions, t: Theme): string {
    const img = `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${width}" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:4px;">`;
    const captionHtml = caption
        ? `<p class="em-muted" style="margin:6px 0 0;${F}font-size:13px;color:${t.muted};">${escapeHtml(caption)}</p>`
        : "";
    return `${href ? `<a href="${escapeHtml(href)}" style="text-decoration:none;">${img}</a>` : img}${captionHtml}`;
}

/** A shaded, bordered box. */
function box(html: string, t: Theme, style: string, extraClass = ""): string {
    return spaced(
        `<table ${LAYOUT_TABLE} width="100%"><tr><td class="em-shade em-rule em-text${extraClass}" bgcolor="${t.page}" style="background:${t.page};border:1px solid ${t.rule};border-radius:6px;padding:14px 16px;${style}">${html}</td></tr></table>`,
        "0 0 16px",
    );
}

/** Stands in for something email cannot show, such as a video. */
export function linkCard(title: string, label: string, href: string, t: Theme): string {
    const heading = title ? `<strong class="em-head" style="color:${t.head};">${escapeHtml(title)}</strong><br>` : "";
    return box(
        `${heading}<a href="${escapeHtml(href)}" class="em-link" style="color:${t.accent};text-decoration:underline;">${escapeHtml(label)}</a>`,
        t,
        bodyText(t),
    );
}

/**
 * Line breaks and non-breaking spaces keep the layout of the code. A <pre> would too, but classic Outlook
 * never wraps its long lines and stretches the whole email instead.
 */
export function codeBox(code: string, filename: string, t: Theme): string {
    const lines = code.split("\n").map((line) =>
        escapeHtml(line)
            .replace(/^ +| {2,}/g, (spaces) => "&nbsp;".repeat(spaces.length))
            // Resend fills in {{{placeholders}}}; code should show them as written.
            .replace(/\{/g, "&#123;"),
    );
    const name = filename
        ? `<span class="em-muted" style="font-size:12px;color:${t.muted};">${escapeHtml(filename)}</span><br>`
        : "";
    return box(
        `${name}${lines.join("<br>")}`,
        t,
        `${MONO}font-size:14px;line-height:1.5;color:${t.text};word-break:break-word;overflow-wrap:anywhere;`,
        " em-code",
    );
}
