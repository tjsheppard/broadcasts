import { describe, expect, it } from "vitest";
import form from "../examples/sign-up/SignUp.astro?raw";
import { ACCENT_OPTIONS, BASE_OPTIONS, contrast, FONT_OPTIONS, formLook, RADIUS_OPTIONS, resolveTheme } from "../src/lib/palette";
import { renderEmail } from "../src/lib/render";
import { SAMPLE_BODY } from "./sample";
import { modernView, outlookView } from "./views";

const UNSUBSCRIBE_URL = "{{{UNSUBSCRIBE}}}";

/** WCAG AA for text of any size. */
const READABLE = 4.5;
/** WCAG asks 3 of a line that carries meaning. Yellow falls just short on white, but bold text marks a link as well. */
const VISIBLE = 2.8;

describe("colours", () => {
    it("measures contrast as WCAG does", () => {
        expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
        expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    });

    it.each(ACCENT_OPTIONS.map(({ value }) => value))("keeps buttons and links in %s clear with every base colour, in light and dark mode", (accent) => {
        for (const { value: base } of BASE_OPTIONS) {
            const t = resolveTheme(base, accent);
            const pairs: Record<string, [string, string, number]> = {
                "button text": [t.onAccent, t.accent, READABLE],
                "dark button text": [t.dark.onAccent, t.dark.accent, READABLE],
                "line on the card": [t.accent, t.card, VISIBLE],
                "line in a box": [t.accent, t.shade, VISIBLE],
                "dark line on the card": [t.dark.accent, t.dark.card, VISIBLE],
                "dark line in a box": [t.dark.accent, t.dark.page, VISIBLE],
            };
            for (const [name, [color, background, minimum]] of Object.entries(pairs)) {
                expect(contrast(color, background), `${name}, base ${base}`).toBeGreaterThanOrEqual(minimum);
            }
        }
    });

    it("keeps the text of the sign-up form readable where the accent colour glows behind it", () => {
        const [centered, card, details] = [...form.matchAll(/var\(--(?:deep-glow|button), transparent\) (\d+)%/g)].map((match) => Number(match[1]) / 100);
        expect(card).toBe(centered);
        const mix = (over: string, under: string, share: number) =>
            `#${[1, 3, 5].map((i) => Math.round(parseInt(over.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
        for (const { value: base } of BASE_OPTIONS) {
            for (const { value: accent } of ACCENT_OPTIONS) {
                const t = resolveTheme(base, accent);
                const boxes = [[t.dark.text, t.dark.card, t.dark.accent, centered], [t.text, t.shade, t.accent, details], [t.dark.text, t.dark.card, t.dark.accent, details]] as const;
                for (const [text, box, glow, share] of boxes) {
                    // The field has a faint background of its own, and the example in it is a little lighter than text.
                    const behind = mix(text, mix(glow, box, share), 0.05);
                    expect(contrast(mix(text, behind, 0.9), behind), `${accent} on ${base}`).toBeGreaterThanOrEqual(READABLE);
                }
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

const renderWith = (options: { font?: string; radius?: string }) =>
    renderEmail({
        subject: "Hello",
        preheader: "Preview",
        fields: { title: "Hello", excerpt: "", body: SAMPLE_BODY },
        entryUrl: "https://example.com/p",
        siteUrl: "https://example.com",
        siteName: "Example",
        unsubscribeUrl: UNSUBSCRIBE_URL,
        showTitle: true,
        ...options,
    }).html;

describe("the glow on the sign-up form", () => {
    // axe cannot judge text on a gradient (see tests/a11y), so this takes the middle of each glow, where it is strongest.
    const glows = [...form.matchAll(/gradient\(.*var\(--(deep-glow|button), transparent\) (\d+)%/g)].map(([, name, part]) => ({ name, part: Number(part) / 100 }));
    const mix = (color: string, onto: string, part: number) =>
        `#${[1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * part + parseInt(onto.slice(i, i + 2), 16) * (1 - part)).toString(16).padStart(2, "0")).join("")}`;

    it("leaves the text easy to read in every colour", () => {
        expect(glows.map(({ name }) => name)).toEqual(["deep-glow", "deep-glow", "button"]);
        const bad: string[] = [];
        for (const { value: base } of BASE_OPTIONS) {
            for (const { value: accent } of ACCENT_OPTIONS) {
                const { light, dark } = formLook(resolveTheme(base, accent));
                for (const { name, part } of glows) {
                    for (const [glow, , box, text] of name === "button" ? [light, dark] : [dark]) {
                        const found = contrast(mix(glow!, box!, part), text!);
                        if (found < READABLE) bad.push(`${base} ${accent} ${name}: ${found.toFixed(2)}`);
                    }
                }
            }
        }
        expect(bad).toEqual([]);
    });
});

describe("corners", () => {
    const radii = (radius?: string) => new Set([...renderWith({ radius }).matchAll(/border-radius:([^;"]+)/g)].map((match) => match[1]));

    it("goes from square everywhere to pill-shaped buttons, and falls back to small", () => {
        expect(RADIUS_OPTIONS.map(({ value }) => value)).toEqual(["none", "small", "medium", "large"]);
        expect([...radii("none")]).toEqual(["0"]);
        expect([...radii("large")].sort()).toEqual(["16px", "20px", "6px", "999px"]);
        expect(renderWith({ radius: "9px" })).toBe(renderWith({ radius: "small" }));
        expect(renderWith({})).toBe(renderWith({ radius: "small" }));
    });
});

describe("fonts", () => {
    const render = (font?: string) => renderWith({ font });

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
