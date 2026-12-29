import type { PluginContext } from "emdash/plugin";
import type { Settings } from "./types.js";

/**
 * The plugin version that last changed a file site owners copy: examples/email-preview.astro and the two in examples/sign-up.
 * The page says the version it is from when it asks for an email, and stands for all of them, as they are always added and
 * replaced together. That is only for telling whether an update has one step left. People only see the version of the plugin.
 *
 * A change to any of them needs the version it will be released in here and in the page, and a row in examples/README.md.
 * That is always a version that ends in .0, so a smaller update never has a step left. tests/preview-page.test.ts checks this.
 */
export const PAGE_VERSION = "0.30.0";
/** What that version changed. */
const PAGE_CHANGE = "Broadcasts knows the tagline of your site, for the footer of your emails, and whether the sign-up form is there. Its block is now called Email sign-up.";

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
    return {
        title: `Version ${ctx.plugin.version}: one step left`,
        text: `The files that Broadcasts has in your site need replacing. Until then, your emails go out as usual, but previews may not work. What is new: ${PAGE_CHANGE}`,
        prompt: setupPrompt(ctx),
        guide: `${setupGuideUrl(ctx)}#update-it-yourself`,
    };
}
