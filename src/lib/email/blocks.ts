import type { Theme } from "../palette.js";
import {
    escapeHtml,
    isRecord,
    mediaUrl,
    positiveNumber,
    records,
    safeUrl,
    str,
    webUrl,
    type RenderContext,
    type Rendered,
} from "./html.js";
import { renderInline } from "./inline.js";
import { renderLists } from "./lists.js";
import {
    bodyText,
    button,
    CLEAR_FLOATS,
    codeBox,
    CONTENT_WIDTH,
    divider,
    F,
    image,
    LAYOUT_TABLE,
    linkCard,
    paragraph,
    spaced,
    wrap,
} from "./parts.js";
import { renderTable } from "./table.js";

type Block = Record<string, unknown>;

interface BlockResult extends Rendered {
    /** Spacing and rules do not count as something to send. */
    decoration?: boolean;
    /** A block inside this one is unsupported, so the email stops here. */
    truncated?: boolean;
    /** What follows wraps beside this block. */
    floats?: boolean;
}

/** Returns null when the block cannot be shown in email. Empty HTML means there was nothing to show. */
type BlockRenderer = (block: Block, c: RenderContext) => BlockResult | null;

const NOTHING: BlockResult = { html: "", text: "" };
const MISSING_IMAGE = "An image in the body has no public URL.";
const MAX_DEPTH = 4;

const FLOAT_DEFAULT_WIDTH = 240;
const FLOAT_MAX_WIDTH = 268;
const FLOAT_GAP = 20;
const GALLERY_GAP = 16;

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/** The address of an image, noting formats classic Outlook cannot be relied on to show. */
function imageUrl(value: unknown, c: RenderContext): string | null {
    const src = typeof value === "string" ? webUrl(value, c.siteUrl) : mediaUrl(value, c.siteUrl);
    if (src && /\.(webp|avif|svg)$/i.test(new URL(src).pathname)) {
        c.notes.add("Classic Outlook for Windows may leave WebP, AVIF and SVG images blank. JPG and PNG work everywhere.");
    }
    return src;
}

function imageText(alt: string, href?: string | null): string {
    return `${alt ? `[Image: ${alt}]` : "[Image]"}${href ? ` (${href})` : ""}`;
}

/** The width the editor chose, or else the image's own; a chosen height sets the width through the proportions. */
function imageWidth(block: Block): number | null {
    const width = positiveNumber(block.width);
    const height = positiveNumber(block.height);
    const displayHeight = positiveNumber(block.displayHeight);
    const fromHeight = displayHeight && width && height ? Math.round((displayHeight * width) / height) : null;
    return positiveNumber(block.displayWidth) ?? fromHeight ?? width;
}

/** Left/right images float so text wraps beside them on desktop; .em-float lets mobile stack them. */
const renderImage: BlockRenderer = (block, c) => {
    const src = imageUrl(block, c);
    if (!src) {
        c.errors.push(MISSING_IMAGE);
        return NOTHING;
    }
    const alt = str(block.alt) || (isRecord(block.asset) ? str(block.asset.alt) : "");
    const href = safeUrl(isRecord(block.link) ? block.link.href : block.link, c.siteUrl);
    const text = imageText(alt, href);
    const requested = imageWidth(block);
    const { alignment } = block;
    const draw = (width: number) => image({ src, alt, caption: str(block.caption), width, href }, c.theme);

    if (alignment === "left" || alignment === "right") {
        const width = Math.min(requested ?? FLOAT_DEFAULT_WIDTH, FLOAT_MAX_WIDTH);
        const space = alignment === "left" ? `4px ${FLOAT_GAP}px 12px 0` : `4px 0 12px ${FLOAT_GAP}px`;
        return {
            html: wrap(
                draw(width),
                [
                    `<table ${LAYOUT_TABLE} align="${alignment}" width="${width + FLOAT_GAP}"><tr><td style="padding:${space};">`,
                    "</td></tr></table>",
                ],
                [`<div class="em-float" style="float:${alignment};width:${width}px;max-width:50%;margin:${space};">`, "</div>"],
            ),
            text,
            floats: true,
        };
    }
    const fill = alignment === "wide" || alignment === "full" || !requested || requested >= CONTENT_WIDTH;
    // A fixed width would hold the whole email open wider than a phone's screen.
    const size = fill ? "" : `max-width:${requested}px;`;
    const picture = draw(fill ? CONTENT_WIDTH : requested);
    if (alignment !== "center") return { html: `<div style="clear:both;${size}margin:0 0 16px;">${picture}</div>`, text };
    return {
        html: wrap(
            picture,
            [`<table ${LAYOUT_TABLE} width="100%"><tr><td align="center" style="padding:0 0 16px;">`, "</td></tr></table>"],
            [`<div style="clear:both;${size}margin:0 auto 16px;">`, "</div>"],
        ),
        text,
    };
};

