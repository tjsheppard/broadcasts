import { card, embedCard } from "./cards.js";
import {
    codeText,
    escapeHtml,
    forEmail,
    imageText,
    imageUrl,
    isRecord,
    linkUrl,
    mediaUrl,
    positiveNumber,
    quoteText,
    records,
    str,
    webUrl,
    type RenderContext,
    type Rendered,
} from "./html.js";
import { renderInline } from "./inline.js";
import { renderLists } from "./lists.js";
import {
    CLOSE_CELL,
    openCell,
    bodyText,
    button,
    buttonRow,
    buttonsFit,
    CLEAR_FLOATS,
    codeBox,
    CONTENT_WIDTH,
    divider,
    heading,
    image,
    isHeading,
    LAYOUT_TABLE,
    linkCard,
    paragraph,
    quoteBox,
    spaced,
    wrap,
} from "./parts.js";
import { renderHtml } from "./raw-html.js";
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

/** The width the editor chose, or else the image's own; a chosen height sets the width through the proportions. */
function imageWidth(block: Block): number | null {
    // Seeded images keep their size with the file.
    const asset = isRecord(block.asset) ? block.asset : {};
    const width = positiveNumber(block.width) ?? positiveNumber(asset.width);
    const height = positiveNumber(block.height) ?? positiveNumber(asset.height);
    const displayHeight = positiveNumber(block.displayHeight);
    const fromHeight = displayHeight && width && height ? Math.round((displayHeight * width) / height) : null;
    return positiveNumber(block.displayWidth) ?? fromHeight ?? width;
}

/** What is said about an image. Seeded images keep their alt text with the file. */
const imageWords = (item: Block) => ({
    alt: str(item.alt) || (isRecord(item.asset) ? str(item.asset.alt) : ""),
    caption: str(item.caption),
});

