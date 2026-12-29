import type { PluginContext } from "emdash/plugin";
import type { Settings } from "./types.js";

/**
 * The plugin versions that changed a file site owners copy, oldest first: examples/email-preview.astro and the two in
 * examples/sign-up. The page says the version it is from when it asks for an email, and stands for all of them, as they are
 * always added and replaced together. That is only for telling whether an update has one step left. People only see the
 * version of the plugin.
 *
 * A change to any of them needs an entry here with the version it will be released in, and the same version in the page. That
 * is always a version that ends in .0, so a smaller update never has a step left. tests/preview-page.test.ts checks this.
 */
const PAGE_CHANGES: Array<{ version: string; change: string }> = [
    { version: "0.27.0", change: "The first page for Broadcasts." },
    { version: "0.29.0", change: "The preview page holds the sample email and draws your design in the Appearance tab, and there is a sign-up form for your visitors." },
];

/** The plugin version that last changed the page. */
export const PAGE_VERSION = PAGE_CHANGES[PAGE_CHANGES.length - 1].version;

/** The address the guide uses. */
export const PAGE_PATH = "/email-preview";

const REPO = "https://github.com/tjsheppard/broadcasts";

/** A file of the installed version, so it cannot change after the plugin is installed. */
const fileUrl = (ctx: PluginContext, file: string) => `${REPO}/blob/${encodeURIComponent(`broadcasts@${ctx.plugin.version}`)}/${file}`;

/** The one guide for everything that Broadcasts adds to a site. */
export const setupGuideUrl = (ctx: PluginContext) => fileUrl(ctx, "examples/README.md");
export const signUpGuideUrl = (ctx: PluginContext) => fileUrl(ctx, "examples/sign-up/README.md");

/** A part of the README of the installed version. */
export const readmeUrl = (ctx: PluginContext, part: string) => fileUrl(ctx, `README.md#${part}`);

/**
 * The only thing people ever copy into their AI assistant. It is the same for a first set-up and for an update, as the rules
 * in the guide add what is missing and replace what is old.
 */
export const setupPrompt = (ctx: PluginContext) =>
    `Finish setting up the Broadcasts plugin in this EmDash site, following the rules under "For AI assistants" in ${setupGuideUrl(ctx)}`;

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
    return {
        title: `Version ${ctx.plugin.version}: one step left`,
        text: `The files that Broadcasts has in your site need replacing. Until then, previews do not work, but your emails go out as usual. What is new: ${changes.join(" ")}`,
        prompt: setupPrompt(ctx),
        guide: `${setupGuideUrl(ctx)}#update-it-yourself`,
    };
}
