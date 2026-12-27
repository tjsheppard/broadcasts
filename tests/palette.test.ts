import { describe, expect, it } from "vitest";
import { ACCENT_OPTIONS, BASE_OPTIONS, contrast, FONT_OPTIONS, resolveTheme } from "../src/lib/palette";
import { renderEmail } from "../src/lib/render";
import { SAMPLE_BODY } from "../src/lib/sample";
import { modernView, outlookView } from "./views";

/** WCAG AA for text of any size. */
const READABLE = 4.5;

describe("colours", () => {
    it("measures contrast as WCAG does", () => {
        expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
        expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    });

    it.each(ACCENT_OPTIONS.map(({ value }) => value))("keeps %s readable with every base colour, in light and dark mode", (accent) => {
        for (const { value: base } of BASE_OPTIONS) {
            const t = resolveTheme(base, accent);
            const pairs: Record<string, [string, string]> = {
                "link on the card": [t.accent, t.card],
                "link in a box": [t.accent, t.shade],
                "button text": [t.onButton, t.button],
                "dark link on the card": [t.dark.accent, t.dark.card],
                "dark link in a box": [t.dark.accent, t.dark.page],
            };
            for (const [name, [text, background]] of Object.entries(pairs)) {
                expect(contrast(text, background), `${name}, base ${base}`).toBeGreaterThanOrEqual(READABLE);
            }
        }
    });

    it.each(BASE_OPTIONS.map(({ value }) => value))("keeps all text in %s readable, in light and dark mode", (base) => {
        const t = resolveTheme(base);
        for (const text of [t.text, t.head, t.muted, t.quote]) {
            for (const background of [t.card, t.shade]) expect(contrast(text, background)).toBeGreaterThanOrEqual(READABLE);
        }
        for (const text of [t.dark.text, t.dark.head, t.dark.muted]) {
            for (const background of [t.dark.card, t.dark.page]) expect(contrast(text, background)).toBeGreaterThanOrEqual(READABLE);
        }
    });
});

describe("fonts", () => {
    const render = (font?: string) =>
        renderEmail({
            subject: "Hello",
            preheader: "Preview",
            fields: { title: "Hello", excerpt: "", body: SAMPLE_BODY },
            entryUrl: "https://example.com/p",
            siteUrl: "https://example.com",
            siteName: "Example",
            showSubject: true,
            font,
        }).html;

    it("offers sans-serif and serif, and falls back to sans-serif", () => {
        expect(FONT_OPTIONS.map(({ value }) => value)).toEqual(["sans", "serif"]);
        expect(render("comic")).toBe(render("sans"));
        expect(render()).toBe(render("sans"));
    });

    it("uses the serif font everywhere but in code, in classic Outlook too", () => {
        const html = render("serif");
        const families = new Set([...modernView(html).matchAll(/font-family:([^;"}]+)/g)].map((match) => match[1]));
        expect([...families].sort()).toEqual(["Consolas,Menlo,'Courier New',monospace", "Georgia,'Times New Roman',serif"]);
        expect(outlookView(html)).toContain("span{font-family:Georgia,serif!important}");
        expect(outlookView(html)).not.toContain("Arial");
    });
});