const renderGallery: BlockRenderer = (block, c) => {
    const images = records(block.images).filter((item) => isRecord(item.asset));
    if (images.length === 1) return renderImage({ ...images[0], alignment: "wide" }, c);

    const width = (CONTENT_WIDTH - GALLERY_GAP) / 2;
    const cells: string[] = [];
    const text: string[] = [];
    for (const item of images) {
        const src = imageUrl(item, c);
        if (!src) {
            c.errors.push(MISSING_IMAGE);
            continue;
        }
        const alt = str(item.alt) || (isRecord(item.asset) ? str(item.asset.alt) : "");
        const padding = cells.length % 2 === 0 ? `0 ${GALLERY_GAP / 2}px 16px 0` : `0 0 16px ${GALLERY_GAP / 2}px`;
        cells.push(
            `<td width="50%" valign="top" style="padding:${padding};">${image({ src, alt, caption: str(item.caption), width }, c.theme)}</td>`,
        );
        text.push(imageText(alt));
    }
    if (cells.length === 0) return NOTHING;
    if (cells.length % 2 === 1) cells.push('<td width="50%">&nbsp;</td>');

    let rows = "";
    for (let i = 0; i < cells.length; i += 2) rows += `<tr>${cells[i]}${cells[i + 1]}</tr>`;
    return { html: `<table ${LAYOUT_TABLE} width="100%" style="clear:both;">${rows}</table>`, text: text.join("\n") };
};

// ---------------------------------------------------------------------------
// Things email cannot show: a card with a link
// ---------------------------------------------------------------------------

function card(title: string, label: string, href: string, c: RenderContext): BlockResult {
    c.notes.add("Videos and embedded content appear as links in the email.");
    return { html: linkCard(title, label, href, c.theme), text: `${title ? `${title}\n` : ""}${label}: ${href}` };
}

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

const VIDEO_FIELDS = new Set(["_type", "_key", "asset", "caption", "width", "height"]);

const renderVideo: BlockRenderer = (block, c) => {
    // A video block with other fields belongs to another plugin.
    if (Object.keys(block).some((key) => !VIDEO_FIELDS.has(key))) return null;
    if (block.asset === undefined) return NOTHING;
    const asset = isRecord(block.asset) ? block.asset : {};
    const provider = str(asset.provider);
    const file = !provider || provider === "local" ? webUrl(asset.url, c.siteUrl) : null;
    const href = c.entryUrl ?? file;
    return href ? card(str(block.caption), "Watch the video", href, c) : null;
};

const renderIframe: BlockRenderer = (block, c) => {
    const href = webUrl(block.src, c.siteUrl);
    return href ? card(str(block.title), `View on ${hostOf(href)}`, href, c) : null;
};

const renderEmbed: BlockRenderer = (block, c) => {
    const href = webUrl(block.url, c.siteUrl);
    if (!href) return null;
    const provider = str(block.provider);
    const label =
        provider === "audio"
            ? "Listen to the audio"
            : provider === "video" || /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/.test(hostOf(href))
              ? "Watch the video"
              : `View on ${hostOf(href)}`;
    return card(str(block.caption), label, href, c);
};

// ---------------------------------------------------------------------------
// Blocks from WordPress imports
// ---------------------------------------------------------------------------

const renderButton: BlockRenderer = (block, c) => {
    const label = str(block.text);
    if (!label) return NOTHING;
    const href = safeUrl(block.url, c.siteUrl);
    if (!href) return { html: paragraph(`<strong>${escapeHtml(label)}</strong>`, c.theme), text: label };
    return { html: button(label, href, c.theme, block.style === "outline"), text: `${label}: ${href}` };
};

const renderButtons: BlockRenderer = (block, c) => {
    const buttons = records(block.buttons).flatMap((item) => renderButton(item, c) ?? []);
    const shown = buttons.filter((item) => item.html);
    return { html: shown.map((b) => b.html).join("\n"), text: shown.map((b) => b.text).join("\n") };
};

const renderPullquote: BlockRenderer = (block, c) => {
    const { theme: t } = c;
    const quote = str(block.text);
    const citation = str(block.citation);
    if (!quote) return NOTHING;
    const source = citation
        ? `<p class="em-muted" style="margin:8px 0 0;${F}font-size:14px;line-height:1.5;text-align:center;color:${t.muted};">&mdash; ${escapeHtml(citation)}</p>`
        : "";
    return {
        html: spaced(
            `<table ${LAYOUT_TABLE} width="100%"><tr><td class="em-rule" align="center" style="border-top:2px solid ${t.quoteBorder};border-bottom:2px solid ${t.quoteBorder};padding:18px 16px;"><p class="em-head" style="margin:0;${F}font-size:20px;line-height:1.45;font-style:italic;text-align:center;color:${t.head};">${escapeHtml(quote).replace(/\n/g, "<br>")}</p>${source}</td></tr></table>`,
            "8px 0 24px",
        ),
        text: `${quoteText(quote)}${citation ? `\n> — ${citation}` : ""}`,
    };
};

