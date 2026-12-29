import { describe, expect, it } from "vitest";
import emdashComponentsSource from "../node_modules/emdash/src/components/index.ts?raw";
import { renderEmail } from "../src/lib/render";
import { SAMPLE_BODY } from "./sample";
import { modernView, outlookView } from "./views";

const UNSUBSCRIBE_URL = "{{{UNSUBSCRIBE}}}";

type Json = Record<string, unknown>;

const SITE = "https://example.com";
const ENTRY = `${SITE}/posts/hello`;

const span = (text: string, marks: string[] = []) => ({ _type: "span", text, marks });
const p = (text: string, extra: Json = {}) => ({ _type: "block", style: "normal", children: [span(text)], ...extra });
const bullet = (text: string, level = 1) => p(text, { listItem: "bullet", level });
const number = (text: string, listId: string, listStart = 1, level = 1) =>
    p(text, { listItem: "number", level, listId, listStart });
const media = (name: string) => ({ _ref: name, url: `/_emdash/api/media/file/${name}` });

function render(body: unknown[], entryUrl: string | null = ENTRY, resizeImages = false) {
    return renderEmail({
        subject: "Hello",
        preheader: "",
        fields: { title: "Hello", excerpt: "", body },
        entryUrl,
        siteUrl: SITE,
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        // Leaves only the blocks in the body. render.test.ts covers the links to the web version.
        hasWebPage: false,
        resizeImages,
    });
}

/** The body's tags and text as most clients read them, without styling. */
function structure(html: string): string {
    const body = modernView(html).slice(modernView(html).indexOf("20px 32px 16px"));
    return body
        .slice(body.indexOf(">") + 1, body.indexOf('</td></tr>\n<tr><td class="em-muted em-rule"'))
        .replace(/ (style|class)="[^"]*"/g, "")
        .trim();
}

const cell = (text: string, extra: Json = {}) => ({ _type: "tableCell", content: [span(text)], ...extra });
const row = (...cells: unknown[]) => ({ _type: "tableRow", cells });

/** One example of every block type EmDash can render, with something each email must contain. */
const EXAMPLES: Record<string, { block: Json; html: string; text: string }> = {
    image: { block: { asset: media("a.png"), alt: "Alt" }, html: 'alt="Alt"', text: "[Image: Alt]" },
    code: { block: { code: "let a;", filename: "a.js" }, html: "let a;", text: "a.js:\nlet a;" },
    embed: {
        block: { url: "https://www.youtube.com/watch?v=abcdefghijk", caption: "Talk" },
        html: 'href="https://www.youtube.com/watch?v=abcdefghijk"',
        text: "Talk\nWatch the video: https://www.youtube.com/watch?v=abcdefghijk",
    },
    gallery: {
        block: { images: [{ asset: media("a.png"), alt: "A" }, { asset: media("b.png"), alt: "B" }] },
        html: 'alt="B"',
        text: "[Image: A]\n[Image: B]",
    },
    columns: {
        block: { columns: [{ content: [p("Left")] }, { content: [p("Right")] }] },
        html: ">Right</p>",
        text: "Left\n\nRight",
    },
    break: { block: { style: "lineBreak" }, html: "<hr", text: "---" },
    iframe: { block: { src: "https://maps.example.org/x", title: "Map" }, html: "View on maps.example.org", text: "Map\n" },
    video: { block: { asset: media("v.mp4"), caption: "Our film" }, html: "Our film", text: `Watch the video: ${ENTRY}` },
    table: { block: { rows: [row(cell("One"), cell("Two"))] }, html: ">Two</td>", text: "One | Two" },
    button: { block: { text: "Join", url: "/join" }, html: `href="${SITE}/join"`, text: `Join: ${SITE}/join` },
    buttons: {
        block: { buttons: [{ text: "Join", url: "/join" }, { text: "Give", url: "/give", style: "outline" }] },
        html: ">Give</a>",
        text: `Join: ${SITE}/join\nGive: ${SITE}/give`,
    },
    cover: { block: { backgroundImage: "/c.jpg", content: [p("Over")] }, html: ">Over</p>", text: "Over" },
    file: { block: { url: "/files/My%20report.pdf" }, html: "Download My report.pdf", text: "Download My report.pdf:" },
    htmlBlock: { block: { html: "<p>Raw <b>markup</b></p>" }, html: "Raw <strong>markup</strong>", text: "Raw markup" },
    pullquote: { block: { text: "Wow", citation: "Sam" }, html: "&mdash; Sam", text: "> Wow\n> — Sam" },
};

