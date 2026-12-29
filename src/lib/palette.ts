// Tailwind CSS v4 colours as hex, since email clients do not support oklch().

/** Reads a table with a name and its colours on each line, which takes half the space of writing them out as objects. */
const colours = (table: string): Record<string, string[]> =>
    Object.fromEntries(table.trim().split("\n").map((line) => line.trim().split(" ")).map(([name, ...rest]) => [name, rest.map((hex) => `#${hex}`)]));

/** Shades 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950. */
const BASES = colours(`
neutral fafafa f5f5f5 e5e5e5 d4d4d4 a1a1a1 737373 525252 404040 262626 171717 0a0a0a
stone fafaf9 f5f5f4 e7e5e4 d6d3d1 a6a09b 79716b 57534d 44403b 292524 1c1917 0c0a09
zinc fafafa f4f4f5 e4e4e7 d4d4d8 9f9fa9 71717b 52525c 3f3f46 27272a 18181b 09090b
mauve fafafa f3f1f3 e7e4e7 d7d0d7 a89ea9 79697b 594c5b 463947 2a212c 1d161e 0c090c
olive fbfbf9 f4f4f0 e8e8e3 d8d8d0 abab9c 7c7c67 5b5b4b 474739 2b2b22 1d1d16 0c0c09
mist f9fbfb f1f3f3 e3e7e8 d0d6d8 9ca8ab 67787c 4b585b 394447 22292b 161b1d 090b0c
taupe fbfaf9 f3f1f1 e8e4e3 d8d2d0 aba09c 7c6d67 5b4f4b 473c39 2b2422 1d1816 0c0a09
`);

/**
 * Shade 600 for light mode and 400 for dark mode. The accent only colours buttons and the lines under links, never text,
 * as some of these are too pale on white to read. tests/palette.test.ts checks them with every base colour.
 */
const ACCENTS = colours(`
red e7000b ff6467
orange f54900 ff8904
amber e17100 ffb900
yellow d08700 fdc700
lime 5ea500 9ae600
green 00a63e 05df72
emerald 009966 00d492
teal 009689 00d5be
cyan 0092b8 00d3f2
sky 0084d1 00bcff
blue 155dfc 51a2ff
indigo 4f39f6 7c86ff
violet 7f22fe a684ff
purple 9810fa c27aff
fuchsia c800de ed6aff
pink e60076 fb64b6
rose ec003f ff637e
slate 45556c 90a1b9
`);

/**
 * Fonts that readers already have, as Gmail, Yahoo and Outlook ignore any that an email brings along. `outlook` is for
 * classic Outlook, which needs a single name it knows.
 */
const FONTS: Record<string, { label: string; stack: string; outlook: string }> = {
    sans: {
        label: "Sans-serif",
        stack: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif",
        outlook: "Arial,sans-serif",
    },
    serif: { label: "Serif", stack: "Georgia,'Times New Roman',serif", outlook: "Georgia,serif" },
};

/**
 * How round the corners are. A button at 999px has fully round ends, whatever its height. Tables are only ever slightly
 * round, as more would cut into the text in their corners. Classic Outlook draws everything square.
 */
const RADII: Record<string, { label: string; button: string; box: string; image: string; icon: string; table: string; card: string }> = {
    none: { label: "None", button: "0", box: "0", image: "0", icon: "0", table: "0", card: "0" },
    small: { label: "Small", button: "6px", box: "6px", image: "4px", icon: "4px", table: "6px", card: "8px" },
    medium: { label: "Medium", button: "10px", box: "10px", image: "10px", icon: "7px", table: "6px", card: "14px" },
    large: { label: "Large", button: "999px", box: "16px", image: "16px", icon: "10px", table: "6px", card: "20px" },
};

export const DEFAULT_BASE = "zinc";
export const DEFAULT_ACCENT = "blue";
export const DEFAULT_FONT = "sans";
export const DEFAULT_RADIUS = "small";

const named = (all: object) => Object.keys(all).map((value) => ({ label: value.charAt(0).toUpperCase() + value.slice(1), value }));
const labelled = (all: Record<string, { label: string }>) => Object.entries(all).map(([value, { label }]) => ({ label, value }));
export const BASE_OPTIONS = named(BASES);
export const ACCENT_OPTIONS = named(ACCENTS);
export const FONT_OPTIONS = labelled(FONTS);
export const RADIUS_OPTIONS = labelled(RADII);

/** The font itself, for showing what a name in the list looks like. */
export const fontStack = (font: string) => FONTS[isFont(font) ? font : DEFAULT_FONT].stack;

export const isBaseColor = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(BASES, value);
export const isAccentColor = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(ACCENTS, value);
export const isFont = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(FONTS, value);
export const isRadius = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(RADII, value);

export interface Theme {
    /** Style declaration for the chosen font. */
    font: string;
    outlookFont: string;
    /** Corner radius of each part. An icon is small, so the radius of other images would turn it into a circle. */
    radius: { button: string; box: string; image: string; icon: string; table: string; card: string };
    page: string;
    card: string;
    /** Background of boxes and table headers inside the card. */
    shade: string;
    text: string;
    head: string;
    muted: string;
    quote: string;
    quoteBorder: string;
    rule: string;
    /** Buttons, and the lines under links. */
    accent: string;
    /** Text on the accent colour. */
    onAccent: string;
    dark: { page: string; card: string; text: string; head: string; muted: string; rule: string; accent: string; onAccent: string };
}

function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const s = parseInt(hex.slice(i, i + 2), 16) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** From 1 (the same) to 21 (black on white). WCAG asks for at least 4.5 for text. */
export function contrast(a: string, b: string): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (light + 0.05) / (dark + 0.05);
}

/** What the sign-up form on the website takes from the design. A copy of the form may be older than the plugin, so only ever add to this. */
export interface FormLook {
    /** The button and its text, then the background, text and border of the card, on a light and on a dark page. */
    light: string[];
    dark: string[];
    radius: string;
}
export const formLook = ({ accent, onAccent, shade, text, rule, dark, radius }: Theme): FormLook => ({
    light: [accent, onAccent, shade, text, rule],
    dark: [dark.accent, dark.onAccent, dark.card, dark.text, dark.rule],
    radius: radius.button,
});

/** Unknown names fall back to the defaults. */
export function resolveTheme(base?: string, accent?: string, font?: string, radius?: string): Theme {
    const s = BASES[isBaseColor(base) ? base : DEFAULT_BASE] as string[];
    const [light, dark] = ACCENTS[isAccentColor(accent) ? accent : DEFAULT_ACCENT] as [string, string];
    const f = FONTS[isFont(font) ? font : DEFAULT_FONT];
    return {
        font: `font-family:${f.stack};`,
        outlookFont: f.outlook,
        radius: RADII[isRadius(radius) ? radius : DEFAULT_RADIUS],
        page: s[1],
        card: "#ffffff",
        shade: s[0],
        text: s[8],
        head: s[9],
        muted: s[6],
        quote: s[6],
        quoteBorder: s[3],
        rule: s[2],
        accent: light,
        onAccent: contrast(light, "#ffffff") >= 4.5 ? "#ffffff" : s[10],
        dark: { page: s[10], card: s[9], text: s[2], head: s[0], muted: s[4], rule: s[7], accent: dark, onAccent: s[10] },
    };
}

