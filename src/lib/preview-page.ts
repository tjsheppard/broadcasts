import type { PluginContext } from "emdash/plugin";
import type { Settings } from "./types.js";

/**
 * What each version of examples/email-preview.astro added. Site owners keep their own copy of that page, which says its
 * version when it asks for an email. The highest version here is the one this plugin ships with, so a change to the page
 * needs an entry here and the same number in the page. tests/preview-page.test.ts checks that. The first version did not
 * say its number yet.
 */
const PAGE_CHANGES: Record<number, string> = {
    2: "A cleaner design, with every colour, font and corner shown next to its name. The page also tells you when there is a newer version of it.",
    3: "Choose your logo and icon from the media library, and save them with your colours, font and corners without going back to the settings.",
    4: "A button that sends the email you are looking at to your own address, so you can see it in your inbox.",
};

export const PAGE_VERSION = Math.max(...Object.keys(PAGE_CHANGES).map(Number));

const REPO = "https://github.com/tjsheppard/resend-broadcasts";

/** The guide of the installed version, so it cannot change after the plugin is installed. */
export const previewGuideUrl = (ctx: PluginContext) =>
    `${REPO}/blob/${encodeURIComponent(`resend-broadcasts@${ctx.plugin.version}`)}/examples/email-preview.md`;

/** The version a page says it is. */
export function pageVersion(value: unknown): number {
    const version = Number(value);
    return Number.isInteger(version) && version > 0 && version < 10_000 ? version : 1;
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
    if (version === 0 || version >= PAGE_VERSION) return null;
    const changes = Object.entries(PAGE_CHANGES)
        .filter(([number]) => Number(number) > version)
        .map(([, change]) => change);
    const guide = previewGuideUrl(ctx);
    return {
        title: "Your email preview page has an update",
        text: `This site has version ${version} of the page. Version ${PAGE_VERSION} came with your plugin. New: ${changes.join(" ")}`,
        prompt: `Update the email preview page (${settings.previewPath || "email-preview.astro"}) for the Resend Broadcasts plugin in this EmDash site to version ${PAGE_VERSION}, following "Update the page" in ${guide}`,
        guide: `${guide}#update-the-page`,
    };
}
