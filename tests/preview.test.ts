import { afterEach, describe, expect, it } from "vitest";
import type { PluginRuntimeTestHost } from "@emdash-cms/plugin-test";
import type { PluginContext } from "emdash/plugin";
import { previewPath } from "../src/lib/preview";
import { isOlder, PAGE_VERSION, pageUpdate, pageVersion } from "../src/lib/preview-page";
import type { BroadcastRecord, Settings } from "../src/lib/types";
import { countTestEmail } from "../src/lib/send-limit";
import { createEnv, json, paragraph, SEGMENT_ID } from "./helpers";

let host: PluginRuntimeTestHost;
afterEach(async () => {
	await host?.dispose();
});

const PANEL = "send-broadcast";
const PATH = "/email-preview";

type User = Awaited<ReturnType<PluginRuntimeTestHost["fixtures"]["user"]>>;
interface Preview {
	problem?: string;
	title: string;
	description: string;
	note: string;
	html: { light: string; dark: string };
	choices?: Array<{ name: string; value: string; saved: string; options: Array<{ value: string; colors?: string[]; font?: string; radius?: string }> }>;
	images?: Array<{ name: string; value: string; saved: string }>;
	texts?: Array<{ name: string; value: string; saved: string; placeholder: string }>;
	icon?: string;
	sendTo?: string;
	update?: { title: string; text: string; prompt: string; guide: string };
	about?: { name: string; version: string; newerPage?: string; page: string; code: string; report: string; links: Array<{ label: string; url: string }> };
}

async function createEntry(data: Record<string, unknown> = {}): Promise<string> {
	const created = await host.actions.content.create("posts", {
		data: { title: "Hello", excerpt: "A short summary.", content: [paragraph("Body text")], ...data },
	});
	if (!created.success) throw new Error(JSON.stringify(created.error));
	return created.data.item.id;
}

const user = (role: "author" | "editor" | "admin") => host.fixtures.user({ email: `${role}@example.com`, role });

const request = (query: Record<string, string>, as?: User) =>
	host.actions.routes.request("preview", {
		method: "GET",
		url: `https://example.com/_emdash/api/plugins/resend-broadcasts/preview?${new URLSearchParams(query)}`,
		headers: { "X-EmDash-Request": "1" },
		...(as ? { user: as } : {}),
	});

async function preview(query: Record<string, string>, as: User): Promise<Preview> {
	const response = await request(query, as);
	expect(response.status).toBe(200);
	return ((await response.json()) as { data: Preview }).data;
}

/** The status and answer of a button. An answer that is not read keeps the plugin's worker waiting. */
async function press(route: "preview/save" | "preview/send", body: unknown, as?: User, headers: Record<string, string> = { "X-EmDash-Request": "1" }, method = "POST") {
	const response = await host.actions.routes.request(route, {
		method,
		url: `https://example.com/_emdash/api/plugins/resend-broadcasts/${route}`,
		headers,
		...(method === "POST" ? { body } : {}),
		...(as ? { user: as } : {}),
	});
	return { status: response.status, data: ((await response.json()) as { data?: { problem?: string; sentTo?: string } }).data };
}
const save = (body: unknown, as?: User, headers?: Record<string, string>, method?: string) => press("preview/save", body, as, headers, method);
const send = (body: unknown, as?: User, headers?: Record<string, string>, method?: string) => press("preview/send", body, as, headers, method);

/** What Resend was asked to send to single people. */
const emails = (): Array<{ to: string[]; subject: string; html: string; text: string }> =>
	host.http
		.requests()
		.filter((sent) => sent.url === "https://api.resend.com/emails")
		.map((sent) => JSON.parse(new TextDecoder().decode(sent.body)));

/** Every link in a panel or page that leads to the preview page. */
function previewLinks(view: unknown): URL[] {
	return [...JSON.stringify(view).matchAll(/"url":"([^"]*\/email-preview\?[^"]*)"/g)].map(([, url]) => new URL(url));
}

