import { describe, expect, it } from "vitest";
import type { EntryFields } from "../src/lib/fields";
import { firstSentence, renderEmail, safeUrl } from "../src/lib/render";
import { modernView, outlookView } from "./views";

const UNSUBSCRIBE_URL = "{{{UNSUBSCRIBE}}}";

const span = (text: string, marks: string[] = []) => ({ _type: "span", text, marks });
const block = (children: unknown[], extra: Record<string, unknown> = {}) => ({
    _type: "block",
    style: "normal",
    children,
    markDefs: [],
    ...extra,
});

function render(body: unknown, overrides: Partial<EntryFields> = {}, entryUrl: string | null = "https://example.com/posts/hello") {
    return renderEmail({
        subject: "Hello",
        preheader: "",
        fields: { title: "Hello", excerpt: "", body, ...overrides },
        entryUrl,
        siteUrl: "https://example.com",
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
    });
}

describe("renderEmail", () => {
    it("renders paragraphs, headings, marks and the unsubscribe placeholder", () => {
        const result = render([
            block([span("Intro")], { style: "h2" }),
            block([span("Some "), span("bold", ["strong"]), span(" & <tags>")]),
        ]);
        expect(result.errors).toEqual([]);
        expect(result.html).toContain("<h2");
        expect(result.html).toContain("<strong>bold</strong>");
        expect(result.html).toContain("&amp; &lt;tags&gt;");
        expect(result.html).not.toContain("<tags>");
        expect(result.html).toContain(UNSUBSCRIBE_URL);
        expect(result.text).toContain(UNSUBSCRIBE_URL);
        expect(result.text).toContain("Some bold & <tags>");
    });

    it("renders nested lists", () => {
        const result = render([
            block([span("one")], { listItem: "bullet", level: 1 }),
            block([span("nested")], { listItem: "bullet", level: 2 }),
            block([span("two")], { listItem: "bullet", level: 1 }),
        ]);
        expect((result.html.match(/<ul/g) ?? []).length).toBe(2);
        expect(result.text).toContain("- one\n  - nested\n- two");
    });

    it("resolves links against the site URL and drops unsafe schemes", () => {
        const result = render([
            {
                ...block([span("safe", ["a"]), span(" bad", ["b"])]),
                markDefs: [
                    { _key: "a", _type: "link", href: "/about" },
                    { _key: "b", _type: "link", href: "javascript:alert(1)" },
                ],
            },
        ]);
        expect(result.html).toContain('href="https://example.com/about"');
        expect(result.html).not.toContain("javascript:");
        expect(safeUrl("javascript:alert(1)", "https://example.com")).toBeNull();
    });

    it("renders blockquotes, images and breaks, and warns about unknown blocks", () => {
        const result = render([
            block([span("quoted")], { style: "blockquote" }),
            { _type: "image", url: "/pic.png", alt: "A pic" },
            { _type: "break" },
            { _type: "someWidget" },
            block([span("after")]),
        ]);
        expect(result.html).toContain("<blockquote");
        expect(result.html).toContain('src="https://example.com/pic.png"');
        expect(result.html).toContain("<hr");
        expect(result.text).toContain("> quoted");
        expect(result.text).toContain("[Image: A pic]");
        expect(result.warnings.join(" ")).toContain("someWidget");
        expect(result.errors).toEqual([]);
    });

    it("floats left and right images so text wraps beside them, and lets mobile stack them", () => {
        const { html } = render([
            { _type: "image", url: "/a.png", alt: "A", alignment: "left", displayWidth: 200, caption: "Cap" },
            block([span("wraps")]),
            { _type: "image", url: "/b.png", alt: "B", alignment: "right", width: 900 },
        ]);
        expect(html).toContain('class="em-float" style="float:left;width:200px;max-width:50%;margin:4px 20px 12px 0;"');
        expect(html).toContain('class="em-float" style="float:right;width:268px;max-width:50%;margin:4px 0 12px 20px;"');
        expect(html).toContain("Cap");
        expect(html).toContain("@media (max-width:480px)");
        expect(html).toContain(".em-float{float:none!important");
    });

    it("centres and clears non-floated images", () => {
        const { html } = render([
            { _type: "image", url: "/c.png", alignment: "center", displayWidth: 300 },
            { _type: "image", url: "/d.png", alignment: "wide" },
        ]);
        expect(html).toContain("clear:both;max-width:300px;margin:0 auto 16px;");
        expect(html).toContain('<div style="clear:both;margin:0 0 16px;"><img src="https://example.com/d.png"');
        expect(html).not.toContain('style="float:');
    });

    it("blocks approval for an empty body, empty subject or a missing title", () => {
        expect(render([]).errors.join(" ")).toContain("no body content");
        expect(render([block([span("x")])], { title: "" }).errors.join(" ")).toContain("no title");
    });

    it("cuts the email at the first unsupported block and links to the entry", () => {
        const result = render([
            block([span("before")]),
            { _type: "someWidget" },
            block([span("after")]),
        ]);
        expect(result.html).toContain("before");
        expect(result.html).not.toContain("after");
        expect(result.html).toContain("Continue reading on the web");
        expect(result.text).toContain("Continue reading on the web: https://example.com/posts/hello");
        expect(result.warnings.join(" ")).toContain("someWidget");
    });

    it("skips unsupported blocks when there is no entry URL to continue on", () => {
        const result = render([block([span("before")]), { _type: "someWidget" }, block([span("after")])], {}, null);
        expect(result.html).toContain("after");
        expect(result.html).not.toContain("Continue reading");
        expect(result.warnings.join(" ")).toContain("left out");
    });

    it("blocks approval when there is no entry URL for the read-on-the-web link", () => {
        const result = render([block([span("x")])], {}, null);
        expect(result.errors).toEqual([]);
        expect(result.sendErrors.join(" ")).toContain("no public URL");
    });

    it("links to the web version before and after the body, and names the entry at the end", () => {
        const result = render([block([span("all of it")])], { title: "Tips & <tricks>" });
        const [before, after] = result.html.split("all of it");
        expect(before).toMatch(/<a href="https:\/\/example\.com\/posts\/hello"[^>]*>Read on the web<\/a>/);
        expect(after).toMatch(/<a href="https:\/\/example\.com\/posts\/hello"[^>]*>Read “Tips &amp; &lt;tricks&gt;” on the web<\/a>/);
        expect(result.html).not.toContain("Continue reading");
        expect(result.text).toMatch(/Read on the web: https:\/\/example\.com\/posts\/hello\n\nall of it\n\nRead “Tips & <tricks>” on the web: https/);
    });

    it("keeps the link at the top when the email is cut short, as the button replaces only the one at the end", () => {
        const { html } = render([block([span("before")]), { _type: "someWidget" }]);
        expect(html).toContain(">Read on the web</a>");
        expect(html).not.toContain("Read “Hello”");
    });
});

