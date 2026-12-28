import type { Theme } from "../palette.js";
import { escapeHtml } from "./html.js";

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

export const bodyText = (t: Theme) => `${t.font}font-size:16px;line-height:1.6;color:${t.text};`;

/**
 * Links have the strongest text colour whatever text they are in, small print included, in bold with a line in the
 * accent colour. The line is a border, as few email apps can colour or thicken a real underline. Classic Outlook cannot draw it, so render.ts gives it an underline.
 */
export const textLink = (html: string, href: string, t: Theme) =>
    `<a href="${escapeHtml(href)}" class="em-link" style="color:${t.head};font-weight:bold;text-decoration:none;border-bottom:1px solid ${t.accent};">${html}</a>`;

export function paragraph(html: string, t: Theme, extra = ""): string {
    return `<p class="em-text" style="margin:0 0 16px;${bodyText(t)}${extra}">${html}</p>`;
}

export function divider(t: Theme): string {
    // Classic Outlook draws its own thick grey bar for an <hr>.
    const line = `<table ${LAYOUT_TABLE} width="100%"><tr><td style="border-top:1px solid ${t.rule};font-size:1px;line-height:1px;">&nbsp;</td></tr></table>`;
    return `${exceptOutlook(`<hr class="em-rule" style="clear:both;border:0;border-top:1px solid ${t.rule};margin:24px 0;">`)}${outlookOnly(`<table ${LAYOUT_TABLE} width="100%"><tr><td style="padding:24px 0;">${line}</td></tr></table>`)}`;
}

const HEADING_STYLES: Record<string, { tag: string; style: string }> = {
    // The email's own title is the only <h1>.
    h1: { tag: "h2", style: "margin:28px 0 12px;font-size:26px;line-height:1.25;" },
    h2: { tag: "h2", style: "margin:24px 0 12px;font-size:22px;line-height:1.3;" },
    h3: { tag: "h3", style: "margin:20px 0 10px;font-size:18px;line-height:1.35;" },
    h4: { tag: "h4", style: "margin:16px 0 8px;font-size:16px;line-height:1.4;" },
    h5: { tag: "h5", style: "margin:16px 0 8px;font-size:15px;line-height:1.4;" },
    h6: { tag: "h6", style: "margin:16px 0 8px;font-size:14px;line-height:1.4;" },
};

export const isHeading = (style: unknown): style is string => typeof style === "string" && Object.hasOwn(HEADING_STYLES, style);

export function heading(level: string, html: string, t: Theme, extra = ""): string {
    const { tag, style } = HEADING_STYLES[level];
    return `<${tag} class="em-head" style="${style}${t.font}color:${t.head};${extra}">${html}</${tag}>`;
}

export function quoteBox(html: string, t: Theme): string {
    return wrap(
        html,
        [
            `<table ${LAYOUT_TABLE}><tr><td style="border-left:3px solid ${t.quoteBorder};padding:4px 0 4px 16px;">`,
            '</td></tr><tr><td height="16" style="font-size:1px;line-height:16px;mso-line-height-rule:exactly;">&nbsp;</td></tr></table>',
        ],
        [
            `<blockquote class="em-text em-rule" style="margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid ${t.quoteBorder};">`,
            "</blockquote>",
        ],
    );
}

/**
 * A table of content, as opposed to one that lays out the email. An element around it draws the outer border, since a
 * table whose cells share their borders cannot have round corners.
 */
export function contentTable(rows: string, t: Theme): string {
    const border = `border:1px solid ${t.rule};`;
    const framed = wrap(
        `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">${rows}</table>`,
        [`<table ${LAYOUT_TABLE} width="100%"><tr><td style="${border}">`, "</td></tr></table>"],
        [`<div class="em-rule" style="${border}border-radius:${t.radius.table};overflow:auto;">`, "</div>"],
    );
    return spaced(framed, "0 0 16px");
}

interface CellOptions {
    header?: boolean;
    align?: string;
    attributes?: string;
    /** Whether the cell touches the top or left edge of the table, where the table's own border is. */
    atTop: boolean;
    atLeft: boolean;
}

export function tableCell(html: string, t: Theme, { header = false, align = "left", attributes = "", atTop, atLeft }: CellOptions): string {
    const tag = header ? "th" : "td";
    const look = header ? `background:${t.shade};font-weight:600;color:${t.head};` : `color:${t.text};`;
    const line = `1px solid ${t.rule};`;
    const borders = `${atTop ? "" : `border-top:${line}`}${atLeft ? "" : `border-left:${line}`}`;
    return `<${tag}${attributes}${header ? ` bgcolor="${t.shade}"` : ""} align="${align}" valign="top" class="${header ? "em-shade em-head" : "em-text"} em-rule" style="${borders}padding:8px 12px;${t.font}font-size:15px;line-height:1.5;text-align:${align};word-break:break-word;${look}">${html || "&nbsp;"}</${tag}>`;
}