describe("email preview", () => {
	it("shows a draft as an email, fixed to light and to dark mode", async () => {
		host = await createEnv();
		const id = await createEntry();
		const email = await preview({ collection: "posts", entry: id }, await user("editor"));

		expect(email).toMatchObject({ title: "Hello", description: "A short summary." });
		expect(email.choices).toBeUndefined();
		for (const html of [email.html.light, email.html.dark]) {
			expect(html).toContain("Body text");
			// Follows the button that was pressed, not the device.
			expect(html).not.toContain("prefers-color-scheme");
			expect(html).not.toContain("light dark");
			expect(html).toContain('<base target="_blank"></head>');
		}
		expect(email.html.light).toContain("@media not all{");
		expect(email.html.dark).toContain("@media all{");
	});

	it("leaves the words of the entry alone", async () => {
		host = await createEnv();
		const text = "Write (prefers-color-scheme:dark) for light dark </head> mode";
		const id = await createEntry({ content: [paragraph(text)] });
		const { html } = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(html.dark).toContain("Write (prefers-color-scheme:dark) for light dark &lt;/head&gt; mode");
	});

	it("points to Resend once the broadcast is sent, as the entry may have changed", async () => {
		host = await createEnv({ settings: { defaultSegmentId: SEGMENT_ID } });
		await host.http.respond("https://api.resend.com/broadcasts", json({ id: "bc_1" }));
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		await host.admin.actEditorPanel(PANEL, "posts", id, "send_now");
		expect((await host.inspect.storage.get<BroadcastRecord>("broadcasts", `posts:${id}`))?.status).toBe("sent");
		await host.actions.content.update("posts", id, { data: { title: "Changed", content: [paragraph("New text")] } });

		const email = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(email.problem).toContain("Open it in Resend");
		expect(email.html).toBeUndefined();
	});

	it("shows a scheduled broadcast as it was approved, even when the branding changes", async () => {
		host = await createEnv({ settings: { defaultSegmentId: SEGMENT_ID } });
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		await host.admin.actEditorPanel(PANEL, "posts", id, "approve");
		await host.fixtures.plugin.setting("font", "serif");

		const email = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(email.title).toBe("Hello");
		expect(email.note).toContain("as it was approved");
		expect(email.html.light).toContain("Body text");
		expect(email.html.light).not.toContain("Georgia");
	});

	it("says which version is installed and where to report a problem, also when there is no email to show", async () => {
		host = await createEnv();
		const editor = await user("editor");
		const shown = await preview({ collection: "posts", entry: await createEntry(), page: "0.15.0" }, editor);
		const missing = await preview({ collection: "posts", entry: "nope", page: "0.15.0" }, editor);
		expect(missing.problem).toBeDefined();
		expect(missing.about).toEqual(shown.about);
		expect(shown.about?.name).toBe("Resend Broadcasts");
		expect(shown.about).toMatchObject({ logo: expect.stringMatching(/^data:image\/svg\+xml,/) });
		expect(shown.about?.version).toMatch(/^\d+\.\d+\.\d+$/);
		expect(shown.about?.links.map((link) => link.label)).toEqual(["Plugin page", "GitHub", "Report a problem"]);
		const { page, code, report: reportUrl } = shown.about!;
		expect(shown.about?.links.map((link) => link.url)).toEqual([page, code, reportUrl]);
		const report = new URL(reportUrl);
		expect(report.pathname).toBe("/tjsheppard/resend-broadcasts/issues/new");
		expect(report.searchParams.get("body")).toContain(`Version: ${shown.about?.version} (preview page from 0.15.0)`);
		// Only administrators can replace the page.
		expect(shown.about).not.toHaveProperty("newerPage");
		const admin = await user("admin");
		const asAdmin = async (page: string) => (await preview({ collection: "posts", entry: "nope", page }, admin)).about!;
		expect((await asAdmin("0.15.0")).newerPage).toBe(PAGE_VERSION);
		for (const page of [PAGE_VERSION, "99.0.0"]) {
			const current = await asAdmin(page);
			expect(current.newerPage, page).toBe("");
			expect(new URL(current.report).searchParams.get("body")).not.toContain("preview page");
		}
		// It is posted in public, so it must not name the site.
		expect(report.href).not.toContain("example.com");
	});

	it("is only for people who can publish", async () => {
		host = await createEnv();
		const id = await createEntry();
		const query = { collection: "posts", entry: id };
		expect((await request(query)).status).toBe(401);
		expect((await request(query, await user("author"))).status).toBe(403);
	});

	it("explains what is wrong instead of failing", async () => {
		host = await createEnv({ settings: { enabledCollections: ["posts"] } });
		const editor = await user("editor");
		expect((await preview({ collection: "posts", entry: "nope" }, editor)).problem).toContain("no longer exists");
		expect((await preview({ collection: "pages", entry: "x" }, editor)).problem).toContain("not enabled");
	});
});

