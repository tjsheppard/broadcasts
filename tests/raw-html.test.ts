import { describe, expect, it } from "vitest";
import { renderEmail } from "../src/lib/render";
import { modernView, outlookView } from "./views";

const UNSUBSCRIBE_URL = "{{{UNSUBSCRIBE}}}";

const SITE = "https://example.com";
const ENTRY = `${SITE}/posts/hello`;
const after = { _type: "block", style: "normal", children: [{ _type: "span", text: "after" }] };

function render(block: Record<string, unknown>, entryUrl: string | null = ENTRY) {
    return renderEmail({
        subject: "Hello",
        preheader: "",
        fields: { title: "Hello", excerpt: "", body: [{ _type: "htmlBlock", ...block }, after] },
        entryUrl,
        siteUrl: SITE,
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        // Leaves only the blocks in the body. render.test.ts covers the links to the web version.
        hasWebPage: false,
    });
}

/** The block's tags and text, without styling. */
function tags(html: string): string {
    const view = modernView(render({ html }).html);
    const start = view.indexOf(">", view.indexOf("20px 32px 16px")) + 1;
    return view
        .slice(start, view.lastIndexOf("<p", view.indexOf(">after</p>")))
        .replace(/ (style|class|align|valign|bgcolor|cellpadding|cellspacing|border|role)="[^"]*"/g, "")
        .trim()
        .replace(/^<div>([\s\S]*)<\/div>$/, "$1");
}

const text = (html: string) => render({ html }).text.split("\n\nafter")[0].replace("Example\n\n", "");

/** Fails unless every tag is closed in order, which is what keeps the rest of the email in place. */
function expectBalanced(html: string) {
    const open: string[] = [];
    for (const [, end, name] of html.slice(html.indexOf("<body"), html.indexOf("</html>")).matchAll(/<(\/?)([a-z][a-z0-9]*)\b(?:"[^"]*"|[^">])*>/g)) {
        if (["meta", "img", "br", "hr"].includes(name)) continue;
        if (!end) open.push(name);
        else expect(open.pop()).toBe(name);
    }
    expect(open).toEqual([]);
}