/** Classic Outlook ignores the padding of the link, so there the cell carries it instead. */
function buttonTable(label: string, href: string, t: Theme, outline = false): string {
    const cell = outline
        ? `class="em-outline" style="border:1px solid ${t.accent};border-radius:${t.radius.button};mso-padding-alt:12px 22px;"`
        : `class="em-button" bgcolor="${t.accent}" style="background:${t.accent};border-radius:${t.radius.button};mso-padding-alt:12px 22px;"`;
    return `<table ${LAYOUT_TABLE}><tr><td ${cell}><a href="${escapeHtml(href)}" class="${outline ? "em-head" : "em-on-button"}" style="display:inline-block;padding:12px 22px;mso-padding-alt:0;${t.font}font-size:16px;font-weight:600;color:${outline ? t.head : t.onAccent};text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>`;
}

export function button(label: string, href: string, t: Theme, outline = false): string {
    return wrap(
        buttonTable(label, href, t, outline),
        [`<table ${LAYOUT_TABLE}><tr><td style="padding:8px 0 16px;">`, "</td></tr></table>"],
        ['<div style="margin:8px 0 16px;">', "</div>"],
    );
}

export interface ButtonOptions {
    label: string;
    href: string;
    outline: boolean;
}

/** Whether these fit beside each other, going by the padding and gap of each and a generous width per letter. */
export const buttonsFit = (buttons: ButtonOptions[]) =>
    buttons.reduce((width, { label }) => width + 58 + label.length * 10, 0) <= CONTENT_WIDTH;

/** Buttons beside each other. They wrap on a narrow screen, except in classic Outlook, which has none. */
export function buttonRow(buttons: ButtonOptions[], t: Theme): string {
    const cells = buttons.map(({ label, href, outline }) =>
        wrap(
            buttonTable(label, href, t, outline),
            ['<td style="padding:8px 12px 16px 0;">', "</td>"],
            ['<div style="display:inline-block;vertical-align:top;margin:8px 12px 0 0;">', "</div>"],
        ),
    );
    return wrap(cells.join(""), [`<table ${LAYOUT_TABLE}><tr>`, "</tr></table>"], ['<div style="margin:0 0 16px;">', "</div>"]);
}

export interface ImageOptions {
    src: string;
    /** Shown instead of `src` in dark mode, by the clients that support it. */
    darkSrc?: string | null;
    alt: string;
    caption: string;
    /** Displayed width in pixels. Also set as an attribute, the only width classic Outlook uses for images. */
    width: number;
    href?: string | null;
}

/** An image that fills its container, with an optional link and caption. */
export function image({ src, darkSrc, alt, caption, width, href }: ImageOptions, t: Theme): string {
    const draw = (url: string, display: "block" | "none", className = "") =>
        `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" width="${width}"${className && ` class="${className}"`} style="display:${display};width:100%;max-width:100%;height:auto;border:0;border-radius:${t.radius.image};">`;
    // Classic Outlook has no dark-mode styles and may show hidden images, so it only gets the light one.
    const img = darkSrc
        ? `${draw(src, "block", "em-light")}${exceptOutlook(draw(darkSrc, "none", "em-dark"))}`
        : draw(src, "block");
    const captionHtml = caption
        ? `<p class="em-muted" style="margin:6px 0 0;${t.font}font-size:13px;color:${t.muted};">${escapeHtml(caption)}</p>`
        : "";
    return `${href ? `<a href="${escapeHtml(href)}" style="text-decoration:none;">${img}</a>` : img}${captionHtml}`;
}

/**
 * A shaded, bordered box. The border is on an element around the shaded one, as the new Outlook brightens the border of
 * anything that has a background in dark mode.
 */
function box(html: string, t: Theme, style: string, extraClass = ""): string {
    const border = `border:1px solid ${t.rule};`;
    const framed = wrap(
        `<table ${LAYOUT_TABLE} width="100%"><tr><td class="em-shade em-text${extraClass}" bgcolor="${t.shade}" style="background:${t.shade};padding:14px 16px;${style}">${html}</td></tr></table>`,
        [`<table ${LAYOUT_TABLE} width="100%"><tr><td style="${border}">`, "</td></tr></table>"],
        [`<div class="em-rule" style="${border}border-radius:${t.radius.box};overflow:hidden;">`, "</div>"],
    );
    return spaced(framed, "0 0 16px");
}

/** Stands in for something email cannot show, such as a video. */
export function linkCard(title: string, label: string, href: string, t: Theme): string {
    const heading = title ? `<strong class="em-head" style="color:${t.head};">${escapeHtml(title)}</strong><br>` : "";
    return box(
        `${heading}${textLink(escapeHtml(label), href, t)}`,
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
            // The provider fills in {{{placeholders}}}; code should show them as written.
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
