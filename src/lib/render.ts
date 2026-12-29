import { renderBlocks } from "./email/blocks.js";
import { escapeHtml, imageText, imageUrl, isRecord, positiveNumber, safeUrl, str, type RenderContext } from "./email/html.js";
import { CLOSE_CELL, openCell, button, CONTENT_WIDTH, exceptOutlook, image, LAYOUT_TABLE, linkCard, outlookOnly, textLink } from "./email/parts.js";
import type { EntryFields } from "./fields.js";
import { resolveTheme, type Theme } from "./palette.js";

export { safeUrl };

const GMAIL_CLIP_BYTES = 100_000;

interface RenderInput {
    subject: string;
    preheader: string;
    fields: EntryFields;
    /** Absolute public URL of the entry, when it can be determined. */
    entryUrl: string | null;
    siteUrl: string;
    /** Who the email is from: the name of the site, unless an administrator chose another. */
    siteName: string;
    /** Under the name in the footer. Without one the name is not there either, as the last line has it. */
    tagline?: string;
    /** What the provider replaces with the unsubscribe address of each recipient (see providers/provider.ts). */
    unsubscribeUrl: string;
    /** Language of the entry, so screen readers and translation tools treat the email correctly. */
    locale?: string;
    /** Absolute logo image URL for the email header; without one the icon is shown there, or the site name as text when both are absent. */
    logoUrl?: string | null;
    /** Absolute image URL that signs off the email in the footer. Without a logo it is in the header instead. */
    iconUrl?: string | null;
    /** Postal address of the sender, shown in the footer. May span several lines. */
    senderAddress?: string;
    /** Tailwind colour name for the greys (see palette.ts); unknown or absent means the default. */
    baseColor?: string;
    /** Tailwind colour name for buttons and the lines under links; unknown or absent means the default. */
    accentColor?: string;
    /** Name of the font (see palette.ts); unknown or absent means the default. */
    font?: string;
    /** Name of the corner radius (see palette.ts); unknown or absent means the default. */
    radius?: string;
    /** Why someone gets this email, when it is not because they subscribed. It then has no unsubscribe link. */
    reason?: string;
    /** Words at the bottom of every email. May span several lines. */
    footerText?: string;
    /** Words for the emails of this entry's collection, above those for every email. */
    collectionFooterText?: string;
    /** Whether the entry has a web page, which the email then links to at the top and at the end. Defaults to true. */
    hasWebPage?: boolean;
    /** Whether the site can make smaller versions of its pictures. Defaults to false, which sends the originals. */
    resizeImages?: boolean;
    /**
     * Put the entry's title as a heading, and its excerpt as the subtitle under it, above the body. These are not the subject
     * and preview text, which an editor can word differently for the inbox. Defaults to false.
     */
    showTitle?: boolean;
}

export interface RenderResult {
    html: string;
    text: string;
    /** Problems that block any email, including a test. */
    errors: string[];
    /** Extra problems that only block a real broadcast. */
    sendErrors: string[];
    /** Things the editor should know about but that do not block approval. */
    warnings: string[];
    /** Whether the entry has pictures from the media library, also when they go through EmDash's resizer. */
    usesLibrary: boolean;
}

/** Counts what a reader sees as one character, so an emoji is never cut in half. */
function truncate(text: string, maxLength: number): string {
    const characters = Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment);
    if (characters.length <= maxLength) return text;
    const slice = characters.slice(0, maxLength).join("");
    const space = slice.lastIndexOf(" ");
    return `${(space > 0 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

/** A full stop after a title, or after a single letter as in "J. Smith" and "e.g.", does not end a sentence. */
const SENTENCE_END = /(?:(?<!(?<![\p{L}'’])(?:\p{L}|Mrs?|Ms|Dr|Prof|Rev|St|vs))\.|[!?])(?=\s|$)/iu;

export function firstSentence(text: string, maxLength = 110): string {
    const trimmed = text.trim();
    const end = trimmed.search(SENTENCE_END);
    return truncate(end < 0 ? trimmed : trimmed.slice(0, end + 1), maxLength);
}

/**
 * Outlook on the web and the new Outlook apps use the dark colours below, but then turn every background into the same
 * mid grey, in a way that no style can undo. They leave shadows alone, so one that fills the element covers the grey.
 * Buttons go without: Outlook also makes their text white, which only reads on its own darker version of the accent.
 */
const fill = (color: string) => `background:${color}!important;box-shadow:inset 0 0 0 2000px ${color}!important`;

function darkModeCss(t: Theme): string {
    return `:root{color-scheme:light dark;supported-color-schemes:light dark;}
