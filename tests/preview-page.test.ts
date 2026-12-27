import { expect, it } from "vitest";
import page from "../examples/email-preview.astro?raw";
import guide from "../examples/email-preview.md?raw";
import { PAGE_VERSION } from "../src/lib/preview-page";

async function sha256(text: string): Promise<string> {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The page this version number stands for. Site owners only hear about a change to the page when the number goes up. */
const PAGE_HASH = "1f594f52c15d4008e761a1bce957a5f5ab8e0b1669be7b8c49a2e6d305906c27";

it("gives the preview page a new version number whenever it changes", async () => {
    expect(page).toContain(`const PAGE_VERSION = ${PAGE_VERSION};`);
    expect(
        await sha256(page),
        "The page changed. If the last release came with this version number, raise it in the page, in src/lib/preview-page.ts and in the guide. Then update PAGE_HASH.",
    ).toBe(PAGE_HASH);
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