const renderFile: BlockRenderer = (block, c) => {
    const href = webUrl(block.url, c.siteUrl);
    if (!href) return null;
    const label = `Download ${str(block.filename) || fileName(href)}`;
    return { html: linkCard("", label, href, c.theme), text: `${label}: ${href}` };
};

function fileName(url: string): string {
    const last = new URL(url).pathname.split("/").pop() || "the file";
    try {
        return decodeURIComponent(last);
    } catch {
        return last;
    }
}

/** Context for content held inside a block. Its numbered lists count on their own, as on the site. */
const inside = (c: RenderContext): RenderContext => ({ ...c, depth: c.depth + 1, listCounts: new Map() });

const renderColumns: BlockRenderer = (block, c) => {
    if (c.depth >= MAX_DEPTH) return null;
    const html: string[] = [];
    const text: string[] = [];
    let truncated = false;
    for (const column of records(block.columns)) {
        const content = renderBlocks(column.content, inside(c));
        if (content.html) html.push(content.html);
        if (content.text) text.push(content.text);
        if (content.truncated) {
            truncated = true;
            break;
        }
    }
    if (html.length > 1) c.notes.add("Columns are stacked on top of each other in the email.");
    return { html: html.join("\n"), text: text.join("\n\n"), truncated };
};

const renderCover: BlockRenderer = (block, c) => {
    if (c.depth >= MAX_DEPTH) return null;
    const src = str(block.backgroundImage) ? imageUrl(block.backgroundImage, c) : null;
    const content = renderBlocks(block.content, inside(c));
    if (src && content.html) c.notes.add("Text placed over a cover image appears below the image in the email.");
    const align = block.alignment === "left" || block.alignment === "right" ? block.alignment : "center";
    const picture = src
        ? `<div style="clear:both;margin:0 0 16px;">${image({ src, alt: "", caption: "", width: CONTENT_WIDTH }, c.theme)}</div>`
        : "";
    const words = content.html ? `<div align="${align}" style="text-align:${align};">${content.html}</div>` : "";
    return { html: `${picture}${words}`, text: content.text, truncated: content.truncated };
};

// ---------------------------------------------------------------------------
// The rest of the editor's blocks
// ---------------------------------------------------------------------------

const renderCode: BlockRenderer = (block, c) => {
    if (typeof block.code !== "string" || !block.code.trim()) return NOTHING;
    const code = block.code.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").trimEnd();
    const filename = str(block.filename);
    return { html: codeBox(code, filename, c.theme), text: `${filename ? `${filename}:\n` : ""}${code}` };
};

const renderBreak: BlockRenderer = (block, c) => {
    if (block.style === "space") return { html: '<div style="clear:both;height:32px;line-height:32px;mso-line-height-rule:exactly;">&nbsp;</div>', text: "", decoration: true };
    if (block.style === "dots") {
        return {
            html: `<p class="em-muted" style="clear:both;margin:24px 0;${F}font-size:16px;line-height:1.6;text-align:center;color:${c.theme.muted};">&bull; &bull; &bull;</p>`,
            text: "* * *",
            decoration: true,
        };
    }
    return { html: divider(c.theme), text: "---", decoration: true };
};

/** Raw HTML can hold anything, so an email with some stops there and links to the page. */
const renderHtmlBlock: BlockRenderer = (block) =>
    [block.html, block.css, block.js].every((part) => !str(part)) ? NOTHING : null;

const RENDERERS: Record<string, BlockRenderer> = {
    image: renderImage,
    gallery: renderGallery,
    code: renderCode,
    table: renderTable,
    break: renderBreak,
    video: renderVideo,
    iframe: renderIframe,
    embed: renderEmbed,
    htmlBlock: renderHtmlBlock,
    button: renderButton,
    buttons: renderButtons,
    pullquote: renderPullquote,
    file: renderFile,
    columns: renderColumns,
    cover: renderCover,
};

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

function headingStyles(t: Theme): Record<string, { tag: string; style: string }> {
    const h2 = { tag: "h2", style: `margin:24px 0 12px;${F}font-size:22px;line-height:1.3;color:${t.head};` };
    const h3 = { tag: "h3", style: `margin:20px 0 10px;${F}font-size:18px;line-height:1.35;color:${t.head};` };
    const h4 = { tag: "h4", style: `margin:16px 0 8px;${F}font-size:16px;line-height:1.4;color:${t.head};` };
    return { h1: h2, h2, h3, h4, h5: h4, h6: h4 };
}

