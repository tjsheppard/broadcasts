import { afterEach, describe, expect, it } from "vitest";
import type { PluginRuntimeTestHost } from "@emdash-cms/plugin-test";
import type { PluginContext } from "emdash/plugin";
import { previewPath } from "../src/lib/preview";
import { PAGE_VERSION, pageUpdate, pageVersion } from "../src/lib/preview-page";
import type { BroadcastRecord, Settings } from "../src/lib/types";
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
	choices?: Array<{ name: string; value: string; options: Array<{ value: string; colors?: string[]; font?: string; radius?: string }> }>;
	update?: { title: string; text: string; prompt: string; guide: string };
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

	it("is only for administrators, like the settings", async () => {
		host = await createEnv();
		expect((await preview({}, await user("editor"))).problem).toContain("Only administrators");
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
		const [brand] = previewLinks(after);
		expect(brand.pathname).toBe(PATH);
		expect([...brand.searchParams.keys()]).toEqual(["plugin"]);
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
	const TITLE = "Your email preview page has an update";
	const appearance = async () => JSON.stringify(await host.admin.loadPage("/overview"));

	it("tells administrators about a newer page, on the page and in Appearance, until they open the new one", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const admin = await user("admin");
		// Nothing is known about the page before it is opened.
		expect(await appearance()).not.toContain(TITLE);

		// The first version of the page says no number, and can only show a note.
		const old = await preview({}, admin);
		expect(old.update).toBeUndefined();
		expect(old.note).toContain(`${TITLE}: see the Appearance tab`);
		const tab = await appearance();
		expect(tab).toContain(TITLE);
		expect(tab).toContain(`Update the email preview page (${PATH})`);
		expect(tab).toContain("examples/email-preview.md#update-the-page");

		const current = await preview({ page: String(PAGE_VERSION) }, admin);
		expect(current.update).toBeUndefined();
		expect(current.note).not.toContain(TITLE);
		expect(await appearance()).not.toContain(TITLE);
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
	const update = (previewPageVersion: number) => pageUpdate(ctx, { previewPath: PATH, previewPageVersion } as Settings);

	it("only shows for older versions, and links to the guide of the installed plugin", () => {
		expect(update(0)).toBeNull();
		expect(update(PAGE_VERSION)).toBeNull();
		expect(update(PAGE_VERSION + 1)).toBeNull();
		expect(update(1)?.prompt).toContain("resend-broadcasts%409.9.9/examples/email-preview.md");
	});

	it("takes anything but a proper number for the first version", () => {
		expect([undefined, "", "x", "-2", "1.5", "1e9", "3"].map(pageVersion)).toEqual([1, 1, 1, 1, 1, 1, 3]);
	});
});
