import { expect, it } from "vitest";
import page from "../examples/email-preview.astro?raw";
import guide from "../examples/README.md?raw";
import block from "../examples/sign-up/sign-up.ts?raw";
import form from "../examples/sign-up/SignUp.astro?raw";
import manifest from "../package.json?raw";
import { isOlder, PAGE_VERSION } from "../src/lib/preview-page";

async function sha256(text: string): Promise<string> {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The files of PAGE_VERSION that site owners copy. They only hear about a change to one of them when that version goes up. */
const FILES_HASH = "14d90de7948fec9ad959cc5a0464b0f5cb898826bfdd4700191197f56a4ab724";

it("names the plugin version that last changed a file site owners copy", async () => {
    expect(page).toContain(`const PAGE_VERSION = "${PAGE_VERSION}";`);
    expect(
        await sha256(page + form + block),
        "A file that site owners copy changed. Unless PAGE_VERSION is not released yet, set it to the version of the next release in the page, in src/lib/preview-page.ts and in the guide. Then update FILES_HASH.",
    ).toBe(FILES_HASH);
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
    for (const part of ["Set it up yourself", "Update it yourself", "For AI assistants"]) expect(guide).toContain(`\n## ${part}\n`);
    // One guide has the rules for all of them.
    for (const file of ["email-preview.astro", "sign-up/SignUp.astro", "sign-up/sign-up.ts"]) expect(guide).toContain(`](${file}) | `);
    expect(guide).toMatch(new RegExp(`\\n\\| ${PAGE_VERSION} \\|`));
});