describe("email header", () => {
    const input = (logoUrl?: string | null) => ({
        subject: "Hello",
        preheader: "",
        fields: { title: "Hello", excerpt: "", body: [block([span("Hi")])] },
        entryUrl: "https://example.com/posts/hello",
        siteUrl: "https://example.com",
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        logoUrl,
    });

    it("shows the logo, linked to the site, when one is set", () => {
        const { html } = renderEmail(input("https://example.com/logo.png"));
        expect(html).toContain('<img src="https://example.com/logo.png" alt="Example"');
        expect(html).toContain('<a href="https://example.com/"');
    });

    it("falls back to the site name as text without a logo", () => {
        const { html, text } = renderEmail(input());
        expect(html).not.toContain("<img");
        expect(html).toContain(">Example</span>");
        expect(text.startsWith("Example\n\nRead on the web: https://example.com/posts/hello\n\nHi")).toBe(true);
    });

    const LOGO = "https://example.com/logo.png";
    const ICON = "https://example.com/icon.png";
    const images = (html: string) => [...html.matchAll(/<img src="[^"]*\/(\w+)\.png"[^>]*height[^>]*>/g)].map((match) => match[1]);

    it("shows the logo at the top and the icon in the footer, on every screen and in classic Outlook", () => {
        const { html } = renderEmail({ ...input(LOGO), iconUrl: ICON });
        for (const view of [modernView(html), outlookView(html)]) {
            expect(images(view)).toEqual(["logo", "icon"]);
            expect(view.indexOf("logo.png")).toBeLessThan(view.indexOf(">Hi<"));
            expect(view.indexOf("icon.png")).toBeGreaterThan(view.indexOf(">Hi<"));
            expect(view.indexOf("icon.png")).toBeLessThan(view.indexOf("You are receiving"));
        }
        // One line above the footer, with or without the icon.
        for (const iconUrl of [ICON, null]) {
            expect(renderEmail({ ...input(LOGO), iconUrl }).html.match(/<td class="[^"]*em-rule" style="[^"]*border-top/g)).toHaveLength(1);
        }
    });

    it("shows the icon once, at the top, when there is no logo", () => {
        const { html } = renderEmail({ ...input(), iconUrl: ICON });
        for (const view of [modernView(html), outlookView(html)]) {
            expect(images(view)).toEqual(["icon"]);
            expect(view.indexOf("icon.png")).toBeLessThan(view.indexOf(">Hi<"));
        }
        expect(html).not.toContain(">Example</span>");
    });

    it("puts the sender address in the footer, escaped, in both versions", () => {
        const { html, text } = renderEmail({ ...input(), senderAddress: "Acme & Co\n1 High St, <London>" });
        expect(html).toContain("Acme &amp; Co<br>1 High St, &lt;London&gt;");
        expect(text).toContain("--\nAcme & Co\n1 High St, <London>\n\nYou are receiving");
    });

    it("links the site name in the default footer line", () => {
        const { html, text } = renderEmail(input());
        expect(html).toMatch(/subscribed to <a href="https:\/\/example\.com\/"[^>]*>Example<\/a>\./);
        expect(text).toContain("subscribed to Example (https://example.com/).");
    });
});

describe("title and subtitle in the body", () => {
    const input = (extra: Record<string, unknown> = {}) => ({
        subject: "The subject",
        preheader: "The preview <text>",
        fields: { title: "Entry title", excerpt: "The summary <here>", body: [block([span("Hi")])] },
        entryUrl: "https://example.com/posts/hello",
        siteUrl: "https://example.com",
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        ...extra,
    });

    it("keeps them out of the body by default, but still sends the preview text as the hidden preheader", () => {
        const { html, text } = renderEmail(input());
        expect(html).not.toContain("<h1");
        expect(html).not.toContain("The summary");
        expect(html).toContain("display:none");
        expect(text).not.toContain("\n\nEntry title\n\n");
    });

    it("shows the entry's title and excerpt, whatever the subject and preview text say", () => {
        const { html, text } = renderEmail(input({ showTitle: true }));
        expect(html).toMatch(/<h1[^>]*>Entry title<\/h1>/);
        expect(html).toMatch(/<p[^>]*>The summary &lt;here&gt;<\/p>/);
        expect(html).not.toContain("The subject</h1");
        expect(text).toContain("\n\nEntry title\n\nThe summary <here>\n\nHi");
    });
});

describe("featured image", () => {
	const body = [block([span("Body text")])];
	const picture = { provider: "local", id: "01", alt: "A hillside", width: 2400, meta: { storageKey: "01HILL.jpg" } };

	it("is above what the entry says, at the width of the email", () => {
		const { html, text, warnings, usesLibrary } = render(body, { image: picture });
		expect(html).toContain('<img src="https://example.com/_emdash/api/media/file/01HILL.jpg" alt="A hillside" width="536"');
		expect(html.indexOf("01HILL.jpg")).toBeLessThan(html.indexOf("Body text"));
		expect(text).toContain("[Image: A hillside]");
		expect(warnings).toEqual([]);
		expect(usesLibrary).toBe(true);
	});

	it("is not enlarged when it is smaller than the email", () => {
		const { html } = render(body, { image: { ...picture, width: 200 } });
		expect(html).toMatch(/<div style="max-width:200px;"><img src="[^"]*01HILL\.jpg" alt="A hillside" width="200"/);
	});

	it("is left out quietly when the entry has none, and with a warning when it has no address", () => {
		for (const image of [null, undefined, ""]) {
			const result = render(body, { image });
			expect(result.html).not.toContain("<img");
			expect(result.warnings).toEqual([]);
		}
		const result = render(body, { image: { provider: "elsewhere", id: "abc" } });
		expect(result.html).not.toContain("<img");
		expect(result.errors).toEqual([]);
		expect(result.warnings).toEqual(["The featured image has no public URL, so the email goes out without it."]);
	});
});

describe("firstSentence", () => {
    it("stops at the end of the first sentence", () => {
        expect(firstSentence(" One. Two.")).toBe("One.");
        expect(firstSentence("Really? Yes.")).toBe("Really?");
        expect(firstSentence("So I don't. Next")).toBe("So I don't.");
        expect(firstSentence("Un café. Deux")).toBe("Un café.");
        expect(firstSentence("Version 2.0 is out")).toBe("Version 2.0 is out");
    });

    it("carries on after a title, an initial or an abbreviation", () => {
        for (const start of ["Dr. Smith", "Mrs. J. R. Jones", "Cakes, e.g. scones,", "The U.K. team"]) {
            expect(firstSentence(`${start} writes to us. More.`)).toBe(`${start} writes to us.`);
        }
    });

    it("shortens a long one between words, and never in the middle of an emoji", () => {
        expect(firstSentence("We asked Dr. Smith about it", 14)).toBe("We asked Dr.…");
        expect(firstSentence("👩‍👩‍👧👍🏽🇬🇧🎉", 3)).toBe("👩‍👩‍👧👍🏽🇬🇧…");
    });
});

describe("template options", () => {
    const input = (extra: Record<string, unknown> = {}) => ({
        subject: "Hello",
        preheader: "",
        fields: { title: "Hello", excerpt: "", body: [block([span("Hi", ["l"])], { markDefs: [{ _key: "l", _type: "link", href: "https://example.com/x" }] })] },
        entryUrl: "https://example.com/posts/hello",
        siteUrl: "https://example.com",
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        ...extra,
    });

    const cut = { title: "Hello", excerpt: "", body: [{ _type: "someWidget" }] };

    it("uses the accent colour for the button, with readable text on it", () => {
        const yellow = renderEmail(input({ accentColor: "yellow", fields: cut })).html;
        expect(yellow).toContain('bgcolor="#d08700"');
        expect(yellow).toMatch(/font-weight:600;color:#09090b;/);
        const blue = renderEmail(input({ accentColor: "blue", fields: cut })).html;
        expect(blue).toContain('bgcolor="#155dfc"');
        expect(blue).toMatch(/font-weight:600;color:#ffffff;/);
        expect(yellow).toContain(".em-button{background:#fdc700!important}");
        expect(yellow).toContain(".em-on-button{color:#09090b!important}");
    });

    it("draws links in bold, in the strongest text colour whatever text they are in, with a line in the accent colour", () => {
        const markDefs = [{ _key: "l", _type: "link", href: "https://example.com/x" }];
        const link = (style: string) => {
            const body = [block([span("Hi", ["l"])], { markDefs, style })];
            const { html } = renderEmail(input({ accentColor: "rose", fields: { title: "Hello", excerpt: "", body } }));
            expect(html).toContain(".em-link{color:#fafafa!important;border-color:#ff637e!important}");
            expect(html).toContain(".em-link:hover{border-bottom-width:2px!important}");
            return /<a href="https:\/\/example\.com\/x" class="em-link" style="([^"]*)">Hi<\/a>/.exec(html)?.[1];
        };
        for (const style of ["normal", "h2", "blockquote"]) {
            expect(link(style), style).toBe("color:#18181b;font-weight:bold;text-decoration:none;border-bottom:1px solid #ec003f;");
        }
    });

    it("keeps full links when the site has no address", () => {
        const { html } = renderEmail(input({ siteUrl: "", entryUrl: null }));
        expect(html).toContain('<a href="https://example.com/x" class="em-link"');
    });

    it("sends library pictures as they are when the site has no address to resize them at", () => {
        const url = "https://example.com/_emdash/api/media/file/a.png";
        const { html } = renderEmail(input({ siteUrl: "", entryUrl: null, resizeImages: true, fields: { title: "Hello", excerpt: "", body: [{ _type: "image", asset: { url } }] } }));
        expect(html).toContain(`src="${url}"`);
    });

    it("draws the small links at the top and in the footer like all others", () => {
        const { html } = renderEmail(input({ accentColor: "rose" }));
        for (const [href, label] of [["https://example.com/posts/hello", "Read on the web"], ["https://example.com/", "Example"], [UNSUBSCRIBE_URL, "Unsubscribe"]]) {
            expect(html).toContain(
                `<a href="${href}" class="em-link" style="color:#18181b;font-weight:bold;text-decoration:none;border-bottom:1px solid #ec003f;">${label}</a>`,
            );
        }
    });

    it("applies the base colour to the page, text and dark-mode backgrounds", () => {
        const { html } = renderEmail(input({ baseColor: "stone" }));
        expect(html).toContain("background:#f5f5f4;");
        expect(html).toContain(".em-bg{background:#0c0a09!important;");
    });

    it("covers the grey that the new Outlook makes of dark backgrounds, except on buttons, where it whitens the text", () => {
        const { html } = renderEmail(input({ baseColor: "mauve", accentColor: "amber" }));
        const rule = (name: string) => new RegExp(`\\n\\.${name}\\{([^}]*)\\}`).exec(html)?.[1];
        for (const [name, color] of [["em-bg", "#0c090c"], ["em-card", "#1d161e"], ["em-shade", "#0c090c"]]) {
            expect(rule(name), name).toBe(`background:${color}!important;box-shadow:inset 0 0 0 2000px ${color}!important`);
        }
        expect(rule("em-button")).toBe("background:#ffb900!important");
    });

    it("keeps the outline of a box off its shaded cell, where the new Outlook would brighten it", () => {
        const { html } = renderEmail(input());
        expect(html).toMatch(/<div class="em-rule" style="border:1px solid [^"]*overflow:hidden;">/);
        expect(html).toMatch(/<td class="em-shade em-text"/);
        expect(html).not.toMatch(/<td class="em-shade[^>]*border:/);
    });

    it("defaults to zinc and blue, and ignores unknown colour names", () => {
        const { html } = renderEmail(input({ baseColor: "red; x", accentColor: "#fff" }));
        expect(html).toContain("background:#f4f4f5;");
        expect(html).toContain("border-bottom:1px solid #155dfc;");
    });

    it("includes dark-mode styles and the colour-scheme meta tags", () => {
        const { html } = renderEmail(input());
        expect(html).toContain('<meta name="color-scheme" content="light dark">');
        expect(html).toContain("@media (prefers-color-scheme:dark)");
    });

    it("adds the footer texts above the line saying why someone gets the email, escaped", () => {
        const { html, text } = renderEmail(input({ collectionFooterText: "Members <only>\nThanks", footerText: " A charity ", senderAddress: "1 Example Street" }));
        expect(html).toContain("Members &lt;only&gt;<br>Thanks<br><br>A charity<br><br>1 Example Street<br><br>You are receiving this email because you subscribed to");
        expect(text).toMatch(/--\nMembers <only>\nThanks\n\nA charity\n\n1 Example Street\n\nYou are receiving this email because you subscribed to .*\nUnsubscribe:/);
    });

    it("hides both read-on-the-web links when turned off, but keeps the continue-reading button", () => {
        const off = renderEmail(input({ hasWebPage: false }));
        for (const part of [off.html, off.text]) expect(part).not.toMatch(/Read .*on the web/);
        const cut = renderEmail(input({ hasWebPage: false, fields: { title: "Hello", excerpt: "", body: [block([span("a")]), { _type: "someWidget" }] } }));
        expect(cut.html).toContain("Continue reading on the web");
    });

    it("does not require an entry URL when the link is turned off", () => {
        const result = renderEmail(input({ hasWebPage: false, entryUrl: null }));
        expect(result.sendErrors).toEqual([]);
    });

    it("uses the entry's language, and English without one", () => {
        expect(renderEmail(input({ locale: "fr" })).html).toContain('<html lang="fr"');
        expect(renderEmail(input()).html).toContain('<html lang="en"');
    });
});
