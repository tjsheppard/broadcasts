import type { PluginContext } from "emdash/plugin";
import type { Settings } from "./types.js";

/** Before it had a version number, the page did not say which one it was. */
export const FIRST_PAGE = "0.8.0";

/**
 * The plugin versions that changed examples/email-preview.astro, oldest first. Site owners keep their own copy of that page,
 * which says the version it is from when it asks for an email. A change to the page needs an entry here with the version it
 * will be released in, and the same version in the page. tests/preview-page.test.ts checks that.
 */
const PAGE_CHANGES: Array<{ version: string; change: string }> = [
    { version: "0.9.0", change: "A cleaner design, with every colour, font and corner shown next to its name. The page also tells you when there is a newer version of it." },
    { version: "0.12.0", change: "Choose your logo and icon from the media library, and save them with your colours, font and corners without going back to the settings." },
    { version: "0.14.0", change: "A button that sends the email you are looking at to your own address, so you can see it in your inbox." },
    { version: "0.15.0", change: "A field for your footer message, which is no longer in the settings, and your media folders when you choose a logo or icon." },
    { version: "0.16.0", change: "The version of the plugin in the corner, with links to its page and GitHub, and for reporting a problem." },
    { version: "0.18.0", change: "The buttons to save and to send yourself the email are at the top of the page, always in sight." },
    { version: "0.18.1", change: "The switches for desktop, mobile, light and dark float above the email and stay in view as you scroll, and the top of the page has the name of the plugin and says what the page is for." },
    { version: "0.20.0", change: "A way back to EmDash at the top, a Discard button when you have changes, and one place in the corner that says whether the plugin and this page are up to date." },
];

/** The plugin version that last changed the page. */
export const PAGE_VERSION = PAGE_CHANGES[PAGE_CHANGES.length - 1].version;

/** Copies of the page made up to 0.14.0 count from 1 instead of naming the plugin version. */
const OLD_NUMBERS = [FIRST_PAGE, "0.9.0", "0.12.0", "0.14.0"];

const REPO = "https://github.com/tjsheppard/resend-broadcasts";
const LISTING = "https://plugins.emdashcms.com/plugins/@shepp.dev/resend-broadcasts";

/** The guide of the installed version, so it cannot change after the plugin is installed. */
export const previewGuideUrl = (ctx: PluginContext) =>
    `${REPO}/blob/${encodeURIComponent(`resend-broadcasts@${ctx.plugin.version}`)}/examples/email-preview.md`;

/** The plugin version a copy of the page is from, going by what it says about itself. */
export function pageVersion(value: unknown): string {
    const said = String(value ?? "");
    return /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(said) ? said : (OLD_NUMBERS[Number(said) - 1] ?? FIRST_PAGE);
}

/** Whether version `a` came before version `b`. */
export function isOlder(a: string, b: string): boolean {
    const [left, right] = [a, b].map((version) => version.split(".").map(Number));
    const different = left.findIndex((part, i) => part !== right[i]);
    return different >= 0 && left[different] < right[different];
}

export interface About {
    name: string;
    /** The address of a square picture, also as `data:`. The page shows it next to the name once there is one. */
    logo?: string;
    version: string;
    /** The version of the newest page, or empty when the reader's copy is that one. */
    newerPage: string;
    page: string;
    code: string;
    report: string;
    /** For pages from before 0.18.1, which list the links by name. */
    links: Array<{ label: string; url: string }>;
}

/** The installed version and where to read more. A report starts with both versions filled in, and nothing about the site. */
export function about(ctx: PluginContext, page: string): About {
    const { version } = ctx.plugin;
    const body = new URLSearchParams({ body: `What went wrong?\n\n\n\nPlugin version: ${version}\nPreview page version: ${page}` });
    const report = `${REPO}/issues/new?${body}`;
    return {
        name: "Resend Broadcasts",
        version,
        newerPage: isOlder(page, PAGE_VERSION) ? PAGE_VERSION : "",
        page: LISTING,
        code: REPO,
        report,
        links: [
            { label: "Plugin page", url: LISTING },
            { label: "GitHub", url: REPO },
            { label: "Report a problem", url: report },
        ],
    };
}

export interface PageUpdate {
    title: string;
    text: string;
    /** For an AI assistant that can open the site's project. */
    prompt: string;
    /** Steps for doing it by hand. */
    guide: string;
}

/** What to tell an administrator whose copy of the page is old, or null when it is not, or was never opened. */
export function pageUpdate(ctx: PluginContext, settings: Settings): PageUpdate | null {
    const version = settings.previewPageVersion;
    if (!version || !isOlder(version, PAGE_VERSION)) return null;
    const changes = PAGE_CHANGES.filter((item) => isOlder(version, item.version)).map((item) => item.change);
    const guide = previewGuideUrl(ctx);
    return {
        title: "Your email preview page has an update",
        text: `Your copy of the page is from version ${version} of the plugin. A newer one came with ${PAGE_VERSION}. New: ${changes.join(" ")}`,
        prompt: `Update the email preview page (${settings.previewPath || "email-preview.astro"}) for the Resend Broadcasts plugin in this EmDash site to the one from version ${PAGE_VERSION} of the plugin, following "Update the page" in ${guide}`,
        guide: `${guide}#update-the-page`,
    };
}