describe("brand preview", () => {
	it("tries colours, a font and corners on the sample without saving them", async () => {
		host = await createEnv({ settings: { baseColor: "stone", accentColor: "red" } });
		const admin = await user("admin");
		const saved = await preview({}, admin);
		expect(saved.choices?.map((choice) => [choice.name, choice.value])).toEqual([
			["base", "stone"],
			["accent", "red"],
			["font", "sans"],
			["radius", "small"],
		]);

		expect(saved.title).toBe("Test");
		// What the page shows next to each name.
		const option = (name: string, value: string) =>
			saved.choices?.find((choice) => choice.name === name)?.options.find((item) => item.value === value);
		expect(option("base", "zinc")?.colors).toEqual(["#52525c", "#9f9fa9"]);
		expect(option("accent", "teal")?.colors).toEqual(["#009689", "#00d5be"]);
		expect(option("font", "serif")?.font).toContain("Georgia");
		expect(option("radius", "large")?.radius).toBe("999px");

		const tried = await preview({ base: "olive", accent: "teal", font: "serif", radius: "none" }, admin);
		expect(tried.html.light).toContain("#009689");
		expect(tried.html.light).toContain("Georgia");
		expect(tried.html.light).not.toMatch(/border-radius:[1-9]/);
		expect(tried.html.dark).toContain("#1d1d16");
		expect((await preview({}, admin)).html).toEqual(saved.html);
	});

	it("ignores names that are not on the lists", async () => {
		host = await createEnv();
		const admin = await user("admin");
		const odd = await preview({ base: "red;}", accent: "__proto__", font: "Comic Sans", radius: "9px;}" }, admin);
		expect(odd.html).toEqual((await preview({}, admin)).html);
	});

	const PICKED = { base: "olive", accent: "teal", font: "serif", radius: "none" };
	const FILE = "/_emdash/api/media/file/01ABC.png";
	const KEYS = ["baseColor", "accentColor", "font", "radius"];
	const stored = () => Promise.all(KEYS.map((key) => host.inspect.setting(key)));

	it("saves the choices for the emails, and says which ones are saved", async () => {
		host = await createEnv({ settings: { baseColor: "stone", accentColor: "red" } });
		const admin = await user("admin");
		const saved = async (query: Record<string, string>) => (await preview(query, admin)).choices?.map((choice) => choice.saved);
		expect(await saved(PICKED)).toEqual(["stone", "red", "sans", "small"]);

		const response = await save(PICKED, admin);
		expect(response.status).toBe(200);
		expect(response.data).toEqual({});
		expect(await stored()).toEqual(["olive", "teal", "serif", "none"]);
		expect(await saved({})).toEqual(["olive", "teal", "serif", "none"]);
		expect((await preview({}, admin)).html.light).toContain("#009689");
	});

	it("saves nothing for editors, for other sites, or with a name that is not on the lists", async () => {
		host = await createEnv();
		const admin = await user("admin");
		expect((await save(PICKED, await user("editor"))).data?.problem).toContain("Only administrators");
		expect((await save({ ...PICKED, accent: "#fff" }, admin)).data?.problem).toContain("no longer on the list");
		expect((await save({ base: "olive" }, admin)).data?.problem).toContain("no longer on the list");
		expect((await save(PICKED)).status).toBe(401);
		expect((await save(PICKED, admin, {})).status).toBe(403);
		expect((await save(null, admin, undefined, "GET")).status).toBe(405);
		expect((await stored()).every((value) => value == null)).toBe(true);
	});

	it("says how to save on a page that has no save button yet", async () => {
		host = await createEnv();
		const admin = await user("admin");
		for (const page of ["1", "2"]) expect((await preview({ page }, admin)).note).toContain("replace this page with its newer version");
		expect((await preview({ page: "3" }, admin)).note).not.toContain("newer version");
	});

	it("tries, sends and saves a footer message, and goes back to the default line without one", async () => {
		host = await createEnv({ settings: { footerText: "Old words", senderAddress: "1 Example Street" } });
		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		const admin = await user("admin");
		const tried = await preview({ footer: "New <b>words</b>\nin two lines" }, admin);
		expect(tried.texts).toMatchObject([{ name: "footer", value: "New <b>words</b>\nin two lines", saved: "Old words" }]);
		expect(tried.html.light).toContain("New &lt;b&gt;words&lt;/b&gt;<br>in two lines");
		expect(tried.html.light).toContain("1 Example Street");
		expect(await host.inspect.setting("footerText")).toBe("Old words");

		await send({ footer: "Sent words" }, admin);
		expect(emails()[0].html).toContain("Sent words");
		expect(await host.inspect.setting("footerText")).toBe("Old words");

		// A page from before 0.15.0 does not send one.
		await save(PICKED, admin);
		expect(await host.inspect.setting("footerText")).toBe("Old words");
		await save({ ...PICKED, footer: ` ${"x".repeat(600)}` }, admin);
		expect(await host.inspect.setting("footerText")).toBe("x".repeat(500));
		await save({ ...PICKED, footer: "" }, admin);
		const empty = await preview({}, admin);
		expect(empty.texts?.[0]).toMatchObject({ value: "", saved: "", placeholder: "You are receiving this email because you subscribed to Test." });
		expect(empty.html.light).toContain("because you subscribed to");
	});

	it("tries and saves a logo and icon from the media library, and takes them away again", async () => {
		host = await createEnv({ settings: { logoUrl: "https://cdn.example.com/old.png" } });
		const admin = await user("admin");
		const tried = await preview({ logo: FILE, icon: "/icon.png" }, admin);
		expect(tried.images?.map(({ name, value, saved }) => [name, value, saved])).toEqual([
			["logo", FILE, "https://cdn.example.com/old.png"],
			["icon", "/icon.png", ""],
		]);
		expect(tried.icon).toBe("/icon.png");
		expect(tried.html.light).toContain(`src="https://example.com${FILE}"`);
		expect(tried.html.light).toContain('src="https://example.com/icon.png"');

		// A link to the page cannot bring a picture from another site.
		for (const logo of ["https://evil.example/x.png", "//evil.example/x.png", "/\\evil.example/x.png"]) {
			expect((await preview({ logo }, admin)).images?.[0].value).toBe("https://cdn.example.com/old.png");
		}

		await save({ ...PICKED, logo: "https://cdn.example.com/old.png", icon: FILE }, admin);
		expect(await host.inspect.setting("logoUrl")).toBe("https://cdn.example.com/old.png");
		expect((await preview({}, admin)).icon).toBe(FILE);
		// Older pages show it at the top, to editors too.
		const id = await createEntry();
		expect((await preview({ collection: "posts", entry: id }, await user("editor"))).icon).toBe(FILE);

		await save({ ...PICKED, logo: "", icon: "" }, admin);
		expect((await preview({}, admin)).images?.map((image) => image.saved)).toEqual(["", ""]);
	});

	it("is only for administrators, like the settings", async () => {
		host = await createEnv();
		expect((await preview({}, await user("editor"))).problem).toContain("Only administrators");
	});
});

