import { expect, it } from "vitest";
import page from "../examples/email-preview.astro?raw";
import guide from "../examples/email-preview.md?raw";
import manifest from "../package.json?raw";
import { isOlder, PAGE_VERSION } from "../src/lib/preview-page";

async function sha256(text: string): Promise<string> {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The page of PAGE_VERSION. Site owners only hear about a change to the page when that version goes up. */
const PAGE_HASH = "765021e2aae1f34d5430d5a471d5609fa190d60ae64b1428abfb444a32937633";

it("names the plugin version that last changed the preview page", async () => {
    expect(page).toContain(`const PAGE_VERSION = "${PAGE_VERSION}";`);
    expect(
        await sha256(page),
        "The page changed. Unless PAGE_VERSION is not released yet, set it to the version of the next release in the page, in src/lib/preview-page.ts and in the guide. Then update PAGE_HASH.",
    ).toBe(PAGE_HASH);
    expect(isOlder(JSON.parse(manifest).version, PAGE_VERSION), "PAGE_VERSION is higher than the version of the plugin.").toBe(false);
    expect(PAGE_VERSION, "Only a version that ends in .0 can have a step left.").toMatch(/\.0$/);
});

it("keeps the page out of search engines", () => {
    expect(page).toContain('<meta name="robots" content="noindex, nofollow, noarchive" />');
    expect(page).toContain('headers.set("X-Robots-Tag", "noindex, nofollow, noarchive")');
    // Only a page made for each request can send headers.
    expect(page).toContain("export const prerender = false;");
});

it("has the steps the update message links to", () => {
    expect(guide).toContain("\n## Update the page\n");
    expect(guide).toMatch(new RegExp(`\\n\\| ${PAGE_VERSION} \\|`));
});
