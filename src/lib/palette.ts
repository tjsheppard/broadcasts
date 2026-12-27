// Tailwind CSS v4 colours as hex, since email clients do not support oklch().

/** Shades 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950. */
type Scale = readonly [string, string, string, string, string, string, string, string, string, string, string];

const BASES: Record<string, { label: string; scale: Scale }> = {
    neutral: { label: "Neutral", scale: ["#fafafa", "#f5f5f5", "#e5e5e5", "#d4d4d4", "#a1a1a1", "#737373", "#525252", "#404040", "#262626", "#171717", "#0a0a0a"] },
    stone: { label: "Stone", scale: ["#fafaf9", "#f5f5f4", "#e7e5e4", "#d6d3d1", "#a6a09b", "#79716b", "#57534d", "#44403b", "#292524", "#1c1917", "#0c0a09"] },
    zinc: { label: "Zinc", scale: ["#fafafa", "#f4f4f5", "#e4e4e7", "#d4d4d8", "#9f9fa9", "#71717b", "#52525c", "#3f3f46", "#27272a", "#18181b", "#09090b"] },
    mauve: { label: "Mauve", scale: ["#fafafa", "#f3f1f3", "#e7e4e7", "#d7d0d7", "#a89ea9", "#79697b", "#594c5b", "#463947", "#2a212c", "#1d161e", "#0c090c"] },
    olive: { label: "Olive", scale: ["#fbfbf9", "#f4f4f0", "#e8e8e3", "#d8d8d0", "#abab9c", "#7c7c67", "#5b5b4b", "#474739", "#2b2b22", "#1d1d16", "#0c0c09"] },
    mist: { label: "Mist", scale: ["#f9fbfb", "#f1f3f3", "#e3e7e8", "#d0d6d8", "#9ca8ab", "#67787c", "#4b585b", "#394447", "#22292b", "#161b1d", "#090b0c"] },
    taupe: { label: "Taupe", scale: ["#fbfaf9", "#f3f1f1", "#e8e4e3", "#d8d2d0", "#aba09c", "#7c6d67", "#5b4f4b", "#473c39", "#2b2422", "#1d1816", "#0c0a09"] },
};

/**
 * Each part uses the brightest Tailwind shade that stays readable, at a contrast of at least 4.5:1 with every base colour:
 * `link` is shade 600 or 700, on white and on shaded boxes; `dark` is shade 400, for links in dark mode; `button` is
 * shade 600 or 700 under white text, or for the pale colours 400 under dark text. tests/palette.test.ts checks them all.
 */
const ACCENTS: Record<string, { label: string; link: string; dark: string; button: string }> = {
    red: { label: "Red", link: "#e7000b", dark: "#ff6467", button: "#e7000b" },
    orange: { label: "Orange", link: "#ca3500", dark: "#ff8904", button: "#ca3500" },
    amber: { label: "Amber", link: "#bb4d00", dark: "#ffb900", button: "#ffb900" },
    yellow: { label: "Yellow", link: "#a65f00", dark: "#fdc700", button: "#fdc700" },
    lime: { label: "Lime", link: "#497d00", dark: "#9ae600", button: "#9ae600" },
    green: { label: "Green", link: "#008236", dark: "#05df72", button: "#008236" },
    emerald: { label: "Emerald", link: "#007a55", dark: "#00d492", button: "#007a55" },
    teal: { label: "Teal", link: "#00786f", dark: "#00d5be", button: "#00786f" },
    cyan: { label: "Cyan", link: "#007595", dark: "#00d3f2", button: "#007595" },
    sky: { label: "Sky", link: "#0069a8", dark: "#00bcff", button: "#0069a8" },
    blue: { label: "Blue", link: "#155dfc", dark: "#51a2ff", button: "#155dfc" },
    indigo: { label: "Indigo", link: "#4f39f6", dark: "#7c86ff", button: "#4f39f6" },
    violet: { label: "Violet", link: "#7f22fe", dark: "#a684ff", button: "#7f22fe" },
    purple: { label: "Purple", link: "#9810fa", dark: "#c27aff", button: "#9810fa" },
    fuchsia: { label: "Fuchsia", link: "#a800b7", dark: "#ed6aff", button: "#c800de" },
    pink: { label: "Pink", link: "#c6005c", dark: "#fb64b6", button: "#e60076" },
    rose: { label: "Rose", link: "#c70036", dark: "#ff637e", button: "#ec003f" },
    slate: { label: "Slate", link: "#45556c", dark: "#90a1b9", button: "#45556c" },
};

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

export const DEFAULT_BASE = "zinc";
export const DEFAULT_ACCENT = "blue";
export const DEFAULT_FONT = "sans";

export const BASE_OPTIONS = Object.entries(BASES).map(([value, { label }]) => ({ label, value }));
export const ACCENT_OPTIONS = Object.entries(ACCENTS).map(([value, { label }]) => ({ label, value }));
export const FONT_OPTIONS = Object.entries(FONTS).map(([value, { label }]) => ({ label, value }));

/** A name in the branding form, and the colours to show next to it. */
export interface Swatch {
    label: string;
    colors: string[];
}

/** The palest and darkest shades look the same in every base colour, so these leave them out. */
export const BASE_SWATCHES: Swatch[] = Object.values(BASES).map(({ label, scale }) => ({
    label,
    colors: [scale[2], scale[4], scale[5], scale[6], scale[8]],
}));
export const ACCENT_SWATCHES: Swatch[] = Object.values(ACCENTS).map(({ label, link, button, dark }) => ({
    label,
    colors: [link, button, dark],
}));

export const isBaseColor = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(BASES, value);
export const isAccentColor = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(ACCENTS, value);
export const isFont = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(FONTS, value);

export interface Theme {
    /** Style declaration for the chosen font. */
    font: string;
    outlookFont: string;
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
    /** Links, and the outline of outlined buttons. */
    accent: string;
    button: string;
    /** Text colour of buttons. */
    onButton: string;
    dark: { page: string; card: string; text: string; head: string; muted: string; rule: string; accent: string };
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

/** Unknown names (for example a value from an older version) fall back to the defaults. */
export function resolveTheme(base?: string, accent?: string, font?: string): Theme {
    const s = BASES[isBaseColor(base) ? base : DEFAULT_BASE].scale;
    const a = ACCENTS[isAccentColor(accent) ? accent : DEFAULT_ACCENT];
    const f = FONTS[isFont(font) ? font : DEFAULT_FONT];
    return {
        font: `font-family:${f.stack};`,
        outlookFont: f.outlook,
        page: s[1],
        card: "#ffffff",
        shade: s[0],
        text: s[8],
        head: s[9],
        muted: s[6],
        quote: s[6],
        quoteBorder: s[3],
        rule: s[2],
        accent: a.link,
        button: a.button,
        onButton: contrast(a.button, "#ffffff") >= 4.5 ? "#ffffff" : s[9],
        dark: { page: s[10], card: s[9], text: s[2], head: s[0], muted: s[4], rule: s[7], accent: a.dark },
    };
}