function alignStyle(block: Block): string {
    const { textAlign } = block;
    return textAlign === "center" || textAlign === "right" || textAlign === "justify" ? `text-align:${textAlign};` : "";
}

const quoteText = (text: string) =>
    text
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");

function renderText(block: Block, c: RenderContext): Rendered {
    const inline = renderInline(block.children, block.markDefs, c);
    if (inline.text.trim() === "") return NOTHING;
    const headings = headingStyles(c.theme);
    const heading = typeof block.style === "string" && Object.hasOwn(headings, block.style) ? headings[block.style] : null;
    const html = heading
        ? `<${heading.tag} class="em-head" style="${heading.style}${alignStyle(block)}">${inline.html}</${heading.tag}>`
        : paragraph(inline.html, c.theme, alignStyle(block));
    return { html, text: inline.text };
}

/** A quote with several paragraphs is stored as one block per paragraph. */
function renderQuote(blocks: Block[], c: RenderContext): Rendered {
    const { theme: t } = c;
    const paragraphs = blocks
        .map((block) => ({ ...renderInline(block.children, block.markDefs, c), align: alignStyle(block) }))
        .filter((inline) => inline.text.trim() !== "");
    if (paragraphs.length === 0) return NOTHING;
    const style = `${bodyText(t)}color:${t.quote};`;
    const inner = paragraphs.map(
        ({ html, align }, index) =>
            `<p class="em-text" style="margin:${index === paragraphs.length - 1 ? "0" : "0 0 12px"};${style}${align}">${html}</p>`,
    );
    return {
        html: wrap(
            inner.join(""),
            [
                `<table ${LAYOUT_TABLE}><tr><td style="border-left:3px solid ${t.quoteBorder};padding:4px 0 4px 16px;">`,
                '</td></tr><tr><td height="16" style="font-size:1px;line-height:16px;mso-line-height-rule:exactly;">&nbsp;</td></tr></table>',
            ],
            [
                `<blockquote class="em-text em-rule" style="margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid ${t.quoteBorder};">`,
                "</blockquote>",
            ],
        ),
        text: quoteText(paragraphs.map((p) => p.text).join("\n\n")),
    };
}

const isListItem = (block: Block | undefined) => block?._type === "block" && Boolean(block.listItem);
const isQuote = (block: Block | undefined) => block?._type === "block" && !block.listItem && block.style === "blockquote";

/** Blocks that, like text, sit beside a floated image. All others start below it. */
const WRAPS = new Set(["block", "button", "buttons"]);

// ---------------------------------------------------------------------------

export interface RenderedBlocks extends Rendered {
    /** The content was cut at the first unsupported block. */
    truncated: boolean;
    hasContent: boolean;
}

/** Renders Portable Text blocks in order. Problems and notes are collected on the context. */
export function renderBlocks(value: unknown, c: RenderContext): RenderedBlocks {
    const blocks = records(value);
    const html: string[] = [];
    const text: string[] = [];
    let truncated = false;
    let hasContent = false;
    let floating = false;

    const runFrom = (start: number, matches: (block: Block | undefined) => boolean) => {
        let end = start;
        while (matches(blocks[end])) end++;
        return blocks.slice(start, end);
    };

    for (let i = 0; i < blocks.length && !truncated; i++) {
        const block = blocks[i];
        let result: BlockResult | null;
        if (isListItem(block)) {
            const run = runFrom(i, isListItem);
            result = renderLists(run, c);
            i += run.length - 1;
        } else if (isQuote(block)) {
            const run = runFrom(i, isQuote);
            result = renderQuote(run, c);
            i += run.length - 1;
        } else if (block._type === "block") {
            result = renderText(block, c);
        } else {
            const type = String(block._type ?? "unknown");
            result = Object.hasOwn(RENDERERS, type) ? RENDERERS[type](block, c) : null;
            if (!result) {
                c.skipped.push(type);
                truncated = c.entryUrl !== null;
                continue;
            }
        }
        if (result.html) {
            if (floating && !result.floats && !WRAPS.has(String(block._type))) {
                html.push(CLEAR_FLOATS);
                floating = false;
            }
            html.push(result.html);
            floating ||= result.floats === true;
        }
        if (result.text) text.push(result.text);
        if (result.html && !result.decoration) hasContent = true;
        if (result.truncated) truncated = true;
    }

    if (floating) html.push(CLEAR_FLOATS);

    return {
        html: html.join("\n"),
        text: text.join("\n\n"),
        truncated,
        hasContent,
    };
}