describe("send to me", () => {
	const respond = () => host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));

	it("sends the entry to the person who is signed in, whatever address the request names", async () => {
		host = await createEnv();
		await respond();
		const editor = await user("editor");
		const entry = { collection: "posts", entry: await createEntry() };
		expect((await preview(entry, editor)).sendTo).toBe("editor@example.com");

		const other = "victim@example.org";
		const response = await send({ ...entry, to: other, email: other, sendTo: other, user: { email: other } }, editor);
		expect(response.data).toEqual({ sentTo: "editor@example.com" });
		expect(emails()).toHaveLength(1);
		expect(emails()[0]).toMatchObject({ to: ["editor@example.com"], subject: "[Preview] Hello" });
		expect(emails()[0].html).toContain("Body text");
		// Follows the device again, and has no dead unsubscribe link.
		expect(emails()[0].html).toContain("prefers-color-scheme:dark");
		expect(emails()[0].html).not.toContain("RESEND_UNSUBSCRIBE_URL");
		expect(JSON.stringify(emails())).not.toContain(other);
	});

	it("sends the brand with choices that are not saved, to administrators only", async () => {
		host = await createEnv();
		await respond();
		const picked = { accent: "teal", font: "serif" };
		expect((await send(picked, await user("editor"))).data?.problem).toContain("Only administrators");
		expect(emails()).toHaveLength(0);
		expect((await send(picked, await user("admin"))).data?.sentTo).toBe("admin@example.com");
		expect(emails()[0].html).toContain("#009689");
		expect(emails()[0].html).toContain("Georgia");
		expect((await host.inspect.setting("accentColor")) ?? null).toBeNull();
	});

	it("sends a scheduled broadcast as it was approved, and nothing once it is sent", async () => {
		host = await createEnv({ settings: { defaultSegmentId: SEGMENT_ID } });
		await respond();
		await host.http.respond("https://api.resend.com/broadcasts", json({ id: "bc_1" }));
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		await host.admin.actEditorPanel(PANEL, "posts", id, "approve");
		await host.fixtures.plugin.setting("font", "serif");
		await send({ collection: "posts", entry: id }, await user("editor"));
		expect(emails()[0].html).not.toContain("Georgia");

		const other = await createEntry();
		await host.actions.content.publish("posts", other);
		await host.admin.actEditorPanel(PANEL, "posts", other, "send_now");
		expect((await send({ collection: "posts", entry: other }, await user("admin"))).data?.problem).toContain("Open it in Resend");
		expect(emails()).toHaveLength(1);
	});

	it("refuses visitors, people who cannot publish, and other sites", async () => {
		host = await createEnv();
		await respond();
		const entry = { collection: "posts", entry: await createEntry() };
		const editor = await user("editor");
		expect((await send(entry)).status).toBe(401);
		expect((await send(entry, await user("author"))).status).toBe(403);
		expect((await send(entry, editor, {})).status).toBe(403);
		expect((await send(null, editor, undefined, "GET")).status).toBe(405);
		expect(emails()).toHaveLength(0);
	});

	it("makes each person wait after a test email, on the page and in EmDash, but not after a problem that stopped it", async () => {
		host = await createEnv({ settings: { fromAddress: "" } });
		await respond();
		const entry = { collection: "posts", entry: await createEntry() };
		const editor = await user("editor");
		expect((await send(entry, editor)).data?.problem).toContain("no From address");
		await host.fixtures.plugin.setting("fromAddress", "news@example.com");

		// Pressed three times at once.
		const answers = await Promise.all([1, 2, 3].map(() => send(entry, editor)));
		expect(answers.filter((answer) => answer.data?.sentTo)).toHaveLength(1);
		expect(emails()).toHaveLength(1);
		expect((await send(entry, editor)).data?.problem).toMatch(/Try again in \d+ seconds?\./);
		await respond();
		expect((await send(entry, await user("admin"))).data?.sentTo).toBe("admin@example.com");
		expect(emails()).toHaveLength(2);

		// The fields inside EmDash count towards the same limit.
		await respond();
		const inEmDash = [
			await host.admin.submitEditorPanel(PANEL, "posts", entry.entry, "test_email", { test_to: "me@example.com" }),
			await host.admin.submitEditorPanel(PANEL, "posts", entry.entry, "test_email", { test_to: "other@example.com" }),
		];
		expect(inEmDash.map((answer) => answer.toast?.type)).toEqual(["success", "error"]);
		expect(inEmDash[1].toast?.message).toContain("Try again in");
		expect(emails()).toHaveLength(3);
	});

	it("allows 20 emails in 24 hours", async () => {
		const MINUTE = 60_000;
		const count = async (sent: number[]) => {
			let saved: unknown;
			const kv = {
				getVersioned: async () => ({ value: sent, revision: "1" }),
				compareAndSet: async (_key: string, _revision: string, value: unknown) => ((saved = value), { applied: true, revision: "2" }),
			};
			return { problem: await countTestEmail({ kv } as unknown as PluginContext, "user"), saved };
		};
		const now = Date.now();
		const today = Array.from({ length: 20 }, (_, i) => now - (40 - i) * MINUTE);
		expect(await count(today)).toMatchObject({ problem: expect.stringContaining("20 test emails"), saved: undefined });
		expect((await count(today.slice(1))).problem).toBeNull();
		// Yesterday's no longer count, and are forgotten.
		const yesterday = today.map((at) => at - 24 * 60 * MINUTE);
		const next = await count(yesterday);
		expect(next.problem).toBeNull();
		expect(next.saved).toHaveLength(1);
	});
});