@media (prefers-color-scheme:dark){
.em-bg{${fill(t.dark.page)}}
.em-card{${fill(t.dark.card)}}
.em-shade{${fill(t.dark.page)}}
.em-text{color:${t.dark.text}!important}
.em-head{color:${t.dark.head}!important}
.em-muted{color:${t.dark.muted}!important}
.em-link{color:${t.dark.head}!important;border-color:${t.dark.accent}!important}
.em-mark .em-link{color:#18181b!important;border-color:#18181b!important}
.em-button{background:${t.dark.accent}!important}
.em-on-button{color:${t.dark.onAccent}!important}
.em-outline{border-color:${t.dark.accent}!important}
.em-rule{border-color:${t.dark.rule}!important}
.em-light{display:none!important}
.em-dark{display:block!important}
}`;
}

/**
 * Classic Outlook draws no borders around text, so links get an ordinary underline. It also falls back to Times
 * New Roman when it does not know the first font of a list, and scales images by the screen's zoom level unless
 * told the resolution.
 */
const outlookHead = (t: Theme) => outlookOnly(`
<style>
table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt}
td,th,p,h1,h2,h3,h4,h5,h6,div,li,a,span{font-family:${t.outlookFont}!important}
.em-link{text-decoration:underline!important}
.em-code,.em-code span{font-family:Consolas,'Courier New',monospace!important}
</style>
<xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml>
`);

export const LOGO_HEIGHT = 40;
export const FOOTER_ICON_HEIGHT = 32;
/** The widest that the logo and icon get. */
const PICTURE_WIDTH = 160;

/** Classic Outlook ignores maximum sizes, so there the logo gets a set height. */
function logo(src: string, alt: string): string {
    const source = `src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"`;
    return `${exceptOutlook(`<img ${source} class="em-logo" style="display:block;border:0;height:auto;max-height:${LOGO_HEIGHT}px;max-width:${PICTURE_WIDTH}px;">`)}${outlookOnly(`<img ${source} height="${LOGO_HEIGHT}" border="0">`)}`;
}

function icon(src: string, alt: string, height: number, t: Theme): string {
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" height="${height}" border="0" style="display:block;border:0;height:${height}px;width:auto;max-width:${PICTURE_WIDTH}px;border-radius:${t.radius.icon};">`;
}

