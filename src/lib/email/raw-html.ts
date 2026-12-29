import { embedCard } from "./cards.js";
import {
    codeHtml,
    codeText,
    escapeHtml,
    imageText,
    imageUrl,
    linkText,
    linkUrl,
    positiveNumber,
    quoteText,
    webUrl,
    type RenderContext,
    type Rendered,
} from "./html.js";
import { MARK_TAGS } from "./inline.js";
import { listHtml, listItemHtml } from "./lists.js";
import {
    bodyText,
    codeBox,
    contentTable,
    CONTENT_WIDTH,
    divider,
    exceptOutlook,
    heading,
    outlookOnly,
    paragraph,
    quoteBox,
    tableCell,
    textLink,
} from "./parts.js";

/**
 * Shows the markup of an HTML block in an email. Every tag is written afresh from the few that email can show, with
 * the email's own styles, so whatever is typed there can neither break the layout nor bring in anything unsafe.
 * EmDash's site keeps the same tags and also drops their inline styles.
 */

interface Frame {
    tag: string;
    attributes: string;
    html: string;
    text: string;
    /** Text sits directly at the end, so the block needs space after it. */
    loose: boolean;
    /** Items of a list, cells of a row, or rows of a table so far. */
    items: number;
    /** The first row of a table whose left column is not taken by a cell that reaches down from above. */
    leftFree: number;
    /** What stood in a table outside its cells. It is shown above the table, as browsers do. */
    outside: Rendered;
}

const CONTAINERS = ["address", "article", "aside", "div", "dd", "dl", "dt", "figcaption", "figure", "footer", "header", "hgroup", "main", "nav", "section"];
const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"];
const LISTS = ["ul", "ol", "menu"];
const TABLE_SECTIONS = ["thead", "tbody", "tfoot"];
const CELLS = ["td", "th"];
const TABLE_PARTS = new Set([...TABLE_SECTIONS, ...CELLS, "tr", "caption"]);

const INLINE: Record<string, [open: string, close: string]> = {
    ...MARK_TAGS,
    b: MARK_TAGS.strong,
    i: MARK_TAGS.em,
    cite: MARK_TAGS.em,
    dfn: MARK_TAGS.em,
    var: MARK_TAGS.em,
    u: MARK_TAGS.underline,
    s: MARK_TAGS.strikethrough,
    sub: MARK_TAGS.subscript,
    sup: MARK_TAGS.superscript,
    kbd: MARK_TAGS.code,
    samp: MARK_TAGS.code,
    small: ['<span style="font-size:85%;">', "</span>"],
    // The background stays yellow in dark mode, so render.ts keeps links in it dark.
    mark: ['<span class="em-mark" style="background:#fef08a;color:#18181b;">', "</span>"],
    q: ["&ldquo;", "&rdquo;"],
};

/** Tags that end an open paragraph. */
const BLOCKS = new Set([...CONTAINERS, ...HEADINGS, ...LISTS, "p", "blockquote", "pre", "li", "table", "hr", "iframe"]);
const KNOWN = new Set([...BLOCKS, ...TABLE_PARTS, ...Object.keys(INLINE), "a", "br", "img"]);
/** What these hold is not text to read. */
const HIDDEN_CONTENT = new Set(["script", "style", "textarea", "option", "title", "noscript", "template", "iframe"]);
/** Past this, further tags are ignored and their text is kept. */
const MAX_OPEN_TAGS = 100;

// ---------------------------------------------------------------------------
// Characters and attributes
// ---------------------------------------------------------------------------

/** The names of the characters from U+00A0 to U+00FF, in order. */
const LATIN_1 =
    "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr " +
    "deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
    "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
    "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
    "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml " +
    "eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";

const ENTITIES: Record<string, string> = {
    ...Object.fromEntries(LATIN_1.split(" ").map((name, index) => [name, String.fromCharCode(0xa0 + index)])),
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", trade: "™", euro: "€", ndash: "–", mdash: "—", hellip: "…",
    lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", rarr: "→", larr: "←",
};