describe("preview page setting", () => {
	it("accepts only a path on this site", () => {
		expect(previewPath("")).toBe("");
		expect(previewPath("/email-preview")).toBe("/email-preview");
		expect(previewPath("tools/preview/")).toBe("/tools/preview/");
		for (const path of ["https://example.com/x", "//example.com", "/\\example.com", "/a b", "/a?b", "/a#b", "/_emdash", "/_emdash/admin", "javascript:x"]) {
			expect(previewPath(path), path).toBeNull();
		}
	});

	it("offers the set-up until there is a page, and only then the links", async () => {
		host = await createEnv();
		const id = await createEntry();
		const before = await host.admin.loadPage("/overview");
		expect(previewLinks([before, await host.admin.loadEditorPanel(PANEL, "posts", id)])).toEqual([]);
		expect(JSON.stringify(before)).toContain("Set up the email preview page for the Resend Broadcasts plugin");
		expect(JSON.stringify(before)).toMatch(/blob\/resend-broadcasts%40\d+\.\d+\.\d+\/examples\/email-preview\.md/);

		const bad = await host.admin.submit("/overview", "save_preview_page", { preview_path: "https://example.com/x" });
		expect(bad.toast?.type).toBe("error");
		const after = await host.admin.submit("/overview", "save_preview_page", { preview_path: PATH });
		expect(after.toast?.type).toBe("success");
		expect(JSON.stringify(after)).not.toContain("Set up the email preview page");
		expect(JSON.stringify(after)).toContain("Open appearance");
		const [brand] = previewLinks(after);
		expect(brand.pathname).toBe(PATH);
		expect([...brand.searchParams.keys()]).toEqual(["plugin"]);

		const off = await host.admin.submit("/overview", "save_preview_page", { preview_path: "" });
		expect(previewLinks(off)).toEqual([]);
		expect(JSON.stringify(off)).toContain("Set up the email preview page");
	});

	it("shows the design that is saved, next to the button that opens the page", async () => {
		host = await createEnv({ settings: { previewPath: PATH, baseColor: "olive", accentColor: "teal", font: "serif", radius: "large", logoUrl: "/_emdash/api/media/file/logo.png" } });
		const tab = async () => JSON.stringify(await host.admin.act("/overview", "refresh"));
		const shown = await tab();
		for (const value of ["Olive", "Teal", "Serif", "Large"]) expect(shown).toContain(`"value":"${value}"`);
		expect(shown).toContain('"type":"image","url":"/_emdash/api/media/file/logo.png"');
		expect(shown).toContain('"text":"None"');
		expect(shown).toContain("because you subscribed to Test.");

		// EmDash refuses the whole page when it has a picture of another site.
		await host.fixtures.plugin.setting("logoUrl", "https://cdn.example.com/old.png");
		await host.fixtures.plugin.setting("footerText", "Our own words");
		const changed = await tab();
		expect(changed).not.toContain("cdn.example.com");
		expect(changed).toContain('"text":"On another site"');
		expect(changed).toContain("Our own words");
	});

	it("links to the entry from every state of the panel until it is sent", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		await host.http.respond("https://api.resend.com/broadcasts", json({ id: "bc_1" }));
		const id = await createEntry();
		const expectLink = (view: unknown) => {
			const links = previewLinks(view);
			expect(links).toHaveLength(1);
			expect(Object.fromEntries(links[0].searchParams)).toEqual({
				plugin: "resend-broadcasts",
				collection: "posts",
				entry: id,
			});
		};
		// Edit, as no segment is chosen yet.
		expectLink(await host.admin.loadEditorPanel(PANEL, "posts", id));
		const values = { segment: SEGMENT_ID, topic: "__none__", subject: "", preheader: "", show_subject: false };
		expectLink(await host.admin.submitEditorPanel(PANEL, "posts", id, "save", values));
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		expectLink(await host.admin.actEditorPanel(PANEL, "posts", id, "approve"));
		await host.actions.content.unschedule("posts", id);
		await host.actions.content.publish("posts", id);
		expectLink(await host.admin.loadEditorPanel(PANEL, "posts", id));
		expect(previewLinks(await host.admin.actEditorPanel(PANEL, "posts", id, "send_now"))).toEqual([]);
	});
});