describe("HTML blocks", () => {
    it("draws links in one colour whatever text they are in, without a line under pictures", () => {
        const { html } = render({
            html: '<p><a href="/p">a</a></p><h2><a href="/h">a</a></h2><blockquote><a href="/q">a</a></blockquote><table><tr><th><a href="/t">a</a></th></tr></table><a href="/i"><img src="/i.png" alt="Pic"></a>',
        });
        const style = (path: string) => new RegExp(`<a href="${SITE}${path}"[^>]*style="([^"]*)"`).exec(html)?.[1];
        for (const path of ["/p", "/h", "/q", "/t"]) expect(style(path), path).toContain("color:#18181b;");
        expect(style("/i")).toBe("text-decoration:none;");
    });

    it("keeps formatting, headings, links and lists", () => {
        expect(tags('<h2>Hi</h2><p>A <b>b</b> <i>c</i> <a href="/x" onclick="y()">d</a></p>')).toBe(
            `<h2>Hi</h2><p>A <strong>b</strong> <em>c</em> <a href="${SITE}/x">d</a></p>`,
        );
        expect(tags("<ul><li>a<ol><li>b</ol><li>c</ul>")).toBe("<ul><li>a<ol><li>b</li></ol></li><li>c</li></ul>");
        expect(text("<ul><li>a<ol><li>b</ol><li>c</ul>")).toBe("- a\n  1. b\n- c");
        expect(text('<p>One</p><p>Two <a href="/x">link</a><br>line</p>')).toBe(`One\n\nTwo link (${SITE}/x)\nline`);
    });

    it("rebuilds tables, including cells left open and text put between them", () => {
        const html = "<table>stray<caption>Dates</caption><tr><th>A<th colspan=2>B<tr><td>1<td>2</td></table>";
        expect(tags(html)).toContain('<tr><th>A</th><th colspan="2">B</th></tr><tr><td>1</td><td>2</td></tr></table>');
        expect(tags(html).indexOf("stray")).toBeLessThan(tags(html).indexOf("<table"));
        expect(text(html)).toContain("A | B\n1 | 2");
    });

    it("drops scripts, styles, forms and unsafe addresses", () => {
        const { html } = render({
            html: '<style>p{}</style><script>alert("</p>")</script><form action="/x"><input name="q"></form><a href="java&#115;cript:alert(1)">safe</a><img src="data:image/png;base64,x" alt="Logo"><p style="position:fixed" onclick="x()">ok</p>',
        });
        for (const gone of ["alert", "<form", "<input", "javascript", "data:image", "position:fixed", "onclick", "p{}"]) expect(html).not.toContain(gone);
        for (const kept of ["safe", "Logo", ">ok</p>"]) expect(html).toContain(kept);
    });

    it.each([
        "</td></tr></table></div></body>",
        "<div><table><tr><td><b>",
        "<p><ul><li><p>a</ul></p></li>",
        "<table><td>a</table></td>",
        "<td>a</td><tr><li>b</li></tr>",
        '<a href="x>never closed <b>bold</b>',
        "<!-- never closed",
        "<!--[if mso]><table><![endif]--> a --> b",
        "<![endif]-->",
        "<scri<script>pt>x</script>",
        "1 < 2 && 3 > 2 <",
        "<b><p>a</b></p><i>",
        "<div>".repeat(500),
    ])("cannot break the email with %.60s", (html) => {
        const result = render({ html });
        expect(result.errors).toEqual([]);
        expect(result.html).toContain(">after</p>");
        expectBalanced(modernView(result.html));
        expectBalanced(outlookView(result.html));
        expect(result.html.match(/<!--\[if/g)?.length).toBe(result.html.match(/<!\[endif\]/g)?.length);
    });

    it("stays quick with long, broken markup", () => {
        const started = performance.now();
        for (const part of ['<a "', "<div>", "<p>x", "<table>", "<", "<script>"]) render({ html: part.repeat(20_000) });
        expect(performance.now() - started).toBeLessThan(2_000);
    });

    it("keeps images inside the email, in classic Outlook too", () => {
        const sized = render({ html: '<img src="/a.png" alt="A" width="2000">' });
        expect(sized.html).toMatch(/a\.png" alt="A" width="536"/);
        const unsized = render({ html: '<img src="/a.png" alt="A">' });
        expect(outlookView(unsized.html)).toContain('width="536"');
        expect(modernView(unsized.html)).not.toContain('width="536"');
    });

    it("shares the width of a table row between the images in its cells", () => {
        const widths = (html: string) => [...outlookView(render({ html }).html).matchAll(/<img [^>]*width="(\d+)"/g)].map((match) => Number(match[1]));
        expect(widths('<table><tr><td><img src="/a.png"></td><td><img src="/b.png" width="2000"></td></tr></table>')).toEqual([244, 244]);
        expect(widths('<table><tr><td><img src="/a.png" width="40"></td><th><img src="/b.png" width="400"></th></tr></table>')).toEqual([40, 400]);
        expect(widths('<table><tr><td><img src="/a.png"></td></tr></table><img src="/b.png">')).toEqual([512, 536]);
        expect(Math.min(...widths(`<table><tr>${'<td><img src="/a.png"></td>'.repeat(60)}</tr></table>`))).toBeGreaterThan(0);
    });

    it("keeps a link in marked text dark, as its background stays yellow in dark mode", () => {
        const { html } = render({ html: '<p><mark>see <a href="/x">this</a></mark></p>' });
        expect(html).toMatch(/<span class="em-mark" style="background:#fef08a;color:#18181b;">see <a [^>]*class="em-link"/);
        expect(html).toContain(".em-mark .em-link{color:#18181b!important;border-color:#18181b!important}");
    });

    it("knows the named characters of Latin-1 wherever it cannot leave them to the reader's app", () => {
        const { html, text } = render({ html: '<p>M&uuml;nchen &frac12; &Eacute;&eacute; &nbsp;&yuml; &pound; &rarr; &made;</p><img src="/a.png" alt="Stra&szlig;e"><pre>&thorn;&times;</pre>' });
        expect(text).toContain("München ½ Éé \u00a0ÿ £ → &made;");
        expect(text).toContain("[Image: Straße]");
        expect(html).toContain('alt="Straße"');
        expect(html).toContain("þ×");
    });

    it("shows placeholders in code as written in the plain-text version too", () => {
        const { html, text } = render({ html: "<p><code>{{{a}}}</code></p><pre><code>{{{b}}}</code></pre>" });
        expect(text.replaceAll(UNSUBSCRIBE_URL, "")).not.toContain("{{{");
        expect(text.replaceAll("\u200b", "")).toContain("{{{a}}}\n\n{{{b}}}");
        expect(html).not.toContain("\u200b");
    });

    it("shows code as written and embedded pages as links", () => {
        expect(render({ html: "<pre>a\n  b {{{c}}}</pre>" }).html).toContain("a<br>&nbsp;&nbsp;b &#123;&#123;&#123;c}}}");
        const { html } = render({ html: '<iframe src="https://www.youtube.com/embed/x">fallback</iframe>' });
        expect(html).toContain("Watch the video");
        expect(html).not.toContain("fallback");
    });

    it("tells the editor about HTML blocks, and links to isolated ones", () => {
        expect(render({ html: "<p>x</p>" }).warnings.join(" ")).toContain("own styles");
        expect(render({ html: "<script>x</script>" }).warnings.join(" ")).toContain("nothing that email can show");
        const isolated = render({ html: "<p>x</p>", js: "run()", isolated: true });
        expect(isolated.html).toContain("View this part on the website");
        expect(isolated.html).toContain(">after</p>");
        expect(render({ html: "<p>x</p>", isolated: true }, null).warnings.join(" ")).toContain("htmlBlock");
        expect(render({ html: "", isolated: true }).warnings).toEqual([]);
    });
});