export function renderEmail(input: RenderInput): RenderResult {
    const { fields, entryUrl, siteUrl, unsubscribeUrl } = input;
    const theme = resolveTheme(input.baseColor, input.accentColor, input.font, input.radius);
    const hasWebPage = input.hasWebPage !== false;
    const showTitle = input.showTitle === true;
    const errors: string[] = [];
    const sendErrors: string[] = [];
    const warnings: string[] = [];

    if (!input.subject.trim()) errors.push("The subject is empty.");
    if (!fields.title) errors.push("The entry has no title.");
    if (!entryUrl && hasWebPage) {
        sendErrors.push(
            "The entry has no public URL, so the email cannot link to its web page. Set the site URL in EmDash's general settings and give the entry a slug. If these entries have no web page, an administrator can turn that off for the collection in Broadcasts, under Collections.",
        );
    }

    const context: RenderContext = {
        siteUrl,
        entryUrl,
        theme,
        resizeImages: input.resizeImages === true,
        errors: [],
        skipped: [],
        notes: new Set(),
        listCounts: new Map(),
        depth: 0,
    };
    const body = renderBlocks(fields.body, context);
    const { skipped } = context;
    errors.push(...new Set(context.errors));
    if (!body.hasContent) errors.push("The entry has no body content to send.");
    if (body.truncated) {
        warnings.push(
            `The email stops at the first unsupported block (${skipped[0]}) and links to the entry for the rest.`,
        );
    } else if (skipped.length > 0) {
        const kinds = [...new Set(skipped)].join(", ");
        warnings.push(
            `${skipped.length} unsupported block${skipped.length === 1 ? "" : "s"} will be left out of the email (${kinds}).`,
        );
    }

    // The featured image of the entry, above everything it says.
    const picture = fields.image ? imageUrl(fields.image, context) : null;
    if (fields.image && !picture) warnings.push("The featured image has no public URL, so the email goes out without it.");
    const pictureAlt = isRecord(fields.image) ? str(fields.image.alt) : "";
    const pictureWidth = Math.min((isRecord(fields.image) && positiveNumber(fields.image.width)) || CONTENT_WIDTH, CONTENT_WIDTH);
    // Images fill what they are in, so this keeps a small one at its own size.
    const pictureRow = picture
        ? `<tr><td style="padding:20px 32px 0;">\n<div style="max-width:${pictureWidth}px;">${image({ src: picture, alt: pictureAlt, caption: "", width: pictureWidth }, theme)}</div>\n</td></tr>\n`
        : "";
    warnings.push(...context.notes);

    const cta = entryUrl && body.truncated ? button("Continue reading on the web", entryUrl, theme) : "";
    // Names the entry, so it is clear that the link is to all of it and not to the last thing in the email.
    const readLabel = `Read “${fields.title}” on the web`;
    const readOnline = entryUrl && hasWebPage && !body.truncated ? linkCard("", readLabel, entryUrl, theme) : "";

    const hiddenPreheader = input.preheader
        ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(input.preheader)}${"&zwnj;&nbsp;".repeat(30)}</div>`
        : "";

    const siteLink = safeUrl(siteUrl, siteUrl);
    const toSite = (html: string) => (siteLink ? `<a href="${escapeHtml(siteLink)}" style="text-decoration:none;">${html}</a>` : html);
    const home = toSite(
        input.logoUrl
            ? logo(input.logoUrl, input.siteName)
            : input.iconUrl
                ? icon(input.iconUrl, input.siteName, LOGO_HEIGHT, theme)
                : `<span class="em-head" style="${theme.font}font-size:18px;font-weight:700;color:${theme.head};">${escapeHtml(input.siteName)}</span>`,
    );
    // Beside a wide logo on a phone, the link needs the room to break onto a second line.
    const header =
        entryUrl && hasWebPage
            ? `${openCell('valign="middle"')}${home}</td><td class="em-muted" align="right" valign="middle" style="padding-left:16px;${theme.font}font-size:13px;line-height:1.6;text-align:right;word-break:normal;color:${theme.muted};${input.logoUrl ? "" : "white-space:nowrap;"}">${textLink("Read on the web", entryUrl, theme)}${CLOSE_CELL}`
            : home;

    const titleRow = showTitle
        ? `<tr><td style="padding:20px 32px 8px;">
<h1 class="em-head" style="margin:0 0 8px;${theme.font}font-size:28px;line-height:1.25;color:${theme.head};">${escapeHtml(fields.title)}</h1>${fields.excerpt
            ? `\n<p class="em-muted" style="margin:0;${theme.font}font-size:18px;line-height:1.5;color:${theme.muted};">${escapeHtml(fields.excerpt)}</p>`
            : ""
        }
</td></tr>
`
        : "";

    // A second mark only says something when it is not the one at the top. It has a row of its own, as classic Outlook ignores margins on images.
    const signOff = input.logoUrl && input.iconUrl ? toSite(icon(input.iconUrl, input.siteName, FOOTER_ICON_HEIGHT, theme)) : "";
    const footerLine = `border-top:1px solid ${theme.rule};`;
    const signOffRow = signOff ? `<tr><td class="em-rule" style="padding:24px 32px 0;${footerLine}">${signOff}</td></tr>\n` : "";

    const addressLines = (input.senderAddress ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const addressHtml = addressLines.length
        ? `${addressLines.map(escapeHtml).join("<br>")}<br><br>`
        : "";

    const tagline = input.tagline?.trim();
    const brandHtml = tagline ? `<strong class="em-head" style="color:${theme.head};">${escapeHtml(input.siteName)}</strong><br>${escapeHtml(tagline)}<br><br>` : "";

    // The collection's words come first, as they are about what was just read.
    const footerNotes = [input.collectionFooterText, input.footerText]
        .map((note) => (note ?? "").split(/\r?\n/).map((line) => line.trim()).join("\n").trim())
        .filter(Boolean);
    const footerNotesHtml = footerNotes.map((note) => `${escapeHtml(note).replaceAll("\n", "<br>")}<br><br>`).join("");
    const footerReason = input.reason ?? `You are receiving this email because you subscribed to ${input.siteName}${siteLink ? ` (${siteLink})` : ""}.`;
    const footerReasonHtml = input.reason
        ? escapeHtml(input.reason)
        : `You are receiving this email because you subscribed to ${siteLink ? textLink(escapeHtml(input.siteName), siteLink, theme) : escapeHtml(input.siteName)}.<br>\n${textLink("Unsubscribe", unsubscribeUrl, theme)}`;

    const html = `<!doctype html>