describe("version of the preview page", () => {
	const TITLE = ": one step left";
	const appearance = async () => JSON.stringify(await host.admin.loadPage("/overview"));

	it("tells administrators about a newer page, on the page and in Appearance, until they open the new one", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const admin = await user("admin");
		// Nothing is known about the page before it is opened.
		expect(await appearance()).not.toContain(TITLE);

		// The first version of the page says no number, and can only show a note.
		const old = await preview({}, admin);
		expect(old.update).toBeUndefined();
		expect(old.note).toContain(`${TITLE}. See the Appearance tab`);
		const tab = await appearance();
		// Above the tabs, so it is there whichever one is open.
		const { blocks } = await host.admin.loadPage("/overview");
		expect(blocks.find((block) => block.type === "banner")?.title).toContain(TITLE);
		expect(tab).toContain(TITLE);
		expect(tab).toContain(`Update the email preview page (${PATH})`);
		expect(tab).toContain("examples/email-preview.md#update-the-page");

		const current = await preview({ page: PAGE_VERSION }, admin);
		expect(current.update).toBeUndefined();
		expect(current.note).not.toContain(TITLE);
		expect(await appearance()).not.toContain(TITLE);
	});

	it("still knows pages that count from 1, and what an older plugin stored about them", async () => {
		host = await createEnv({ settings: { previewPath: PATH, previewPageVersion: 4 } });
		const admin = await user("admin");
		expect((await preview({ page: "4" }, admin)).update?.text).not.toContain("sends the email you are looking at");
		expect((await preview({ page: "3" }, admin)).update?.text).toContain("sends the email you are looking at");
		expect(await host.inspect.setting("previewPageVersion")).toBe("0.12.0");
	});

	it("does not tell editors, who cannot change the site", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const id = await createEntry();
		const email = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(email.note).not.toContain(TITLE);
		expect(await appearance()).toContain(TITLE);
	});

	it("starts over when the address of the page changes", async () => {
		host = await createEnv({ settings: { previewPath: PATH, previewPageVersion: 1 } });
		await host.admin.submit("/overview", "save_preview_page", { preview_path: PATH });
		expect(await appearance()).toContain(TITLE);
		await host.admin.submit("/overview", "save_preview_page", { preview_path: "/emails" });
		expect(await appearance()).not.toContain(TITLE);
	});
});