function decode(value: string): string {
    return value.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]*));/gi, (match, decimal, hex, name) => {
        if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : match;
        const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

/** Escapes text that may already hold entities such as &nbsp;. */
const escapeText = (value: string) =>
    value
        .replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

function attribute(attributes: string, name: string): string {
    for (const [, key, double, single, bare] of attributes.matchAll(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
        if (key.toLowerCase() === name) return decode(double ?? single ?? bare ?? "").trim();
    }
    return "";
}

const numberAttribute = (attributes: string, name: string) => positiveNumber(Number.parseInt(attribute(attributes, name), 10));

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

type Token = { text: string } | { open: string; attributes: string } | { close: string };

function* tokens(source: string): Generator<Token> {
    const tag = /<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/iy;
    const plainTag = /<(\/?)([a-z][^\s/>]*)([^>]*)>/iy;
    let quoted = true;
    let at = 0;
    while (at < source.length) {
        const next = source.indexOf("<", at);
        if (next < 0) return yield { text: source.slice(at) };
        if (next > at) yield { text: source.slice(at, next) };

        if (/^<[!?]/.test(source.slice(next, next + 2))) {
            const comment = source.startsWith("<!--", next);
            const end = source.indexOf(comment ? "-->" : ">", next + 2);
            if (end < 0) return;
            at = end + (comment ? 3 : 1);
            continue;
        }
        if (!/^<\/?[a-z]/i.test(source.slice(next, next + 3))) {
            yield { text: "<" };
            at = next + 1;
            continue;
        }
        tag.lastIndex = plainTag.lastIndex = next;
        let match = quoted ? tag.exec(source) : null;
        if (!match) {
            // A quote that never closes. Looking for its end again at every later tag would take too long.
            quoted = false;
            match = plainTag.exec(source);
        }
        if (!match) return;
        at = next + match[0].length;
        const name = match[2].toLowerCase();
        if (match[1]) {
            yield { close: name };
            continue;
        }
        yield { open: name, attributes: match[3] };
        if (HIDDEN_CONTENT.has(name)) {
            const end = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, "gi");
            end.lastIndex = at;
            if (!end.exec(source)) return;
            at = end.lastIndex;
        }
    }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function picture(attributes: string, c: RenderContext): Rendered {
    const alt = attribute(attributes, "alt");
    const src = imageUrl(attribute(attributes, "src"), c);
    if (!src) {
        c.notes.add("An image in an HTML block has no public address, so the email shows its description instead.");
        return { html: escapeHtml(alt), text: alt };
    }
    const draw = (width: number | null) =>
        `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${width ? ` width="${width}"` : ""} style="max-width:100%;height:auto;border:0;">`;
    const width = numberAttribute(attributes, "width");
    // Classic Outlook ignores maximum widths, so an image that does not say its size could stretch the email.
    const html = width ? draw(Math.min(width, CONTENT_WIDTH)) : `${exceptOutlook(draw(null))}${outlookOnly(draw(CONTENT_WIDTH))}`;
    return { html, text: imageText(alt) };
}

const FULL_WIDTH_IMAGE = new RegExp(`(<img [^>]* width=)"${CONTENT_WIDTH}"`, "g");
/** Left and right of the content of a table cell together (see tableCell). */
const CELL_PADDING = 24;

/** Drops the space after a paragraph that ends a quote, cell or list item. */
function withoutLastMargin(html: string): string {
    const at = html.endsWith("</p>") ? html.lastIndexOf("<p ") : -1;
    return at < 0 ? html : html.slice(0, at) + html.slice(at).replace("margin:0 0 16px;", "margin:0;");
}

export function renderHtml(source: string, c: RenderContext): Rendered {
    const { theme: t } = c;
    const frame = (tag: string, attributes = ""): Frame => ({ tag, attributes, html: "", text: "", loose: false, items: 0, leftFree: 0, outside: { html: "", text: "" } });
    const root = frame("");
    const stack = [root];
    const top = () => stack[stack.length - 1];
    const isOpen = (tag: string) => stack.some((entry) => entry.tag === tag);

    const nearestTable = () => [...stack].reverse().find((entry) => entry.tag === "table");

    const add = (html: string, text: string, block = false) => {
        const target = top();
        if (target.tag === "table" || target.tag === "tr" || TABLE_SECTIONS.includes(target.tag)) {
            if (!html.trim()) return;
            const { outside } = nearestTable() ?? target;
            outside.html += html;
            outside.text += text;
            return;
        }
        target.html += html;
        const startsLine = target.text === "" || target.text.endsWith("\n");
        target.text += startsLine && !isOpen("pre") && INLINE[target.tag] === undefined ? text.replace(/^ +/, "") : text;
        if (html.trim()) target.loose = !block;
    };
    const addBlock = ({ html, text }: Rendered) => add(html, `\n\n${text}\n\n`, true);

    const close = () => {
        const { tag, attributes, html, text, items, outside } = stack.pop() ?? root;
        const inner = text.trim();
        if (CELLS.includes(tag)) {
            const [colspan, rowspan] = ["colspan", "rowspan"].map((name) => Math.min(Math.max(numberAttribute(attributes, name) ?? 1, 1), 100));
            const spans = `${colspan > 1 ? ` colspan="${colspan}"` : ""}${rowspan > 1 ? ` rowspan="${rowspan}"` : ""}`;
            const row = top();
            const table = nearestTable() ?? root;
            const atLeft = row.items === 0 && table.items >= table.leftFree;
            if (atLeft) table.leftFree = table.items + rowspan;
            row.html += tableCell(withoutLastMargin(html), t, { header: tag === "th", attributes: spans, atTop: table.items === 0, atLeft });
            row.text += `${row.items++ ? " | " : ""}${inner.replace(/\s*\n\s*/g, " ")}`;
        } else if (tag === "tr") {
            if (html) {
                // Only now is it known how many cells share the width. An image that says it is narrower keeps its size.
                const share = Math.max(Math.floor(CONTENT_WIDTH / items) - CELL_PADDING, CELL_PADDING);
                top().html += `<tr>${html.replace(FULL_WIDTH_IMAGE, `$1"${share}"`)}</tr>`;
                (nearestTable() ?? root).items++;
            }
            if (inner) top().text += `${text}\n`;
        } else if (TABLE_SECTIONS.includes(tag)) {
            top().html += html;
            top().text += text;
        } else if (tag === "table") {
            if (outside.html) addBlock({ html: `<div style="margin:0 0 8px;">${outside.html}</div>`, text: outside.text.trim() });
            if (html) addBlock({ html: contentTable(html, t), text: inner });
        } else if (tag === "caption") {
            add(html, `\n${inner}\n`);
        } else if (tag === "pre") {
            const code = text.replace(/^\n/, "").trimEnd();
            if (code.trim()) addBlock({ html: codeBox(code, "", t), text: codeText(code) });
        } else if (tag === "a") {
            const href = linkUrl(attribute(attributes, "href"), c);
            if (href && html.trim()) {
                // A linked picture needs no line under it.
                const onlyImages = !html.replace(/<[^>]*>/g, "").trim();
                add(
                    onlyImages ? `<a href="${escapeHtml(href)}" style="text-decoration:none;">${html}</a>` : textLink(html, href, t),
                    linkText(text, href),
                );
            } else {
                add(html, text);
            }
        } else if (Object.hasOwn(INLINE, tag)) {
            const [before, after] = INLINE[tag];
            const code = before === "<code>";
            // A <pre> around it makes its box from the text, and protects that itself.
            const words = code && !isOpen("pre") ? codeText(text) : text;
            if (html) add(`${before}${code ? codeHtml(html) : html}${after}`, tag === "q" ? `“${words}”` : words);
        } else if (!html.trim()) {
            // An empty element would only leave a gap.
        } else if (HEADINGS.includes(tag)) {
            addBlock({ html: heading(tag, html, t), text: inner });
        } else if (tag === "p") {
            addBlock({ html: paragraph(html, t), text: inner });
        } else if (tag === "blockquote") {
            addBlock({ html: quoteBox(`<div class="em-text" style="${bodyText(t)}color:${t.quote};">${withoutLastMargin(html)}</div>`, t), text: quoteText(inner) });
        } else if (tag === "li") {
            const list = top();
            list.items++;
            list.html += listItemHtml(withoutLastMargin(html));
            list.text += `${list.tag === "ol" ? `${list.items}.` : "-"} ${inner.replace(/\n+/g, "\n  ")}\n`;
        } else if (LISTS.includes(tag)) {
            const nested = isOpen("li");
            const list = { html: listHtml(tag === "ol", 1, html, nested, t), text: inner };
            if (nested) add(list.html, `\n${list.text}\n`, true);
            else addBlock(list);
        } else if (tag === "figcaption") {
            addBlock({ html: `<p class="em-muted" style="margin:6px 0 16px;${t.font}font-size:13px;color:${t.muted};">${html}</p>`, text: inner });
        } else {
            const content = tag === "dt" ? `<strong>${html}</strong>` : html;
            addBlock({ html: `<div${tag === "dd" ? ' style="margin:0 0 8px 24px;"' : ""}>${content}</div>`, text: inner });
        }
    };

    /** Closes the nearest of these tags, and all it holds, unless one of the barriers comes first. */
    const closeNearest = (tags: string[], barriers: string[]) => {
        for (let depth = stack.length - 1; depth > 0; depth--) {
            const { tag } = stack[depth];
            if (tags.includes(tag)) {
                while (stack.length > depth) close();
                return;
            }
            if (barriers.includes(tag)) return;
        }
    };

    for (const token of tokens(source)) {
        if ("text" in token) {
            const text = isOpen("pre") ? token.text.replace(/\r\n?/g, "\n") : token.text.replace(/\s+/g, " ");
            add(escapeText(text), decode(text));
            continue;
        }
        if ("close" in token) {
            const { close: tag } = token;
            if (tag === "br") add("<br>", "\n");
            else if (KNOWN.has(tag)) closeNearest([tag], TABLE_PARTS.has(tag) || tag === "table" ? ["table"].filter((name) => name !== tag) : CELLS);
            continue;
        }
        const { open: tag, attributes } = token;
        if (!KNOWN.has(tag)) continue;
        if (BLOCKS.has(tag)) closeNearest(["p"], [...CELLS, "table"]);

        if (tag === "br") {
            add("<br>", "\n");
        } else if (tag === "img") {
            const { html, text } = picture(attributes, c);
            add(html, text);
        } else if (tag === "hr") {
            addBlock({ html: divider(t), text: "---" });
        } else if (tag === "iframe") {
            const href = webUrl(attribute(attributes, "src"), c.siteUrl);
            if (href) addBlock(embedCard(attribute(attributes, "title"), href, c));
        } else if (stack.length < MAX_OPEN_TAGS) {
            if (TABLE_PARTS.has(tag)) {
                if (!isOpen("table")) continue;
                closeNearest([...CELLS, "caption"], ["table"]);
                if (!CELLS.includes(tag)) closeNearest(["tr"], ["table"]);
                if (TABLE_SECTIONS.includes(tag)) closeNearest(TABLE_SECTIONS, ["table"]);
                if (CELLS.includes(tag) && top().tag !== "tr") stack.push(frame("tr"));
            } else if (tag === "li") {
                closeNearest(["li"], [...LISTS, ...CELLS]);
                if (!LISTS.includes(top().tag)) stack.push(frame("ul"));
            } else if (tag === "dt" || tag === "dd") {
                closeNearest(["dt", "dd"], ["dl", ...CELLS]);
            } else if (tag === "a") {
                closeNearest(["a"], CELLS);
            }
            stack.push(frame(tag, attributes));
        }
    }
    while (stack.length > 1) close();

    if (!root.html.trim()) return { html: "", text: "" };
    return {
        html: `<div class="em-text" style="margin:0${root.loose ? " 0 16px" : ""};${bodyText(t)}">${root.html}</div>`,
        text: root.text.replace(/[ \u00a0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim(),
    };
}
