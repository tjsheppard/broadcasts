import { codeHtml, codeText, escapeHtml, linkText, linkUrl, records, type RenderContext, type Rendered } from "./html.js";
import { textLink } from "./parts.js";

export const MARK_TAGS: Record<string, [open: string, close: string]> = {
    strong: ["<strong>", "</strong>"],
    em: ["<em>", "</em>"],
    underline: ["<u>", "</u>"],
    code: ["<code>", "</code>"],
    "strike-through": ["<s>", "</s>"],
    strikethrough: ["<s>", "</s>"],
    // line-height:0 stops the raised or lowered text from pushing the lines apart.
    subscript: ['<sub style="font-size:75%;line-height:0;">', "</sub>"],
    superscript: ['<sup style="font-size:75%;line-height:0;">', "</sup>"],
};

/** The formatted text of a block or table cell. Links with unsafe addresses become plain text. */
export function renderInline(children: unknown, markDefs: unknown, c: RenderContext): Rendered {
    const defs = records(markDefs);
    let html = "";
    let text = "";
    for (const span of records(children)) {
        if (span._type !== "span" || typeof span.text !== "string") continue;
        let piece = escapeHtml(span.text).replace(/\n/g, "<br>");
        let words = span.text;
        let href: string | null = null;
        for (const mark of Array.isArray(span.marks) ? span.marks : []) {
            const def = defs.find((d) => d._key === mark);
            if (def) {
                if (def._type === "link") href = linkUrl(def.href, c);
            } else if (typeof mark === "string" && Object.hasOwn(MARK_TAGS, mark)) {
                const [open, close] = MARK_TAGS[mark];
                if (mark === "code") [piece, words] = [codeHtml(piece), codeText(words)];
                piece = `${open}${piece}${close}`;
            }
        }
        if (href) {
            html += textLink(piece, href, c.theme);
            text += linkText(words, href);
        } else {
            html += piece;
            text += words;
        }
    }
    return { html, text };
}