describe("message about a newer page", () => {
	const ctx = { plugin: { version: "9.9.9" } } as PluginContext;
	const update = (previewPageVersion: string) => pageUpdate(ctx, { previewPath: PATH, previewPageVersion } as Settings);

	it("only shows for older pages, names the installed version, and links to the guide of the installed plugin", () => {
		for (const version of ["", PAGE_VERSION, "99.0.0"]) expect(update(version), version).toBeNull();
		expect(update("0.8.0")?.prompt).toContain("resend-broadcasts%409.9.9/examples/email-preview.md");
		const { title, text } = update("0.12.0")!;
		expect(title).toBe("Version 9.9.9: one step left");
		// A second number would look like a second thing to keep up to date.
		expect(text).not.toMatch(/\d+\.\d+\.\d+/);
		// Only what is new since then.
		expect(text).toContain("sends the email you are looking at");
		expect(text).not.toContain("media library");
	});

	it("reads the numbers of older pages as plugin versions, and anything else as the first page", () => {
		expect(["1", "2", "3", "4", 4, "0.14.0", "1.2.30"].map(pageVersion)).toEqual(["0.8.0", "0.9.0", "0.12.0", "0.14.0", "0.14.0", "0.14.0", "1.2.30"]);
		for (const value of [undefined, "", "x", "-2", "0", "1.5", "1e9", "1.2.3-beta", "<b>"]) expect(pageVersion(value), String(value)).toBe("0.8.0");
	});

	it("compares versions as numbers", () => {
		expect(isOlder("0.9.0", "0.14.0")).toBe(true);
		expect(isOlder("0.14.0", "0.9.0")).toBe(false);
		expect(isOlder("0.14.0", "0.14.0")).toBe(false);
		expect(isOlder("0.14.9", "1.0.0")).toBe(true);
	});
});