<html lang="${escapeHtml(input.locale || "en")}" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeHtml(input.subject)}</title>
<style>
${darkModeCss(theme)}
.em-link:hover{border-bottom-width:2px!important}
@media (max-width:480px){
.em-float{float:none!important;width:100%!important;max-width:100%!important;margin:0 0 16px!important}
}
@media (max-width:360px){
.em-logo{max-width:120px!important}
}
</style>
${outlookHead(theme)}
</head>
<body class="em-bg" bgcolor="${theme.page}" style="margin:0;padding:0;background:${theme.page};${theme.font}">
${hiddenPreheader}
<table ${LAYOUT_TABLE} class="em-bg" width="100%" bgcolor="${theme.page}" style="background:${theme.page};">
<tr><td align="center" style="padding:24px 12px;">
${outlookOnly(`<table ${LAYOUT_TABLE} width="600" align="center"><tr><td>`)}
<table ${LAYOUT_TABLE} class="em-card" width="100%" bgcolor="${theme.card}" style="width:100%;max-width:600px;background:${theme.card};border-radius:${theme.radius.card};overflow:hidden;word-break:break-word;">
<tr><td style="padding:24px 32px 0;">
${header}
</td></tr>
${pictureRow}${titleRow}<tr><td style="padding:${showTitle ? "8px" : "20px"} 32px 16px;">
${body.html}
${cta}
${readOnline}
</td></tr>
${signOffRow}<tr><td class="em-muted em-rule" style="padding:${signOff ? "12px" : "16px"} 32px 28px;${signOff ? "" : footerLine}${theme.font}font-size:12px;line-height:1.5;color:${theme.muted};">
${brandHtml}${footerNotesHtml}${addressHtml}${footerReasonHtml}
</td></tr>
</table>
${outlookOnly(CLOSE_CELL)}
</td></tr>
</table>
</body>
</html>`;

    const textParts = [
        input.siteName,
        ...(entryUrl && hasWebPage ? [`Read on the web: ${entryUrl}`] : []),
        ...(picture && pictureAlt ? [imageText(pictureAlt)] : []),
        ...(showTitle ? [fields.title, fields.excerpt] : []),
        body.text,
    ].filter(Boolean);
    if (entryUrl && (hasWebPage || body.truncated)) {
        textParts.push(`${body.truncated ? "Continue reading on the web" : readLabel}: ${entryUrl}`);
    }
    textParts.push(`--\n${[tagline && `${input.siteName}\n${tagline}`, ...footerNotes, addressLines.join("\n"), footerReason].filter(Boolean).join("\n\n")}${input.reason ? "" : `\nUnsubscribe: ${unsubscribeUrl}`}`);
    const text = textParts.join("\n\n");

    if (!input.reason && (!unsubscribeUrl || !html.includes(escapeHtml(unsubscribeUrl)))) {
        errors.push("The email has no unsubscribe link.");
    }
    const bytes = new TextEncoder().encode(html).byteLength;
    if (bytes > GMAIL_CLIP_BYTES) {
        warnings.push(
            `The email is ${Math.round(bytes / 1000)} KB. Gmail clips messages over about 100 KB, which hides the unsubscribe link. Consider shortening the entry.`,
        );
    }

    return { html, text, errors, sendErrors, warnings, usesLibrary: /_emdash(\/|%2F)api\1media\1file\1/.test(body.html + pictureRow) };
}

const TEST_UNSUBSCRIBE = "Unsubscribe (this link works in the real broadcast)";

/** Providers only fill in the unsubscribe link of broadcasts, so a test says that instead of showing a dead link. */
export function testCopy(email: Pick<RenderResult, "html" | "text">, unsubscribeUrl: string): { html: string; text: string } {
    const { html, text } = email;
    const start = html.lastIndexOf(`<a href="${escapeHtml(unsubscribeUrl)}"`);
    const end = html.indexOf("</a>", start) + "</a>".length;
    return {
        html: start < 0 ? html : `${html.slice(0, start)}${TEST_UNSUBSCRIBE}${html.slice(end)}`,
        text: text.replace(`Unsubscribe: ${unsubscribeUrl}`, TEST_UNSUBSCRIBE),
    };
}