/** Left/right images float so text wraps beside them on desktop; .em-float lets mobile stack them. */
const renderImage: BlockRenderer = (block, c) => {
    const src = imageUrl(block, c);
    if (!src) {
        c.errors.push(MISSING_IMAGE);
        return NOTHING;
    }
    const { alt, caption } = imageWords(block);
    const href = linkUrl(isRecord(block.link) ? block.link.href : block.link, c);
    const text = imageText(alt, caption, href);
    const requested = imageWidth(block);
    const { alignment } = block;
    const dark = isRecord(block.darkVariant) ? mediaUrl(block.darkVariant, c.siteUrl) : null;
    const darkSrc = dark && forEmail(dark, c);
    const draw = (width: number) => image({ src, darkSrc, alt, caption, width, href }, c.theme);

    if (alignment === "left" || alignment === "right") {
        const width = Math.min(requested ?? FLOAT_DEFAULT_WIDTH, FLOAT_MAX_WIDTH);
        const space = alignment === "left" ? `4px ${FLOAT_GAP}px 12px 0` : `4px 0 12px ${FLOAT_GAP}px`;
        return {
            html: wrap(
                draw(width),
                [
                    openCell(`style="padding:${space};"`, `align="${alignment}" width="${width + FLOAT_GAP}"`),
                    CLOSE_CELL,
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
            [openCell('align="center" style="padding:0 0 16px;"'), CLOSE_CELL],
            [`<div style="clear:both;${size}margin:0 auto 16px;">`, "</div>"],
        ),
        text,
    };
};

const renderGallery: BlockRenderer = (block, c) => {
    const images = records(block.images).filter((item) => isRecord(item.asset));
    if (images.length === 1) return renderImage(images[0], c);

    const width = (CONTENT_WIDTH - GALLERY_GAP) / 2;
    const cells: string[] = [];
    const text: string[] = [];
    for (const item of images) {
        const src = imageUrl(item, c);
        if (!src) {
            c.errors.push(MISSING_IMAGE);
            continue;
        }
        const { alt, caption } = imageWords(item);
        const padding = cells.length % 2 === 0 ? `0 ${GALLERY_GAP / 2}px 16px 0` : `0 0 16px ${GALLERY_GAP / 2}px`;
        cells.push(
            `<td width="50%" valign="top" style="padding:${padding};">${image({ src, alt, caption, width }, c.theme)}</td>`,
        );
        text.push(imageText(alt, caption));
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

/** Without an address the website shows nothing either. */
function noAddress(c: RenderContext): BlockResult {
    c.notes.add("An embed or file without a valid web address is left out of the email.");
    return NOTHING;
}

const renderIframe: BlockRenderer = (block, c) => {
    const href = webUrl(block.src, c.siteUrl);
    return href ? embedCard(str(block.title), href, c) : noAddress(c);
};

const renderEmbed: BlockRenderer = (block, c) => {
    const href = webUrl(block.url, c.siteUrl);
    return href ? embedCard(str(block.caption), href, c, str(block.provider)) : noAddress(c);
};

/** Blocks of EmDash's own Embeds plugin, which keep the address, or for some just the id, in `id`. */
const PLUGIN_EMBEDS: Record<string, { title: string; idUrl?: string }> = {
    youtube: { title: "", idUrl: "https://www.youtube.com/watch?v=" },
    vimeo: { title: "", idUrl: "https://vimeo.com/" },
    tweet: { title: "A post on X", idUrl: "https://x.com/i/status/" },
    bluesky: { title: "A post on Bluesky" },
    mastodon: { title: "A post on Mastodon" },
    linkPreview: { title: "" },
    gist: { title: "Code on GitHub" },
};

const renderPluginEmbed: BlockRenderer = (block, c) => {
    const { title, idUrl } = PLUGIN_EMBEDS[String(block._type)];
    const id = str(block.id) || str(block.url);
    const address = idUrl && /^[\w-]+$/.test(id) ? `${idUrl}${id}` : id;
    const href = /^https?:\/\//i.test(address) ? webUrl(address, c.siteUrl) : null;
    return href ? embedCard(str(block.title) || title, href, c) : noAddress(c);
};

// ---------------------------------------------------------------------------
// Blocks from WordPress imports
// ---------------------------------------------------------------------------

const renderButton: BlockRenderer = (block, c) => {
    const label = str(block.text);
    if (!label) return NOTHING;
    const href = linkUrl(block.url, c);
    if (!href) return { html: paragraph(`<strong>${escapeHtml(label)}</strong>`, c.theme), text: label };
    return { html: button(label, href, c.theme, block.style === "outline"), text: `${label}: ${href}` };
};

const renderButtons: BlockRenderer = (block, c) => {
    const items = records(block.buttons).filter((item) => str(item.text));
    const shown = items.flatMap((item) => renderButton(item, c) ?? []);
    const row = items.flatMap((item) => {
        const href = linkUrl(item.url, c);
        return href ? [{ label: str(item.text), href, outline: item.style === "outline" }] : [];
    });
    const beside = block.layout !== "vertical" && row.length > 1 && row.length === items.length && buttonsFit(row);
    return {
        html: beside ? buttonRow(row, c.theme) : shown.map((b) => b.html).join("\n"),
        text: shown.map((b) => b.text).join("\n"),
    };
};

const renderPullquote: BlockRenderer = (block, c) => {
    const { theme: t } = c;
    const quote = str(block.text);
    const citation = str(block.citation);
    if (!quote) return NOTHING;
    const source = citation
        ? `<p class="em-muted" style="margin:8px 0 0;${t.font}font-size:14px;line-height:1.5;text-align:center;color:${t.muted};">&mdash; ${escapeHtml(citation)}</p>`
        : "";
    return {
        html: spaced(
            `${openCell(`class="em-rule" align="center" style="border-top:2px solid ${t.quoteBorder};border-bottom:2px solid ${t.quoteBorder};padding:18px 16px;"`)}<p class="em-head" style="margin:0;${t.font}font-size:20px;line-height:1.45;font-style:italic;text-align:center;color:${t.head};">${escapeHtml(quote).replace(/\n/g, "<br>")}</p>${source}${CLOSE_CELL}`,
            "8px 0 24px",
        ),
        text: `${quoteText(quote)}${citation ? `\n> — ${citation}` : ""}`,
    };
};

const renderFile: BlockRenderer = (block, c) => {
    const href = webUrl(block.url, c.siteUrl);
    if (!href) return noAddress(c);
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
    if (str(block.backgroundImage) && !src) c.notes.add("The background image of a cover has no public address, so it is left out of the email.");
    if (str(block.backgroundVideo)) c.notes.add("The background video of a cover cannot play in an email, so it is left out.");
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
    return { html: codeBox(code, filename, c.theme), text: codeText(`${filename ? `${filename}:\n` : ""}${code}`) };
};

const renderBreak: BlockRenderer = (block, c) => {
    if (block.style === "space") return { html: '<div style="clear:both;height:32px;line-height:32px;mso-line-height-rule:exactly;">&nbsp;</div>', text: "", decoration: true };
    if (block.style === "dots") {
        return {
            html: `<p class="em-muted" style="clear:both;margin:24px 0;${c.theme.font}font-size:16px;line-height:1.6;text-align:center;color:${c.theme.muted};">&bull; &bull; &bull;</p>`,
            text: "* * *",
            decoration: true,
        };
    }
    return { html: divider(c.theme), text: "---", decoration: true };
};

/** An isolated block runs its own styles and scripts in a frame, which no email app allows. */
const renderHtmlBlock: BlockRenderer = (block, c) => {
    if (block.isolated === true) {
        if ([block.html, block.css, block.js].every((part) => !str(part))) return NOTHING;
        if (!c.entryUrl) return null;
        c.notes.add("An isolated HTML block only works on the website, so the email links to it there.");
        const label = "View this part on the website";
        return { html: linkCard("", label, c.entryUrl, c.theme), text: `${label}: ${c.entryUrl}` };
    }
    if (!str(block.html)) return NOTHING;
    const result = renderHtml(str(block.html), c);
    c.notes.add(
        result.html
            ? "HTML blocks use the email's own styles, so they can look different from the website."
            : "An HTML block has nothing that email can show, so it is left out.",
    );
    return result;
};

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
    // The sign-up form of examples/sign-up.
    "broadcasts-sign-up": (_, c) => {
        c.notes.add("The sign-up form only shows on the website. It is left out of the email, as its readers have signed up already.");
        return NOTHING;
    },
    ...Object.fromEntries(Object.keys(PLUGIN_EMBEDS).map((type) => [type, renderPluginEmbed])),
};

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

function alignStyle(block: Block): string {
    const { textAlign } = block;
    return textAlign === "center" || textAlign === "right" || textAlign === "justify" ? `text-align:${textAlign};` : "";
}

function renderText(block: Block, c: RenderContext): Rendered {
    const inline = renderInline(block.children, block.markDefs, c);
    if (inline.text.trim() === "") return NOTHING;
    const html = isHeading(block.style)
        ? heading(block.style, inline.html, c.theme, alignStyle(block))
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
        html: quoteBox(inner.join(""), t),
        text: quoteText(paragraphs.map((p) => p.text).join("\n\n")),
    };
}

const isListItem = (block: Block | undefined) => block?._type === "block" && Boolean(block.listItem);
const isQuote = (block: Block | undefined) => block?._type === "block" && !block.listItem && block.style === "blockquote";

/** Blocks that, like text, sit beside a floated image. All others start below it, and so do quotes, as the image would cover their line. */
const WRAPS = new Set(["block", "button", "buttons"]);

// ---------------------------------------------------------------------------

interface RenderedBlocks extends Rendered {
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
            if (floating && !result.floats && (isQuote(block) || !WRAPS.has(String(block._type)))) {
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
