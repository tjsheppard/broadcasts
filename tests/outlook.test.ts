import { describe, expect, it } from "vitest";
import { renderEmail } from "../src/lib/render";
import { modernView, outlookView } from "./views";

const UNSUBSCRIBE_URL = "{{{UNSUBSCRIBE}}}";

type Json = Record<string, unknown>;

const p = (text: string, extra: Json = {}) => ({ _type: "block", style: "normal", children: [{ _type: "span", text }], ...extra });
const image = (extra: Json = {}) => ({ _type: "image", asset: { _ref: "a", url: "/a.png" }, alt: "Pic", width: 1600, height: 800, ...extra });
const quote = [p("q1", { style: "blockquote" }), p("q2", { style: "blockquote" })];

function render(body: unknown[], extra: Json = {}) {
    const { html } = renderEmail({
        subject: "Hello",
        preheader: "Preview",
        fields: { title: "Hello", excerpt: "", body },
        entryUrl: "https://example.com/posts/hello",
        siteUrl: "https://example.com",
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        ...extra,
    });
    return { outlook: outlookView(html), modern: modernView(html) };
}

const EVERYTHING = [
    p("text"),
    p("item", { listItem: "bullet", level: 1 }),
    p("nested", { listItem: "number", level: 2 }),
    ...quote,
    image({ alignment: "left", displayWidth: 200, caption: "Cap" }),
    p("beside"),
    image({ alignment: "center", displayWidth: 300, link: "https://example.com" }),
    image(),
    { _type: "break" },
    { _type: "break", style: "dots" },
    { _type: "break", style: "space" },
    { _type: "gallery", images: [image(), image(), image()] },
    { _type: "code", code: "a  b", filename: "x" },
    { _type: "table", rows: [{ cells: [{ content: "a" }, { content: "b" }] }] },
    { _type: "pullquote", text: "Wow", citation: "Sam" },
    { _type: "buttons", buttons: [{ text: "Join", url: "/j" }, { text: "Give", url: "/g", style: "outline" }] },
    { _type: "columns", columns: [{ content: [image({ alignment: "right" }), p("x")] }, { content: quote }] },
    { _type: "cover", backgroundImage: "/c.jpg", content: [p("Over")] },
    { _type: "file", url: "/f.pdf" },
    { _type: "custom" },
];

/** Reports the first tag that is not closed in order. */
function unbalanced(html: string): string | null {
    const open: string[] = [];
    for (const [, close, tag, selfClosing] of html.matchAll(/<(\/?)([a-z][a-z0-9:]*)\b[^>]*?(\/?)>/gi)) {
        if (selfClosing || /^(meta|img|br|hr)$/.test(tag)) continue;
        if (!close) open.push(tag);
        else if (open.pop() !== tag) return `</${tag}> after ${open.join(" > ")}`;
    }
    return open.length > 0 ? `unclosed ${open.join(" > ")}` : null;
}

describe("classic Outlook", () => {
    it("gets well-formed markup for every block, as do other clients", () => {
        for (const extra of [{}, { iconUrl: "https://example.com/i.png" }, { logoUrl: "https://example.com/l.png", iconUrl: "https://example.com/i.png", showSubject: true, senderAddress: "1 High St" }]) {
            const { outlook, modern } = render(EVERYTHING, extra);
            expect(unbalanced(outlook)).toBeNull();
            expect(unbalanced(modern)).toBeNull();
            expect(outlook).not.toMatch(/<!--|endif/);
            expect(modern).not.toMatch(/<!--|endif/);
        }
    });

    it("keeps its markup away from other clients, bar the properties they ignore", () => {
        const { modern } = render(EVERYTHING);
        expect(modern).not.toContain("OfficeDocumentSettings");
        expect(modern).not.toContain("<br clear");
        expect(modern).not.toContain('width="600"');
    });

    it("holds the email to 600 pixels, with a fallback font and its own code font", () => {
        const { outlook } = render(EVERYTHING);
        expect(outlook).toMatch(/<table [^>]*width="600" align="center">/);
        expect(outlook).toContain("font-family:Arial,sans-serif!important");
        expect(outlook).toMatch(/\.em-code[^}]*Consolas/);
        expect(outlook).toMatch(/<td class="[^"]*em-code"/);
    });

    it("underlines links, as it cannot draw the coloured line", () => {
        expect(render(EVERYTHING).outlook).toContain(".em-link{text-decoration:underline!important}");
    });

    it("gives every image a set size", () => {
        const { outlook } = render(EVERYTHING, { logoUrl: "https://example.com/l.png" });
        const images = outlook.match(/<img [^>]*>/g) ?? [];
        expect(images.length).toBeGreaterThan(6);
        for (const img of images) expect(img).toMatch(/ (width|height)="\d+"/);
        expect(outlook.match(/l\.png/g)).toHaveLength(1);
    });

    it("wraps text beside an image with an aligned table, and other clients keep the float", () => {
        const { outlook, modern } = render([image({ alignment: "right", displayWidth: 200 }), p("beside"), { _type: "break" }, p("x")]);
        expect(outlook).toMatch(/<table [^>]*align="right" width="220"><tr><td style="padding:4px 0 12px 20px;"><img /);
        expect(outlook).not.toContain('style="float:');
        expect(modern).toContain('style="float:right;width:200px;');
        // The wrapping ends once, before the divider.
        expect(outlook.match(/<br clear="all"/g)).toHaveLength(1);
        expect(outlook.indexOf("beside")).toBeLessThan(outlook.indexOf('<br clear="all"'));
    });

    it("ends the wrapping when an image beside text comes last, and adds nothing when there is none", () => {
        expect(render([p("x"), image({ alignment: "left" })]).outlook).toContain('<br clear="all"');
        expect(render([p("x"), image()]).outlook).not.toContain('<br clear="all"');
    });

    it("centres images, and draws quotes and dividers with table cells", () => {
        const { outlook, modern } = render([image({ alignment: "center", displayWidth: 300 }), ...quote, { _type: "break" }]);
        expect(outlook).toMatch(/<td align="center"[^>]*><img [^>]*width="300"/);
        expect(outlook).toMatch(/<td style="border-left:3px solid [^"]*padding:4px 0 4px 16px;"><p /);
        expect(outlook).not.toMatch(/<blockquote|<hr/);
        expect(modern).toContain("<blockquote");
        expect(modern).toContain("<hr");
    });

    it("pads the cell of a button instead of its link", () => {
        const { outlook } = render([{ _type: "button", text: "Join", url: "/j" }]);
        expect(outlook).toMatch(/<td class="em-button" bgcolor="#[0-9a-f]{6}" style="[^"]*mso-padding-alt:12px 22px;"><a [^>]*mso-padding-alt:0;/);
    });

    it("indents lists by margin and hides the preview text", () => {
        const { outlook } = render(EVERYTHING);
        expect(outlook).toMatch(/<ul [^>]*margin:0 0 16px 24px;padding:0;/);
        expect(outlook).toMatch(/<ol [^>]*margin:6px 0 0 24px;padding:0;/);
        expect(outlook).toMatch(/mso-hide:all;">Preview/);
    });
});
