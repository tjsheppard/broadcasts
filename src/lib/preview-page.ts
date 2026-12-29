import type { PluginContext } from "emdash/plugin";
import type { Settings } from "./types.js";

/**
 * The plugin versions that changed examples/email-preview.astro, oldest first. Site owners keep their own copy of that page,
 * which says the version it is from when it asks for an email. That is only for telling whether replacing the page is the
 * one step left of an update. People only see the version of the plugin.
 *
 * A change to the page needs an entry here with the version it will be released in, and the same version in the page. That
 * is always a version that ends in .0, so a smaller update never has a step left. tests/preview-page.test.ts checks this.
 */
const PAGE_CHANGES: Array<{ version: string; change: string }> = [
    { version: "0.27.0", change: "The first page for Broadcasts." },
    { version: "0.29.0", change: "It now holds the sample email and draws your design in the Appearance tab." },
];

/** The plugin version that last changed the page. */
export const PAGE_VERSION = PAGE_CHANGES[PAGE_CHANGES.length - 1].version;

/** The address the guide uses. */
export const PAGE_PATH = "/email-preview";

/** What clears the message once a newer page is deployed. */
export const AFTER_DEPLOY = "Once it is deployed, reload this page and press Check again.";

const REPO = "https://github.com/tjsheppard/broadcasts";

/** The guide of the installed version, so it cannot change after the plugin is installed. */
export const previewGuideUrl = (ctx: PluginContext) =>
    `${REPO}/blob/${encodeURIComponent(`broadcasts@${ctx.plugin.version}`)}/examples/email-preview.md`;

/** The same for the sign-up form. */
export const signUpGuideUrl = (ctx: PluginContext) => previewGuideUrl(ctx).replace("email-preview.md", "sign-up/README.md");

/** A part of the README of the installed version. */
export const readmeUrl = (ctx: PluginContext, part: string) => `${REPO}/blob/${encodeURIComponent(`broadcasts@${ctx.plugin.version}`)}/README.md#${part}`;

/** The plugin version a copy of the page says it is from, or empty when it says none. */
export function pageVersion(value: unknown): string {
    const said = String(value ?? "");
    return /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(said) ? said : "";
}

/** Whether version `a` came before version `b`. */
export function isOlder(a: string, b: string): boolean {
    const [left, right] = [a, b].map((version) => version.split(".").map(Number));
    const different = left.findIndex((part, i) => part !== right[i]);
    return different >= 0 && left[different] < right[different];
}

export interface PageUpdate {
    title: string;
    text: string;
    /** For the AI assistant of the site owner, which can open the site's project. */
    prompt: string;
    /** Steps for doing it by hand. */
    guide: string;
}

/** The step that is left of an update for an administrator whose copy of the page is old, or null when it is not, or was never opened. */
export function pageUpdate(ctx: PluginContext, settings: Settings): PageUpdate | null {
    const version = settings.previewPageVersion;
    if (!version || !isOlder(version, PAGE_VERSION)) return null;
    const changes = PAGE_CHANGES.filter((item) => isOlder(version, item.version)).map((item) => item.change);
    const guide = previewGuideUrl(ctx);
    return {
        title: `Version ${ctx.plugin.version}: one step left`,
        text: `Use your AI assistant to complete the installation of the latest update, which replaces the email preview page of your site. Until then, previews do not work, but your emails go out as usual. New on the page: ${changes.join(" ")}`,
        prompt: `Update the email preview page (${settings.previewPath || "email-preview.astro"}) for the Broadcasts plugin in this EmDash site, following the rules under "For AI assistants" in ${guide}`,
        guide: `${guide}#update-the-page`,
    };
}
