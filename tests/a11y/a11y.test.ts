import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ACCENT_OPTIONS, BASE_OPTIONS, FONT_OPTIONS, RADIUS_OPTIONS, formLook, resolveTheme } from "../../src/lib/palette";
import { renderEmail } from "../../src/lib/render";
import { SAMPLE_BODY } from "../sample";

/**
 * Opens what site owners copy, and an email, in a real browser and has axe look for what WCAG 2.2 A and AA ask for. The lint
 * only reads the code. This also sees colours, and what the scripts change, such as messages. Neither can tell whether it makes
 * sense to someone with a screen reader.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SITE = "http://website.test";
const path = (name: string) => new URL(name, import.meta.url).pathname;

let browser: Browser;
beforeAll(async () => {
	for (const name of ["SignUp.astro", "sign-up.ts"]) cpSync(path(`../../examples/sign-up/${name}`), path(`site/src/broadcasts/${name}`));
	// There is no server here, so the page is made once.
	const preview = readFileSync(path("../../examples/email-preview.astro"), "utf8");
	writeFileSync(path("site/src/pages/email-preview.astro"), preview.replace("export const prerender = false", "export const prerender = true"));
	rmSync(path("site/dist"), { recursive: true, force: true });
	execFileSync(path("../../node_modules/.bin/astro"), ["build", "--root", path("site")], { env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" }, stdio: "pipe" });
	browser = await chromium.launch();
});
afterAll(() => browser?.close());
afterEach(async () => {
	for (const context of browser.contexts()) await context.close();
});

type Look = { base?: string; accent?: string };
type Mode = "light" | "dark";
const WIDE = 1280;
const NARROW = 390;

const LISTS = [{ value: "posts", label: "Blog" }, { value: "events", label: "Events" }];
const FORMS = [{ id: "default", name: "Newsletter", layout: "card", topics: [] }, { id: "events", name: "Events", layout: "inline", topics: ["events"] }];
const emailOf = ({ base, accent }: Look) =>
	renderEmail({
		subject: "Hello",
		preheader: "",
		fields: { title: "Hello", excerpt: "A first look", body: SAMPLE_BODY },
		entryUrl: `${SITE}/posts/hello`,
		siteUrl: SITE,
		siteName: "A website",
		unsubscribeUrl: `${SITE}/unsubscribe`,
		baseColor: base,
		accentColor: accent,
	}).html;

/** What the plugin answers. */
function answer(route: string, look: Look, more: Record<string, unknown>): unknown {
	if (route in more) return more[route];
	const form = { ...formLook(resolveTheme(look.base, look.accent)), words: {}, forms: FORMS };
	if (route === "sign-up/form") return { lists: LISTS, siteKey: "key", privacyUrl: "/privacy", ...form };
	if (route !== "preview") return {};
	const colors = (theme: ReturnType<typeof resolveTheme>) => [theme.accent, theme.dark.accent];
	const choice = (name: string, label: string, value: string, options: unknown) => ({ name, label, value, saved: value, options });
	return {
		title: "Test",
		description: "",
		note: "",
		from: "News <news@example.com>",
		html: emailOf(look),
		images: [{ name: "logo", value: "", saved: "", copy: null, file: null }, { name: "icon", value: "", saved: "", copy: null, file: null }],
		choices: [
			choice("base", "Base colour", "zinc", BASE_OPTIONS.map((option) => ({ ...option, colors: colors(resolveTheme(option.value)) }))),
			choice("accent", "Accent colour", "blue", ACCENT_OPTIONS.map((option) => ({ ...option, colors: colors(resolveTheme(undefined, option.value)) }))),
			choice("font", "Font", "sans", FONT_OPTIONS),
			choice("radius", "Corner radius", "small", RADIUS_OPTIONS),
		],
		form,
		sendTo: "someone@example.com",
	};
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const TURNSTILE = `window.turnstile = { render: (element, options) => (setTimeout(() => options.callback("token")), "1"), remove() {} };`;

/** Opens a page of the website. Nothing leaves this computer. */
async function open(address: string, { mode = "light" as Mode, width = WIDE, look = {} as Look, answers = {} as Record<string, unknown> } = {}): Promise<Page> {
	const context = await browser.newContext({ colorScheme: mode, viewport: { width, height: 900 }, reducedMotion: "reduce" });
	await context.route("**/*", async (route) => {
		const { hostname, pathname } = new URL(route.request().url());
		if (hostname === "challenges.cloudflare.com") return route.fulfill({ contentType: "text/javascript", body: TURNSTILE });
		const [, asked] = /^\/_emdash\/api\/plugins\/[^/]+\/(.+)$/.exec(pathname) ?? [];
		if (asked) return route.fulfill({ json: { data: answer(asked, look, answers) } });
		const file = path(`site/dist${extname(pathname) ? pathname : `${pathname.replace(/\/$/, "")}/index.html`}`);
		if (hostname !== "website.test" || !existsSync(file)) return route.fulfill({ status: 404, body: "" });
		return route.fulfill({ contentType: TYPES[extname(file)], body: readFileSync(file) });
	});
	const page = await context.newPage();
	await page.goto(SITE + address);
	return page;
}

/** What is wrong, as lines that say where. The frames are looked at on their own, as they cannot run scripts. */
async function problems(page: Page): Promise<string[]> {
	const { violations } = await new AxeBuilder({ page }).options({ iframes: false }).withTags(TAGS).analyze();
	return violations.flatMap(({ id, help, nodes }) => nodes.map(({ target, failureSummary }) => `${id}: ${help}\n  ${target.join(" ")}\n  ${failureSummary?.split("\n").slice(1).join(" ").trim()}`));
}

const modes: Mode[] = ["light", "dark"];
const everywhere = modes.flatMap((mode) => [WIDE, NARROW].map((width) => ({ mode, width })));

describe("the sign-up form", () => {
	const openForms = async (options?: Parameters<typeof open>[1], hash = "") => {
		const page = await open(`/${hash}`, options);
		await page.locator("broadcasts-sign-up[data-state=open], broadcasts-sign-up[data-state=confirm]").nth(5).waitFor();
		return page;
	};

	it.each(everywhere)("has six designs in $mode mode at $width pixels", async (options) => {
		expect(await problems(await openForms(options))).toEqual([]);
	});

	it.each(modes)("can be read in every colour in %s mode", async (mode) => {
		const looks = [...ACCENT_OPTIONS.map(({ value }) => ({ accent: value })), ...BASE_OPTIONS.map(({ value }) => ({ base: value }))];
		for (const look of looks) {
			const page = await openForms({ mode, look });
			// The button is only in its own colours once something is chosen.
			for (const box of await page.locator("input[name=lists]").all()) await box.check();
			expect(await problems(page), JSON.stringify(look)).toEqual([]);
			await page.context().close();
		}
	});

	it.each(everywhere)("says what is wrong, and that it is sent, in $mode mode at $width pixels", async (options) => {
		const page = await openForms(options);
		const forms = await page.locator("broadcasts-sign-up").all();
		// It only looks off, so that it can say what is missing.
		for (const form of forms) await form.locator("[data-part=submit]").click({ force: true });
		expect(await forms[0].locator("[data-part=status]").textContent()).toBe("Choose at least one.");
		expect(await problems(page)).toEqual([]);
		for (const form of forms) {
			await form.locator("input[name=lists]").first().check();
			await form.locator("[data-part=submit]").click();
		}
		expect(await forms[0].locator("[data-part=status]").textContent()).toContain("Enter your email address");
		expect(await problems(page)).toEqual([]);
		for (const form of forms) {
			await form.locator("input[type=email]").fill("visitor@example.org");
			await form.locator("[data-part=submit]").click();
			await form.locator("[data-part=status]", { hasText: "Check your inbox" }).waitFor();
		}
		expect(await problems(page)).toEqual([]);
	});

	it.each(modes)("names a single topic, and confirms, in %s mode", async (mode) => {
		const lists = [LISTS[0]];
		const setup = answer("sign-up/form", {}, {}) as object;
		const page = await openForms({ mode, answers: { "sign-up/form": { ...setup, lists } } }, "#broadcasts=eyJlbWFpbCI6ImFAYi5jIn0.x");
		expect(await problems(page)).toEqual([]);
		await page.locator("[data-part=confirm-button]").first().click();
		await page.locator("[data-part=status]", { hasText: "You are on the list" }).waitFor();
		expect(await problems(page)).toEqual([]);
	});
});

describe("the preview page", () => {
	const openPage = async (options?: Parameters<typeof open>[1], address = "/email-preview?plugin=broadcasts") => {
		const page = await open(address, options);
		await page.locator("#stage").waitFor();
		return page;
	};

	it.each(everywhere)("shows the email and the forms in $mode mode at $width pixels", async (options) => {
		const page = await openPage(options);
		expect(await problems(page)).toEqual([]);
		await page.locator("#subjects button[value=form]").click();
		await page.locator("#form-topics input").first().waitFor();
		await page.locator(".handle[aria-valuenow]").first().waitFor();
		expect(await problems(page)).toEqual([]);
		// A form without a name cannot be saved.
		await page.locator("#form-add").click();
		await page.locator("#save-button").click();
		await page.locator("#toast[data-open=problem]").waitFor();
		expect(await problems(page)).toEqual([]);
	});

	it.each(modes)("asks before changes are lost, and to update, in %s mode", async (mode) => {
		const update = { title: "One step left", text: "Replace the files.", prompt: "Update Broadcasts.", guide: "https://example.com/" };
		const page = await openPage({ mode, answers: { preview: { ...(answer("preview", {}, {}) as object), update } } });
		await page.locator("#update").waitFor();
		expect(await problems(page)).toEqual([]);
		await page.locator("#subjects button[value=form]").click();
		await page.locator("#form-name").fill("Another name");
		await page.locator("#back").click();
		await page.locator("#leave[open]").waitFor();
		expect(await problems(page)).toEqual([]);
	});

	it.each(modes)("has a picker for pictures in %s mode", async (mode) => {
		const page = await openPage({ mode });
		await page.locator("#groups button", { hasText: /choose/i }).first().click();
		await page.locator("#picker[open]").waitFor();
		expect(await problems(page)).toEqual([]);
	});

	it.each(modes)("is only the email for an editor in %s mode", async (mode) => {
		const { choices, images, form, ...entry } = answer("preview", {}, {}) as Record<string, unknown>;
		expect(await problems(await openPage({ mode, answers: { preview: entry } }, "/email-preview?plugin=broadcasts&collection=posts&id=1"))).toEqual([]);
	});
});

describe("an email", () => {
	it.each(everywhere)("can be read in $mode mode at $width pixels", async ({ mode, width }) => {
		const context = await browser.newContext({ colorScheme: mode, viewport: { width, height: 900 } });
		await context.route("**/*", (route) => route.fulfill({ status: 404, body: "" }));
		const page = await context.newPage();
		await page.setContent(emailOf({}));
		expect(await problems(page)).toEqual([]);
	});
});