/** Only exists while EmDash renders a page; it is never stored. */
const NOT_STORED = ["blockquoteGroup"];

function emdashBlockTypes(): string[] {
    const map = /emdashComponents = \{[\s\S]*?\ttype: \{([\s\S]*?)\n\t\},/.exec(emdashComponentsSource)?.[1] ?? "";
    return [...map.matchAll(/^\s*(\w+):/gm)].map((match) => match[1]);
}

describe("block coverage", () => {
    const types = emdashBlockTypes();

    it("knows what to do with every block the installed EmDash can render", () => {
        expect(types.length).toBeGreaterThan(10);
        expect([...types].sort()).toEqual([...Object.keys(EXAMPLES), ...NOT_STORED].sort());
    });

    it.each(Object.entries(EXAMPLES))("renders %s and carries on", (type, { block, html, text }) => {
        const result = render([p("before"), { _type: type, _key: "k", ...block }, p("after")]);
        expect(result.errors).toEqual([]);
        expect(result.html).toContain(html);
        expect(result.text).toContain(text);
        expect(result.html).toContain(">after</p>");
        expect(result.html).not.toContain("Continue reading");
    });

    it("stops at another plugin's block, links to the entry and says so", () => {
        const type = "someCustomBlock";
        const result = render([p("before"), { _type: type, html: "<p>x</p>" }, p("after")]);
        expect(result.html).toContain("Continue reading on the web");
        expect(result.html).not.toContain(">after</p>");
        expect(result.warnings.join(" ")).toContain(type);
    });
});

describe("other things an editor can add", () => {
    const EMBEDS: [string, string, string][] = [
        ["youtube", "dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
        ["youtube", "https://youtu.be/dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ"],
        ["vimeo", "76979871", "https://vimeo.com/76979871"],
        ["tweet", "https://x.com/a/status/1", "https://x.com/a/status/1"],
        ["bluesky", "https://bsky.app/profile/a/post/b", "https://bsky.app/profile/a/post/b"],
        ["mastodon", "https://mastodon.social/@a/1", "https://mastodon.social/@a/1"],
        ["linkPreview", "https://example.org/page", "https://example.org/page"],
        ["gist", "https://gist.github.com/a/1", "https://gist.github.com/a/1"],
    ];
    it.each(EMBEDS)("links to a %s embed (%s) and carries on", (type, id, href) => {
        const { html, errors } = render([p("before"), { _type: type, id }, p("after")]);
        expect(errors).toEqual([]);
        expect(html).toContain(`href="${href}"`);
        expect(html).toContain(">after</p>");
    });

    it("leaves out an embed or file without an address, says so, and carries on", () => {
        for (const block of [{ _type: "iframe", src: "" }, { _type: "embed" }, { _type: "file", url: "javascript:x" }, { _type: "tweet", id: "" }]) {
            const { html, warnings } = render([p("before"), block, p("after")]);
            expect(html).toContain(">after</p>");
            expect(warnings.join(" ")).toContain("without a valid web address");
        }
    });

    it("opens a link to a heading on the page itself, as the email has no such place", () => {
        const jump = { ...p(""), children: [span("Jump", ["l"])], markDefs: [{ _key: "l", _type: "link", href: "#dates" }] };
        expect(render([jump]).html).toContain(`href="${ENTRY}#dates"`);
        expect(render([jump], null).html).not.toContain("#dates");
    });

    it("gives each heading level its own size", () => {
        const { html } = render(["h1", "h2", "h3", "h4", "h5", "h6"].map((style) => p(style, { style })));
        const sizes = ["h1", "h2", "h3", "h4", "h5", "h6"].map((name) => new RegExp(`font-size:(\\d+)px[^>]*>${name}<`).exec(html)?.[1]);
        expect(sizes).toEqual(["26", "22", "18", "16", "15", "14"]);
    });

    it("puts buttons beside each other when that was chosen and they fit", () => {
        const buttons = [{ text: "One", url: "/1" }, { text: "Two", url: "/2" }];
        const beside = (block: Json) => render([{ _type: "buttons", ...block }]).html.includes("display:inline-block;vertical-align:top");
        expect(beside({ buttons })).toBe(true);
        expect(beside({ buttons, layout: "vertical" })).toBe(false);
        expect(beside({ buttons: buttons.map((b) => ({ ...b, text: "A label far too long for two of them in a row" })) })).toBe(false);
    });
});

describe("the sample post on the preview page", () => {
    it("shows every supported block, whether or not the site address is known", () => {
        const used = new Set(SAMPLE_BODY.map((block) => block._type));
        expect(Object.keys(EXAMPLES).filter((type) => !used.has(type))).toEqual([]);
        for (const entryUrl of [ENTRY, null]) {
            const { html, errors } = render(SAMPLE_BODY, entryUrl);
            expect(errors).toEqual([]);
            expect(html).toContain("Text placed over a cover image");
            expect(html).not.toContain("Continue reading");
            // Gmail hides the end of an email from 102 KB, which would hide the blocks being checked.
            expect(new TextEncoder().encode(html).length).toBeLessThan(80_000);
        }
    });

    it("opens with everything the branding changes, so each choice shows without scrolling", () => {
        const { html } = render(SAMPLE_BODY);
        const start = html.slice(html.indexOf("20px 32px 16px"), html.indexOf("The rest of this email"));
        for (const part of ['class="em-link"', 'class="em-button"', 'class="em-outline"', 'class="em-shade', "<img "]) {
            expect(start).toContain(part);
        }
    });
});

describe("lists", () => {
    it("keeps a numbered list separate from the bulleted list before it", () => {
        const { html, text } = render([bullet("a"), number("one", "x"), number("two", "x")]);
        expect(structure(html)).toBe("<ul><li>a</li></ul>\n<ol><li>one</li><li>two</li></ol>");
        expect(text).toContain("- a\n\n1. one\n2. two");
    });

    it("starts at the chosen number, and separates neighbouring numbered lists", () => {
        const { html, text } = render([number("a", "x"), number("b", "y", 5), number("c", "y", 5)]);
        expect(structure(html)).toBe('<ol><li>a</li></ol>\n<ol start="5"><li>b</li><li>c</li></ol>');
        expect(text).toContain("1. a\n\n5. b\n6. c");
    });

    it("carries on numbering when a paragraph interrupts a list", () => {
        const { html } = render([number("a", "x"), number("b", "x"), p("aside"), number("c", "x")]);
        expect(structure(html)).toContain('<ol start="3"><li>c</li></ol>');
    });

    it("keeps every item when a list begins with an indented one", () => {
        const { html, text } = render([bullet("deep", 2), bullet("top", 1)]);
        expect(structure(html)).toBe("<ul><li>deep</li></ul>\n<ul><li>top</li></ul>");
        expect(text).toContain("top");
    });

    it("nests lists of another type inside the item above", () => {
        const { html, text } = render([bullet("a"), number("one", "x", 1, 2), bullet("sub", 2), bullet("b")]);
        expect(structure(html)).toBe("<ul><li>a<ol><li>one</li></ol><ul><li>sub</li></ul></li><li>b</li></ul>");
        expect(text).toContain("- a\n  1. one\n  - sub\n- b");
    });
});

describe("text formatting", () => {
    it("keeps text alignment on paragraphs and headings, ignoring unknown values", () => {
        const { html } = render([
            p("mid", { textAlign: "center" }),
            p("head", { style: "h2", textAlign: "right" }),
            p("bad", { textAlign: "center;color:red" }),
        ]);
        expect(html).toMatch(/<p[^>]*text-align:center;">mid/);
        expect(html).toMatch(/<h2[^>]*text-align:right;">head/);
        expect(html).not.toContain("color:red");
    });

    it("renders subscript, superscript and phone links", () => {
        const { html, text } = render([
            {
                ...p(""),
                children: [span("H"), span("2", ["subscript"]), span("x"), span("3", ["superscript"]), span("020 1", ["t"])],
                markDefs: [{ _key: "t", _type: "link", href: "tel:0201" }],
            },
        ]);
        expect(html).toMatch(/<sub[^>]*>2<\/sub>x<sup[^>]*>3<\/sup>/);
        expect(html).toContain('href="tel:0201"');
        expect(text).toContain("020 1 (tel:0201)");
    });

    it("lets a long address wrap, so it cannot stretch the email past a phone's screen", () => {
        expect(render([p(`${SITE}/${"a".repeat(200)}`)]).html).toMatch(/class="em-card"[^>]*word-break:break-word;/);
    });

    it("joins the paragraphs of one quote", () => {
        const { html, text } = render([p("q1", { style: "blockquote" }), p("q2", { style: "blockquote" }), p("after")]);
        expect(structure(html)).toBe("<blockquote><p>q1</p><p>q2</p></blockquote>\n<p>after</p>");
        expect(text).toContain("> q1\n>\n> q2\n\nafter");
    });
});

describe("images", () => {
    const img = (extra: Json) => ({ _type: "image", asset: media("a.png"), ...extra });

    it("links an image, in both the current and the imported form", () => {
        for (const link of [{ href: "https://t.org/x" }, "https://t.org/x"]) {
            const { html, text } = render([img({ alt: "A", link })]);
            expect(html).toMatch(/<a href="https:\/\/t\.org\/x"[^>]*><img /);
            expect(text).toContain("[Image: A] (https://t.org/x)");
        }
        expect(render([img({ link: { href: "javascript:alert(1)" } })]).html).not.toContain("javascript:");
    });

    it("uses the size set in the editor and never enlarges a small image", () => {
        const resized = render([img({ width: 1600, height: 800, displayWidth: 300 })]).html;
        expect(resized).toContain('width="300"');
        expect(resized).toContain("clear:both;max-width:300px;margin:0 0 16px;");
        expect(render([img({ width: 1600, height: 800, displayHeight: 100 })]).html).toContain('width="200"');
        expect(render([img({ width: 120, height: 60 })]).html).toContain('width="120"');
        expect(render([img({ width: 1600 })]).html).toContain('width="536"');
    });

    it("knows the size of an image that is only kept with its file, in a gallery of one too", () => {
        const small = { asset: { ...media("a.png"), width: 120, height: 60 } };
        for (const block of [{ _type: "image", ...small }, { _type: "gallery", images: [small] }, { _type: "gallery", images: [{ asset: media("a.png"), width: 120 }] }]) {
            const { html } = render([block]);
            expect(html).toContain('width="120"');
            expect(html).toContain("clear:both;max-width:120px;");
        }
        expect(render([{ _type: "image", ...small, displayHeight: 30 }]).html).toContain('width="60"');
        expect(render([{ _type: "gallery", images: [{ asset: media("a.png") }] }]).html).toContain('width="536"');
    });

    it("keeps captions in the plain-text version", () => {
        expect(render([img({ alt: "A", caption: "Cap", link: "https://t.org/x" })]).text).toContain("[Image: A] (https://t.org/x)\nCap");
        const images = ["a", "b"].map((name) => ({ asset: media(`${name}.png`), alt: name, caption: `cap ${name}` }));
        expect(render([{ _type: "gallery", images }]).text).toContain("[Image: a]\ncap a\n[Image: b]\ncap b");
    });

    it("starts a quote below an image at the side, which would cover its line", () => {
        const { html } = render([img({ alignment: "left" }), p("beside"), p("quoted", { style: "blockquote" })]);
        const cleared = html.indexOf('<div style="clear:both;"></div>');
        expect(cleared).toBeGreaterThan(html.indexOf(">beside<"));
        expect(cleared).toBeLessThan(html.indexOf("<blockquote"));
    });

    it("finds seeded media by storage key, and blocks sending when another provider gives no address", () => {
        const seeded = render([{ _type: "image", asset: { id: "01A", meta: { storageKey: "x/y z.png" } } }]);
        expect(seeded.html).toContain(`${SITE}/_emdash/api/media/file/x/y%20z.png`);
        const external = render([{ _type: "image", asset: { _ref: "abc", provider: "cloudflare-images" } }]);
        expect(external.errors.join(" ")).toContain("no public URL");
    });

    it("swaps in the dark version of an image in dark mode, except in classic Outlook", () => {
        const block = { _type: "image", asset: media("a.png"), alt: "Alt", link: { href: "/x" }, darkVariant: { asset: media("dark.png") } };
        for (const alignment of [undefined, "left", "center", "wide"]) {
            const { html, text, errors } = render([{ ...block, alignment }]);
            expect(errors).toEqual([]);
            const link = /<a href="https:\/\/example\.com\/x"[^>]*>(.*?)<\/a>/s.exec(modernView(html))?.[1] ?? "";
            expect(link).toMatch(/a\.png"[^>]*class="em-light" style="display:block;/);
            expect(link).toMatch(/dark\.png"[^>]*class="em-dark" style="display:none;/);
            expect(outlookView(html)).toContain("a.png");
            expect(outlookView(html)).not.toContain("dark.png");
            expect(text.match(/\[Image: Alt\]/g)).toHaveLength(1);
        }
    });

    it("keeps showing the image in dark mode when its dark version has no address", () => {
        for (const darkVariant of [null, {}, { asset: {} }, { asset: { _ref: "abc", provider: "cloudflare-images" } }]) {
            const { html, errors } = render([{ _type: "image", asset: media("a.png"), alt: "Alt", darkVariant }]);
            expect(errors).toEqual([]);
            expect(html).toContain("a.png");
            expect(html).not.toContain('class="em-light"');
        }
    });

    it("lays a gallery out two to a row", () => {
        const images = ["a", "b", "c"].map((name) => ({ asset: media(`${name}.png`), alt: name, caption: `cap ${name}` }));
        const { html } = render([{ _type: "gallery", images }]);
        expect(html.match(/width="260"/g)).toHaveLength(3);
        const gallery = structure(html);
        expect(gallery.match(/<tr>/g)).toHaveLength(2);
        expect(gallery).toContain("cap c");
    });
});

describe("tables", () => {
    it("keeps headers, merged cells, alignment, widths and links", () => {
        const { html, text } = render([
            {
                _type: "table",
                rows: [
                    row(cell("H1", { isHeader: true, colwidth: [100] }), cell("H2", { isHeader: true, colwidth: [300] })),
                    row(cell("tall", { rowspan: 9 }), cell("right", { textAlign: "right" })),
                    row({ content: [span("link", ["l"])], markDefs: [{ _key: "l", _type: "link", href: "/x" }] }),
                    row(cell("wide", { colspan: 2 })),
                ],
            },
        ]);
        expect(html).toMatch(/<th width="25%"[^>]*>H1<\/th><th width="75%"/);
        // Clamped to the rows that are left.
        expect(html).toContain('<td rowspan="3"');
        expect(html).toContain('<td colspan="2"');
        expect(html).toMatch(/align="right"[^>]*text-align:right;[^>]*>right/);
        expect(html).toContain(`href="${SITE}/x"`);
        expect(text).toContain(`H1 | H2\ntall | right\nlink (${SITE}/x)\nwide`);
    });

    it("draws each line once: the frame around the table, and the lines between its cells", () => {
        const table = { _type: "table", rows: [row(cell("a", { rowspan: 2 }), cell("b")), row(cell("c")), row(cell("d"), cell("e"))] };
        const edges = (html: string) =>
            Object.fromEntries(
                [...html.matchAll(/<td[^>]*style="([^"]*)">([a-e])<\/td>/g)].map(([, style, name]) => [
                    name,
                    ["top", "left"].filter((side) => style.includes(`border-${side}:`)).join(" "),
                ]),
            );
        const expected = { a: "", b: "left", c: "top left", d: "top", e: "top left" };
        const { html } = render([table]);
        expect(edges(html)).toEqual(expected);
        expect(modernView(html)).toMatch(/<div class="em-rule" style="border:1px solid #e4e4e7;border-radius:6px;[^"]*"><table /);
        expect(outlookView(html)).toMatch(/<td style="border:1px solid #e4e4e7;"><table /);
        const source = "<table><thead><tr><td rowspan=2>a</td><td>b</td></tr></thead><tr></tr><tr><td>c</td></tr><tr><td>d</td><td>e</td></tr></table>";
        expect(edges(render([{ _type: "htmlBlock", html: source }]).html)).toEqual(expected);
    });

    it("reads imported tables: a header flag on the table, and plain-text cells", () => {
        const { html } = render([
            { _type: "table", hasHeaderRow: true, rows: [row({ content: "Name" }, "Age"), row({ content: "Sam" }, "<9>")] },
        ]);
        expect(structure(html).match(/<th/g)).toHaveLength(2);
        expect(html).toContain("&lt;9&gt;");
    });

    it("warns about a table too wide for phones, and leaves out an empty one", () => {
        const wide = render([{ _type: "table", rows: [row(..."abcde".split("").map((c) => cell(c)))] }]);
        expect(wide.warnings.join(" ")).toContain("5 columns");
        const empty = render([p("x"), { _type: "table", rows: [row(cell(""))] }]);
        expect(empty.warnings).toEqual([]);
        expect(structure(empty.html)).toBe("<p>x</p>");
    });
});

describe("other blocks", () => {
    it("keeps the indentation of code, and shows placeholders as written", () => {
        const { html, text } = render([{ _type: "code", code: "if (a < b) {\n\treturn;\r\n}\n\n{{{contact.email}}}" }]);
        expect(html).toContain("if (a &lt; b) &#123;<br>&nbsp;&nbsp;&nbsp;&nbsp;return;<br>}<br><br>");
        expect(html).not.toContain("{{{contact.email}}}");
        expect(text).toContain("    return;\n}");
    });

    it("shows placeholders in code as written in the plain-text version too, and leaves other braces as they are", () => {
        const { html, text } = render([
            { _type: "code", filename: "{{{a}}}.txt", code: "{{{contact.email}}} {{ b }}" },
            { ...p(""), children: [span("{{{contact.email}}}", ["code"])] },
        ]);
        expect(html.replaceAll(UNSUBSCRIBE_URL, "")).not.toContain("{{{");
        expect(text.replaceAll(UNSUBSCRIBE_URL, "")).not.toContain("{{{");
        expect(text.replaceAll("\u200b", "").match(/\{\{\{contact\.email}}}/g)).toHaveLength(2);
        expect(text).toContain(" {{ b }}");
    });

    it("never lets the provider put a reader's details into an address", () => {
        const at = (path: string) => `https://x.example/${path}?e={{{contact.email}}}#{{{contact.email}}}`;
        const { html, text } = render([
            { _type: "image", asset: { url: at("p.png") }, darkVariant: { asset: { url: at("d.png") } }, link: { href: at("l") } },
            { _type: "gallery", images: [{ asset: { url: at("g1.png") } }, { asset: { url: at("g2.png") } }] },
            { _type: "cover", backgroundImage: at("c.png"), content: [] },
            { _type: "button", text: "Join", url: at("b") },
            { _type: "buttons", buttons: [{ text: "One", url: at("b1") }, { text: "Two", url: at("b2") }] },
            { _type: "file", url: at("f.pdf"), filename: "f.pdf" },
            { _type: "iframe", src: at("i") },
            { _type: "embed", url: at("e") },
            { _type: "tweet", id: at("t") },
            { ...p(""), children: [span("Mail", ["m"])], markDefs: [{ _key: "m", _type: "link", href: "mailto:a@x.example?body={{{contact.email}}}" }] },
            { _type: "htmlBlock", html: `<a href="${at("ha")}">a</a><img src="${at("hi.png")}"><iframe src="${at("hf")}"></iframe>` },
        ]);
        for (const part of [html, text]) {
            expect(part).toContain(UNSUBSCRIBE_URL);
            expect(part.replaceAll(UNSUBSCRIBE_URL, "")).not.toMatch(/[{}]{3}/);
            for (const path of ["l", "b", "b1", "b2", "f.pdf", "i", "e", "t", "ha", "hf"]) {
                expect(part, path).toContain(`https://x.example/${path}?e=%7B%7B%7Bcontact.email%7D%7D%7D`);
            }
        }
    });

    it("says so when the background of a cover cannot be shown", () => {
        const cover = (extra: Json) => render([p("x"), { _type: "cover", content: [], ...extra }]).warnings;
        expect(cover({ backgroundVideo: "/v.mp4" })).toEqual(["The background video of a cover cannot play in an email, so it is left out."]);
        expect(cover({ backgroundImage: "javascript:x" })).toEqual(["The background image of a cover has no public address, so it is left out of the email."]);
        expect(cover({ backgroundImage: "/c.jpg" })).toEqual([]);
    });

    it("leaves out the sign-up form, keeps what follows it, and tells the editor once", () => {
        const form = { _type: "broadcasts-sign-up", heading: "Get our emails", text: "Every week", button: "Sign up" };
        const { html, text, warnings } = render([p("before"), form, form, p("after")]);
        for (const part of [html, text]) {
            expect(part).toContain("after");
            expect(part).not.toContain("Get our emails");
        }
        expect(warnings).toEqual([
            "The sign-up form only shows on the website. It is left out of the email, as its readers have signed up already.",
        ]);
        expect(render([p("x")]).warnings).toEqual([]);
    });

    it("tells the editor when content is simplified, once per kind", () => {
        const video = { _type: "video", asset: media("v.mp4") };
        const result = render([
            video,
            video,
            { _type: "columns", columns: [{ content: [p("a")] }, { content: [p("b")] }] },
            { _type: "cover", backgroundImage: "/c.webp", content: [p("c")] },
            { _type: "image", asset: media("d.webp") },
        ]);
        expect(result.warnings).toHaveLength(4);
        expect(result.warnings.join(" ")).toContain("WebP");
    });

    it("loads a smaller version of pictures in the media library, on a site that can make them", () => {
        const small = (name: string, rest: string) => `src="${SITE}/_image?href=%2F_emdash%2Fapi%2Fmedia%2Ffile%2F${name}&amp;w=1200&amp;${rest}"`;
        const body = [
            { _type: "image", asset: media("a.jpg"), darkVariant: { asset: media("dark.PNG") } },
            { _type: "gallery", images: [{ asset: media("b.jpeg") }, { asset: media("c.webp") }] },
            { _type: "cover", backgroundImage: "/_emdash/api/media/file/d.png", content: [] },
            { _type: "htmlBlock", html: `<p><img src="${SITE}/_emdash/api/media/file/e.png"></p>` },
        ];
        const { html, warnings } = render(body, ENTRY, true);
        for (const name of ["a.jpg", "b.jpeg"]) expect(html).toContain(small(name, "q=82&amp;f=jpeg"));
        for (const name of ["dark.PNG", "c.webp", "d.png", "e.png"]) expect(html).toContain(small(name, "q=90&amp;f=png"));
        expect(html).not.toMatch(/src="[^"]*\/media\/file\//);
        // It is a PNG by the time it gets to Outlook.
        expect(warnings.join(" ")).not.toContain("WebP");

        const originals = render(body);
        expect(originals.html).not.toContain("/_image");
        expect(originals.warnings.join(" ")).toContain("WebP");
    });

    it("leaves pictures alone that move, are drawn, or are not in this site's media library", () => {
        const addresses = [
            ...["a.gif", "a.svg", "a.avif", "a%20b.png", "folder/a.png"].map((name) => `${SITE}/_emdash/api/media/file/${name}`),
            "https://cdn.example.net/_emdash/api/media/file/a.png",
            `${SITE}/images/a.png`,
        ];
        const { html } = render(addresses.map((url) => ({ _type: "image", asset: { url } })), ENTRY, true);
        expect(html).not.toContain("/_image");
        for (const url of addresses) expect(html).toContain(`src="${url}"`);
    });

    it("links a video to its file when the entry has no address", () => {
        const result = render([{ _type: "video", asset: media("v.mp4") }], null);
        expect(result.html).toContain(`href="${SITE}/_emdash/api/media/file/v.mp4"`);
    });

    it("skips empty blocks, and leaves another plugin's video block to the website", () => {
        const empty = render([p("x"), { _type: "video", _key: "v" }, { _type: "code", code: " " }, { _type: "htmlBlock", html: "" }, p("y")]);
        expect(structure(empty.html)).toBe("<p>x</p>\n<p>y</p>");
        expect(render([p("x"), { _type: "video", _key: "v", videoId: "1" }]).html).toContain("Continue reading");
    });

    it("cuts the whole email when a column holds something unsupported", () => {
        const result = render([
            { _type: "columns", columns: [{ content: [p("a"), { _type: "custom" }] }, { content: [p("b")] }] },
            p("after"),
        ]);
        expect(result.html).toContain(">a</p>");
        expect(result.html).not.toContain(">b</p>");
        expect(result.html).not.toContain(">after</p>");
        expect(result.html).toContain("Continue reading on the web");
    });

    it("does not count a divider on its own as content", () => {
        expect(render([{ _type: "break" }]).errors.join(" ")).toContain("no body content");
    });
});
