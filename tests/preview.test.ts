import { afterEach, describe, expect, it } from "vitest";
import type { PluginRuntimeTestHost } from "@emdash-cms/plugin-test";
import type { PluginContext } from "emdash/plugin";
import { domainOf, lookUp, registeredDomain } from "../src/lib/bimi";
import { resolveEntryUrl } from "../src/lib/prepare";
import { pageCheck, previewPath } from "../src/lib/preview";
import { isOlder, PAGE_VERSION, pageUpdate, pageVersion } from "../src/lib/preview-page";
import type { BroadcastRecord, Settings } from "../src/lib/types";
import { countTestEmail } from "../src/lib/send-limit";
import { isSitePath } from "../src/lib/settings";
import { SAMPLE_BODY } from "./sample";
import { createEnv, drafts, endTestEmailWait, json, paragraph, press as pressPanel, respondBroadcast, SEGMENT_ID, TOPIC_ID } from "./helpers";

let host: PluginRuntimeTestHost;
afterEach(async () => {
	await host?.dispose();
});

const PANEL = "send-broadcast";
const PATH = "/email-preview";
/** How the one text for an AI assistant starts. */
const PROMPT = "Finish setting up the Broadcasts plugin in this EmDash site";
/** A version of the page from before the newest one. */
const OLD = "0.26.0";

type User = Awaited<ReturnType<PluginRuntimeTestHost["fixtures"]["user"]>>;
interface Preview {
	problem?: string;
	title: string;
	description: string;
	note: string;
	html: string;
	form?: { light: string[]; dark: string[]; radius: string; words: Record<string, string>; forms: unknown[] };
	choices?: Array<{ name: string; value: string; saved: string; options: Array<{ value: string; colors?: string[]; font?: string; radius?: string }> }>;
	images?: Array<{ name: string; value: string; saved: string; copy: string | null; file?: string | null }>;
	library?: boolean;
	sendTo?: string;
	resizer?: boolean | null;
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

/** What the page asks: an entry, or the sample that it brings. */
const request = (query: Record<string, unknown>, as?: User) =>
	host.actions.routes.request("preview", {
		method: "POST",
		url: "https://example.com/_emdash/api/plugins/broadcasts/preview",
		headers: { "X-EmDash-Request": "1" },
		body: { ...(query.collection ? {} : { sample: SAMPLE_BODY }), ...query },
		...(as ? { user: as } : {}),
	});

async function preview(query: Record<string, unknown>, as: User): Promise<Preview> {
	const response = await request(query, as);
	expect(response.status).toBe(200);
	return ((await response.json()) as { data: Preview }).data;
}

/** The status and answer of a button. An answer that is not read keeps the plugin's worker waiting. */
async function press(route: "preview/save" | "preview/send" | "preview/picture" | "preview/stored" | "preview/resizer", body: unknown, as?: User, headers: Record<string, string> = { "X-EmDash-Request": "1" }, method = "POST") {
	const response = await host.actions.routes.request(route, {
		method,
		url: `https://example.com/_emdash/api/plugins/broadcasts/${route}`,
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
	return [...JSON.stringify(view).matchAll(/"url":"(https?:[^"]*\/email-preview\?[^"]*)"/g)].map(([, url]) => new URL(url));
}

describe("email preview", () => {
	it("shows a draft as an email", async () => {
		host = await createEnv();
		const id = await createEntry();
		const email = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(email).toMatchObject({ title: "Hello", description: "A short summary." });
		expect(email.choices).toBeUndefined();
		expect(email.html).toContain("Body text");
		// The page looks for these to fix the email to light or dark mode.
		expect(email.html.match(/\(prefers-color-scheme:dark\)/g)).toHaveLength(1);
		expect(email.html).toContain('<meta name="color-scheme" content="light dark">');
	});

	it("points to Resend once the broadcast is sent, as the entry may have changed", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } } } });
		await respondBroadcast(host);
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		await pressPanel(host, id, "send_now");
		expect((await host.inspect.storage.get<BroadcastRecord>("broadcasts", `posts:${id}`))?.status).toBe("sent");
		await host.actions.content.update("posts", id, { data: { title: "Changed", content: [paragraph("New text")] } });

		const email = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(email.problem).toContain("An administrator can open the email that went out in Resend.");
		expect(email.html).toBeUndefined();
	});

	it("shows a scheduled broadcast as it was approved, even when the branding changes", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } } } });
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		await pressPanel(host, id, "approve");
		await host.fixtures.plugin.setting("font", "serif");

		const email = await preview({ collection: "posts", entry: id }, await user("editor"));
		expect(email.title).toBe("Hello");
		expect(email.note).toContain("as it was reviewed");
		expect(email.html).toContain("Body text");
		expect(email.html).not.toContain("Georgia");
		// Only the design has a sign-up form to show.
		expect(email.form).toBeUndefined();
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
		expect(tried.html).toContain("#009689");
		expect(tried.html).toContain("Georgia");
		expect(tried.html).not.toMatch(/border-radius:[1-9]/);
		expect(tried.html).toContain("#1d1d16");
		// The sign-up form gets the same choices, in both modes.
		expect(tried.form).toEqual({
			light: ["#009689", expect.any(String), "#fbfbf9", "#2b2b22", "#e8e8e3"],
			dark: ["#00d5be", "#0c0c09", "#1d1d16", "#e8e8e3", "#474739"],
			radius: "0",
			words: {},
			forms: [{ id: "default", name: "Default", layout: "inline", topics: [] }],
		});
		expect((await preview({}, admin)).html).toEqual(saved.html);
	});

	it("shows and sends the sample that the page brings", async () => {
		host = await createEnv();
		const admin = await user("admin");
		const shown = await preview({ page: PAGE_VERSION, accent: "teal" }, admin);
		expect(shown.html).toContain("Text placed over a cover image");
		expect(shown.html).toContain("#009689");
		expect(await host.inspect.setting("previewPageVersion")).toBe(PAGE_VERSION);
		// One that is far too large is not used.
		for (const sample of [[paragraph("x".repeat(50_000))], "text"]) expect((await preview({ sample }, admin)).html).not.toMatch(/x{50}/);

		await host.http.respond("https://api.resend.com/emails", json({ id: "email_1" }));
		expect((await send({ sample: SAMPLE_BODY }, admin)).data?.sentTo).toBe("admin@example.com");
		const sent = host.http.requests().find((r) => r.url === "https://api.resend.com/emails");
		expect(JSON.parse(new TextDecoder().decode(sent?.body)).html).toContain("Text placed over a cover image");
	});

	it("ignores names that are not on the lists", async () => {
		host = await createEnv();
		const admin = await user("admin");
		const odd = await preview({ base: "red;}", accent: "__proto__", font: "Comic Sans", radius: "9px;}" }, admin);
		expect(odd.html).toEqual((await preview({}, admin)).html);
	});

	it("keeps the words of the sign-up form, and only changes them when the page sends some", async () => {
		host = await createEnv();
		const admin = await user("admin");
		const choices = { base: "olive", accent: "teal", font: "serif", radius: "none", logo: "", icon: "" };
		await save({ ...choices, words: { heading: "  Join us ", text: "", button: 5, about1: "x".repeat(400), unknown: "x" } }, admin);
		const words = { heading: "Join us", text: "", button: "", point1: "", about1: "x".repeat(300), point2: "", about2: "" };
		expect((await preview({}, admin)).form?.words).toEqual(words);
		for (const more of [{}, { words: "text" }, { words: null }]) await save({ ...choices, ...more }, admin);
		expect(await host.inspect.setting("signUpWords")).toEqual(words);
	});

	it("keeps the sign-up forms, and only changes them when the page sends some", async () => {
		host = await createEnv();
		const admin = await user("admin");
		const choices = { base: "olive", accent: "teal", font: "serif", radius: "none", logo: "", icon: "" };
		expect((await preview({}, admin)).form?.forms).toEqual([{ id: "default", name: "Default", layout: "inline", topics: [] }]);
		await save({ ...choices, forms: [{ id: "default", name: " Newsletter ", layout: "card", topics: ["posts"], unknown: "x" }, { id: "events", name: "Events", layout: "side", topics: null }] }, admin);
		const forms = [{ id: "default", name: "Newsletter", layout: "card", topics: ["posts"] }, { id: "events", name: "Events", layout: "side", topics: [] }];
		expect((await preview({}, admin)).form?.forms).toEqual(forms);
		for (const more of [{}, { forms: "text" }, { forms: null }]) await save({ ...choices, ...more }, admin);
		// Editors can choose a form, but not change one.
		await save({ ...choices, forms: [] }, await user("editor"));
		expect(await host.inspect.setting("signUpForms")).toEqual(forms);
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
		expect((await preview({}, admin)).html).toContain("#009689");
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

	it("shows the footer text from the Sending tab, which the page cannot change", async () => {
		host = await createEnv({ settings: { footerText: "A registered charity", senderAddress: "1 Example Street" } });
		const admin = await user("admin");
		const shown = await preview({ footer: "Other words" }, admin);
		expect(shown.html).toContain("A registered charity<br><br>1 Example Street");
		expect(shown.html).not.toContain("Other words");
	});

	it("tries and saves a logo and icon from the media library, and takes them away again", async () => {
		host = await createEnv({ settings: { logoUrl: "https://cdn.example.com/old.png" } });
		const admin = await user("admin");
		const tried = await preview({ logo: FILE, icon: "/icon.png" }, admin);
		expect(tried.images?.map(({ name, value, saved }) => [name, value, saved])).toEqual([
			["logo", FILE, "https://cdn.example.com/old.png"],
			["icon", "/icon.png", ""],
		]);
		expect(tried.html).toContain(`src="https://example.com${FILE}"`);
		expect(tried.html).toContain('src="https://example.com/icon.png"');

		// A link to the page cannot bring a picture from another site.
		for (const logo of ["https://evil.example/x.png", "//evil.example/x.png", "/\\evil.example/x.png"]) {
			expect((await preview({ logo }, admin)).images?.[0].value).toBe("https://cdn.example.com/old.png");
		}

		await save({ ...PICKED, logo: "https://cdn.example.com/old.png", icon: FILE }, admin);
		expect(await host.inspect.setting("logoUrl")).toBe("https://cdn.example.com/old.png");

		await save({ ...PICKED, logo: "", icon: "" }, admin);
		expect((await preview({}, admin)).images?.map((image) => image.saved)).toEqual(["", ""]);
	});

	it("is only for administrators, like the settings", async () => {
		host = await createEnv();
		expect((await preview({}, await user("editor"))).problem).toContain("Only administrators");
	});
});

describe("copies of the logo and icon", () => {
	const LOGO = "/_emdash/api/media/file/logo.png";
	const ICON = "/_emdash/api/media/file/icon.png";
	/** As much of a PNG as the plugin looks at, with something to tell two of the same size apart. */
	const png = (width: number, height: number, mark = 0) => {
		const bytes = Buffer.alloc(40, mark);
		Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
		bytes.writeUInt32BE(width, 16);
		bytes.writeUInt32BE(height, 20);
		return bytes.toString("base64");
	};
	const files = (mark = 0) => ({ 120: png(480, 120, mark), 40: png(160, 40, mark), 32: png(128, 32, mark) });
	const copy = (body: unknown, as?: User) => press("preview/picture", body, as);
	/** What the page does once it has added a copy to the media library. */
	const stored = (url: string, file: string, as?: User) => press("preview/stored", { url, file }, as);
	const [LOGO_COPY, ICON_COPY] = ["/_emdash/api/media/file/01LOGO.png", "/_emdash/api/media/file/01ICON.png"];
	/** The way an inbox loads it, without a login or any header. */
	const load = (address: string) => host.actions.routes.request("picture", { method: "GET", url: new URL(address, "https://example.com").href });
	const addresses = (html: string) => [...html.matchAll(/https:\/\/example\.com(\/_emdash\/api\/plugins\/broadcasts\/picture\?[^"]+)"/g)].map(([, path]) => path.replaceAll("&amp;", "&"));

	it("sends a small copy instead of the original, which anyone can load", async () => {
		host = await createEnv({ settings: { previewPath: PATH, logoUrl: LOGO, iconUrl: ICON } });
		const admin = await user("admin");
		const before = await preview({}, admin);
		expect(before.images?.map((image) => image.copy)).toEqual([null, null]);
		expect(before.html).toContain(LOGO);

		expect(await copy({ url: LOGO, files: files(1) }, admin)).toEqual({ status: 200, data: {} });
		expect(await copy({ url: ICON, files: files(2) }, admin)).toEqual({ status: 200, data: {} });
		const after = await preview({}, admin);
		expect(after.html).not.toContain("/media/file/");
		const [logo] = addresses(after.html);
		expect(after.images?.[0].copy).toBe(logo);

		const response = await load(logo);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(response.headers.get("cache-control")).toContain("immutable");
		expect(Buffer.from(await response.arrayBuffer()).toString("base64")).toBe(files(1)[120]);

		// EmDash shows a picture as large as its file, so the tab gets the size that the email shows.
		const tab = JSON.stringify(await host.admin.act("/overview", "refresh"));
		const shown = [...tab.matchAll(/"type":"image","url":"([^"]+)"/g)].map(([, url]) => url).filter((url) => !url.includes("draw=") && !url.includes("check="));
		const loaded = [];
		for (const url of shown) loaded.push(Buffer.from(await (await load(url)).arrayBuffer()).toString("base64"));
		expect(loaded).toEqual([files(1)[40], files(2)[32]]);
	});

	it("keeps the copy of a sent or approved email when the logo changes, or everything is reset", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } }, logoUrl: LOGO, pictureHome: "plugin" } });
		const admin = await user("admin");
		await copy({ url: LOGO, files: files(1) }, admin);
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		await pressPanel(host, id, "approve");
		const approved = async () => addresses((await host.inspect.storage.get<BroadcastRecord>("broadcasts", `posts:${id}`))?.html ?? "")[0];
		const address = await approved();
		expect(address).toBeTruthy();

		// The same file with another picture in it, more pictures than are remembered, and no settings at all.
		await copy({ url: LOGO, files: files(3) }, admin);
		for (let i = 0; i < 12; i++) await copy({ url: `/_emdash/api/media/file/${i}.png`, files: files(10 + i) }, admin);
		expect((await preview({}, admin)).images?.[0].copy).toBeTruthy();
		expect((await preview({}, admin)).images?.[0].copy).not.toBe(address);
		await host.fixtures.plugin.setting("pictureCopies", {});
		expect(await approved()).toBe(address);
		const response = await load(address);
		expect(Buffer.from(await response.arrayBuffer()).toString("base64")).toBe(files(1)[120]);
	});

	it("sends the copies in the media library unless the plugin is chosen, and never the original once there is a copy", async () => {
		host = await createEnv({ settings: { previewPath: PATH, audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } }, logoUrl: LOGO, iconUrl: ICON } });
		const admin = await user("admin");
		const design = { base: "zinc", accent: "teal", font: "sans", radius: "small", logo: LOGO, icon: ICON };
		const PLUGIN = "/_emdash/api/plugins/";
		/** What an email holds when it is approved now. */
		const approved = async () => {
			const id = await createEntry();
			await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
			await pressPanel(host, id, "approve");
			const html = (await host.inspect.storage.get<BroadcastRecord>("broadcasts", `posts:${id}`))?.html;
			expect(html).toBeTruthy();
			return html ?? "";
		};
		expect((await preview({}, admin)).library).toBe(true);

		// The page could not add the icon yet, so that one comes from the plugin.
		await copy({ url: LOGO, files: files(1) }, admin);
		await copy({ url: ICON, files: files(2) }, admin);
		expect((await stored(LOGO, LOGO_COPY, admin)).data).toEqual({});
		const library = await approved();
		expect(library).toContain(LOGO_COPY);
		expect(library).not.toContain(ICON);
		expect(addresses(library)).toHaveLength(1);

		// Chosen in the Advanced tab. The page cannot change it.
		await save({ ...design, home: "plugin" }, admin);
		expect((await preview({}, admin)).library).toBe(true);
		const choose = (picture_home: string) => host.admin.submit("/overview", "save_picture_home", { picture_home });
		expect((await choose("elsewhere")).toast?.type).toBe("error");
		expect((await choose("plugin")).toast?.type).toBe("success");
		expect((await preview({}, admin)).library).toBe(false);
		const plugin = await approved();
		expect(plugin).toContain(PLUGIN);
		expect(plugin).not.toContain("/media/file/");
	});

	it("says in the Advanced tab when a copy is not in the media library, and when sent emails need the plugin", async () => {
		host = await createEnv({ settings: { previewPath: PATH, logoUrl: LOGO, iconUrl: ICON } });
		const admin = await user("admin");
		const tab = async () => JSON.stringify(await host.admin.act("/overview", "refresh"));
		const MISSING = "not in your media library yet";
		expect(await tab()).not.toContain(MISSING);
		await copy({ url: LOGO, files: files(1) }, admin);
		await copy({ url: ICON, files: files(2) }, admin);
		expect(await tab()).toContain("Your logo and icon are not in your media library yet, so emails load them from this plugin.");
		await stored(LOGO, LOGO_COPY, admin);
		expect(await tab()).toContain("Your icon is not in your media library yet");
		expect(await tab()).toContain('"label":"Add it now"');
		await stored(ICON, ICON_COPY, admin);
		expect(await tab()).not.toContain(MISSING);
	});

	it("only remembers files of the media library, for pictures it has a copy of, from administrators", async () => {
		host = await createEnv({ settings: { logoUrl: LOGO } });
		const [admin, editor] = [await user("admin"), await user("editor")];
		await copy({ url: LOGO, files: files(1) }, admin);
		expect((await stored(LOGO, LOGO_COPY, editor)).data?.problem).toContain("Only administrators");
		expect((await stored(LOGO, LOGO_COPY)).status).toBe(401);
		for (const [url, file] of [
			[ICON, ICON_COPY],
			["__proto__", LOGO_COPY],
			[LOGO, "https://evil.example/_emdash/api/media/file/a.png"],
			[LOGO, "//evil.example/a.png"],
			[LOGO, "/_emdash/api/media/file/../../auth/logout"],
			[LOGO, ""],
		]) {
			expect((await stored(url, file, admin)).data?.problem, file).toContain("could not be kept");
		}
		expect((await preview({}, admin)).images?.[0].file ?? null).toBeNull();

		// Choosing the picture again makes a new copy, which has to be added again.
		await stored(LOGO, LOGO_COPY, admin);
		expect((await preview({}, admin)).images?.[0].file).toBe(LOGO_COPY);
		await copy({ url: LOGO, files: files(5) }, admin);
		expect((await preview({}, admin)).images?.[0].file ?? null).toBeNull();
	});

	it("shows earlier logos and icons with the broadcasts they went out in, whatever is cleared", async () => {
		host = await createEnv({ settings: { previewPath: PATH, audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } }, logoUrl: LOGO, iconUrl: ICON } });
		const admin = await user("admin");
		const tab = async () => JSON.stringify(await host.admin.act("/overview", "refresh"));
		const saved = { base: "zinc", accent: "teal", font: "sans", radius: "small", icon: ICON };
		const NEEDS_PLUGIN = "Before you remove this plugin: some emails you have already sent load their logo or icon from it";
		await copy({ url: LOGO, files: files(1) }, admin);
		await copy({ url: ICON, files: files(2) }, admin);
		await stored(LOGO, LOGO_COPY, admin);
		await stored(ICON, ICON_COPY, admin);
		for (const broadcast of ["bc_1", "bc_2"]) {
			// The second one goes out after the choice was changed.
			if (broadcast === "bc_2") {
				expect(await tab()).not.toContain(NEEDS_PLUGIN);
				await host.admin.submit("/overview", "save_picture_home", { picture_home: "plugin" });
			}
			await respondBroadcast(host, broadcast);
			const id = await createEntry();
			await host.actions.content.publish("posts", id);
			await pressPanel(host, id, "send_now");
			expect((await host.inspect.storage.get<BroadcastRecord>("broadcasts", `posts:${id}`))?.status).toBe("sent");
		}
		// What is in use now is shown above.
		expect(await tab()).not.toContain("Earlier logos and icons");

		// One that was sent, and one that never was.
		const second = "/_emdash/api/media/file/second.png";
		await copy({ url: second, files: files(3) }, admin);
		expect((await save({ ...saved, logo: second }, admin)).data).toEqual({});
		expect((await save({ ...saved, logo: "" }, admin)).data).toEqual({});
		const shown = await tab();
		expect(shown).toContain("Earlier logos and icons");
		expect(shown).toMatch(/Sent in 2 broadcasts, last on \d+ \w+ \d{4}\. Loads from your media library and this plugin\./);
		expect(shown).toContain(NEEDS_PLUGIN);
		expect(shown).toContain("Not sent in a broadcast.");
		expect(shown.match(/"alt":"Earlier logo"/g)).toHaveLength(2);
		expect(shown).not.toContain("Earlier icon");

		// Its picture still loads, at the size it has in the email.
		const [, address] = /"type":"image","url":"([^"]+)","alt":"Earlier logo"/.exec(shown) ?? [];
		expect((await load(address)).status).toBe(200);

		// Going back to it takes it off the list, and brings the count back when it is replaced again.
		await save({ ...saved, logo: LOGO }, admin);
		expect(await tab()).not.toContain("Sent in 2 broadcasts");
		await save({ ...saved, logo: "" }, admin);
		for (const list of ["segments", "topics"]) await host.http.respond(`https://api.resend.com/${list}?limit=100`, json({ data: [], has_more: false }));
		await host.admin.act("/overview", "clear_broadcasts");
		expect(await tab()).toContain("Sent in 2 broadcasts");
	});

	it("says to keep the pictures of an email in the media library, only when it has any", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } }, resizer: true } });
		const KEEP = "Keep the pictures of this entry";
		await respondBroadcast(host);
		const plain = await createEntry();
		expect(JSON.stringify(await host.admin.loadEditorPanel(PANEL, "posts", plain))).not.toContain(KEEP);

		const id = await createEntry({ content: [paragraph("Look"), { _type: "image", _key: "i", asset: { _ref: "a", url: "/_emdash/api/media/file/a.jpg" } }] });
		expect(JSON.stringify(await host.admin.loadEditorPanel(PANEL, "posts", id))).toContain(KEEP);
		await host.actions.content.publish("posts", id);
		expect(JSON.stringify(await pressPanel(host, id, "send_now"))).toContain(KEEP);
		expect(drafts(host)[0].html).toContain("/_image?href=");
	});

	it("uses smaller pictures in entries once the page has seen that the site makes them", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const [admin, editor] = [await user("admin"), await user("editor")];
		const id = await createEntry({ content: [{ _type: "image", _key: "i", asset: { _ref: "a", url: "/_emdash/api/media/file/a.jpg" } }] });
		const entry = (as: User) => preview({ collection: "posts", entry: id }, as);
		expect((await entry(admin)).resizer).toBeNull();
		expect((await entry(editor)).resizer).toBeUndefined();
		expect((await entry(admin)).html).not.toContain("/_image?");

		expect((await press("preview/resizer", { works: true }, editor)).data?.problem).toContain("Only administrators");
		expect((await press("preview/resizer", { works: "yes" }, admin)).data?.problem).toBeTruthy();
		expect((await entry(admin)).resizer).toBeNull();

		expect((await press("preview/resizer", { works: true }, admin)).data).toEqual({});
		expect((await entry(editor)).html).toContain("/_image?");

		await press("preview/resizer", { works: false }, admin);
		expect((await entry(editor)).html).not.toContain("/_image?");
	});

	it("only takes small PNG files, for pictures of this site, from administrators", async () => {
		host = await createEnv();
		const [admin, editor] = [await user("admin"), await user("editor")];
		expect((await copy({ url: LOGO, files: files() }, editor)).data?.problem).toContain("Only administrators");
		expect((await copy({ url: LOGO, files: files() })).status).toBe(401);
		const { 32: _, ...missing } = files();
		for (const bad of [
			{ url: "https://cdn.example.com/a.png", files: files() },
			{ url: LOGO, files: missing },
			{ url: LOGO, files: { ...files(), 120: png(481, 120) } },
			{ url: LOGO, files: { ...files(), 40: png(160, 41) } },
			{ url: LOGO, files: { ...files(), 120: btoa("<svg onload=alert(1)>".repeat(3)) } },
			{ url: LOGO, files: { ...files(), 120: "not base64!" } },
			{ url: LOGO },
			{},
		]) {
			expect((await copy(bad, admin)).data?.problem).toContain("could not be read");
		}
		expect((await host.inspect.kv.list()).filter(({ id }) => id.startsWith("picture:"))).toEqual([]);
	});

	it("serves nothing but copies", async () => {
		host = await createEnv();
		for (const query of ["", "?id=nope", `?id=${"a".repeat(32)}`, "?id=cache:audience", "?id=1&id=2"]) {
			const response = await load(`/_emdash/api/plugins/broadcasts/picture${query}`);
			expect(response.status).toBe(404);
			await response.arrayBuffer();
		}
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
		expect(response.data).toEqual({ sentTo: "editor@example.com", sentAt: expect.any(String), wait: 60 });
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
		const picked = { sample: SAMPLE_BODY, accent: "teal", font: "serif" };
		expect((await send(picked, await user("editor"))).data?.problem).toContain("Only administrators");
		expect(emails()).toHaveLength(0);
		expect((await send(picked, await user("admin"))).data?.sentTo).toBe("admin@example.com");
		expect(emails()[0].html).toContain("#009689");
		expect(emails()[0].html).toContain("Georgia");
		expect((await host.inspect.setting("accentColor")) ?? null).toBeNull();
	});

	it("sends a scheduled broadcast as it was approved, and nothing once it is sent", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } } } });
		await respond();
		await respondBroadcast(host);
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		await pressPanel(host, id, "approve");
		await host.fixtures.plugin.setting("font", "serif");
		await send({ collection: "posts", entry: id }, await user("editor"));
		expect(emails()[0].html).not.toContain("Georgia");

		const other = await createEntry();
		await host.actions.content.publish("posts", other);
		await pressPanel(host, other, "send_now");
		expect((await send({ collection: "posts", entry: other }, await user("admin"))).data?.problem).toContain("An administrator can open");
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
		expect((await send(entry, editor)).data?.problem).toContain("no From email");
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

	it("says when the last test email went and how long is left", async () => {
		host = await createEnv();
		await respond();
		const entry = { collection: "posts", entry: await createEntry() };
		const admin = await user("admin");
		const shown = async () => ((await preview(entry, admin)) as Preview & { test?: { sentAt: string | null; wait: number } }).test;
		expect(await shown()).toEqual({ sentAt: null, wait: 0 });

		const first = (await send(entry, admin)).data as { sentAt: string; wait: number };
		expect(first.wait).toBeGreaterThan(58);
		expect((await shown())?.sentAt).toBe(first.sentAt);
		// Asked again too soon, which is not an attempt.
		expect((await send(entry, admin)).data).toMatchObject({ problem: expect.stringContaining("Try again in"), wait: expect.any(Number) });

		await endTestEmailWait(host);
		await host.http.respond("https://api.resend.com/emails", json({ message: "Domain is not verified" }, 403));
		expect((await send(entry, admin)).data?.problem).toBeTruthy();
		// The refused one is not the last that went.
		expect((await shown())?.sentAt).toBe(first.sentAt);

		// After an hour the button is back to normal.
		const ago = async (minutes: number) => {
			const at = new Date(Date.now() - minutes * 60_000).toISOString();
			await host.fixtures.plugin.kv(`state:last-test:${admin.id}`, at);
			return at;
		};
		const recent = await ago(59);
		expect((await shown())?.sentAt).toBe(recent);
		await ago(61);
		expect((await shown())?.sentAt).toBeNull();
	});

	it("says whether the sender's domain can show a logo, and shows it in the preview of an entry", async () => {
		host = await createEnv();
		const entry = { collection: "posts", entry: await createEntry() };
		const admin = await user("admin");
		const dns = (name: string) => `https://cloudflare-dns.com/dns-query?name=${name}&type=TXT`;
		const records = async (dmarc: string) => {
			await host.http.respond(dns("_dmarc.example.com"), json({ Status: 0, Answer: [{ type: 16, data: dmarc }] }));
			// A long record arrives in parts.
			await host.http.respond(dns("default._bimi.example.com"), json({ Status: 0, Answer: [{ type: 16, data: '"v=BIMI1; l=https://example.com/lo" "go.svg; a=https://example.com/c.pem"' }] }));
		};
		const sending = async () => JSON.stringify((await host.admin.loadPage("/overview")).blocks);
		const logo = async () => ((await preview(entry, admin)) as Preview & { senderLogo?: string }).senderLogo;
		expect(await sending()).toContain("example.com: not checked yet.");

		await records('"v=DMARC1; p=none;"');
		await host.admin.act("/overview", "check_domain", { value: "example.com" });
		expect(await sending()).toContain("Its DMARC policy is none");
		expect(await logo()).toBeUndefined();

		await records('"v=DMARC1; p=reject;"');
		await host.admin.act("/overview", "check_domain", { value: "example.com" });
		expect(await sending()).toContain("Inboxes that support BIMI can show your logo");
		expect(await logo()).toBe("https://example.com/logo.svg");

		const other = await host.admin.act("/overview", "check_domain", { value: "elsewhere.com" });
		expect(other.toast?.type).toBe("error");
	});

	it("reads the records of the registered domain for a domain under it", async () => {
		expect(["news@example.com", "News <hi@News.Example.co.uk>", "nobody"].map(domainOf)).toEqual(["example.com", "news.example.co.uk", null]);
		expect(["news.example.co.uk", "a.b.example.com", "example.org.uk"].map(registeredDomain)).toEqual(["example.co.uk", "example.com", "example.org.uk"]);
		const answers: Record<string, string> = { "_dmarc.example.co.uk": '"v=DMARC1; p=reject; sp=none"', "default._bimi.example.co.uk": '"v=BIMI1; l=http://example.co.uk/logo.svg"' };
		const client = {
			fetch: async (url: string) => {
				const data = answers[new URL(url).searchParams.get("name")!];
				return new Response(JSON.stringify(data ? { Status: 0, Answer: [{ type: 16, data }] } : { Status: 3 }));
			},
		};
		// The policy for domains under it counts, and a logo has to be at an https address.
		const check = await lookUp(client, "news.example.co.uk");
		expect(check).toMatchObject({ policy: "none", enforced: false });
		expect(check.logo).toBeUndefined();
		expect(await lookUp(client, "example.co.uk")).toMatchObject({ policy: "reject", enforced: true });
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
		expect(previewLinks(await host.admin.loadEditorPanel(PANEL, "posts", id))).toEqual([]);
		// Only the one that turns the page on.
		expect(previewLinks(before).map(({ searchParams }) => searchParams.get("setup"))).toEqual([PATH]);
		expect(JSON.stringify(before)).toContain(PROMPT);
		expect(JSON.stringify(before)).toMatch(/blob\/broadcasts%40\d+\.\d+\.\d+\/examples\/README\.md/);

		const bad = await host.admin.submit("/overview", "save_preview_page", { preview_path: "https://example.com/x" });
		expect(bad.toast?.type).toBe("error");
		const after = await host.admin.submit("/overview", "save_preview_page", { preview_path: PATH });
		expect(after.toast?.type).toBe("success");
		expect(JSON.stringify(after)).not.toContain(PROMPT);
		expect(JSON.stringify(after)).toContain("Open appearance");
		const [brand] = previewLinks(after);
		expect(brand.pathname).toBe(PATH);
		expect([...brand.searchParams.keys()]).toEqual(["plugin"]);

		const off = await host.admin.submit("/overview", "save_preview_page", { preview_path: "" });
		// Someone who turned it off is not asked again, and can turn it on where they turned it off.
		expect(previewLinks(off)).toEqual([]);
		expect(JSON.stringify(off)).not.toContain(PROMPT);
		expect(JSON.stringify(off)).toContain("You turned that page off.");
	});

	it("turns the page on when an administrator opens it for the first time, and checks that before it says so", async () => {
		host = await createEnv();
		const load = async () => (await host.admin.loadPage("/overview")).blocks;
		const openTab = (blocks: Awaited<ReturnType<typeof load>>) => {
			const tabs = blocks.find((block) => block.type === "tab");
			return tabs?.panels[tabs.default_tab ?? 0].label;
		};
		// The last thing to set up is above the tabs, whichever one is open, and there is one thing to copy.
		const blocks = await load();
		expect(openTab(blocks)).toBe("Overview");
		expect(JSON.stringify(blocks.slice(0, blocks.findIndex((block) => block.type === "tab")))).toContain(PROMPT);
		expect(JSON.stringify(blocks).match(/"command_line"/g)).toHaveLength(1);
		const early = await host.admin.act("/overview", "check_page");
		expect(early.toast).toMatchObject({ type: "error", message: expect.stringContaining("Press Open the page first") });
		const [, address] = /"label":"Open the page","target":\{"kind":"external","url":"([^"]+)"\},"appearance":"primary"/.exec(JSON.stringify(early)) ?? [];
		const link = new URL(address);
		expect(link.pathname).toBe(PATH);
		expect(link.searchParams.get("plugin")).toBe("broadcasts");

		// The page passes on everything in its address but the plugin, and adds its version.
		link.searchParams.delete("plugin");
		const query = { ...Object.fromEntries(link.searchParams), page: PAGE_VERSION };
		const admin = await user("admin");
		await preview(query, await user("editor"));
		await preview({ page: PAGE_VERSION }, admin);
		await preview({ setup: PATH }, admin);
		await preview({ ...query, setup: "https://example.com/x" }, admin);
		expect((await host.inspect.setting("previewPath")) ?? "").toBe("");
		expect((await preview(query, admin)).problem).toBeUndefined();
		expect(await host.inspect.setting("previewPath")).toBe(PATH);

		const found = await host.admin.act("/overview", "check_page");
		expect(found.toast).toMatchObject({ type: "success", message: expect.stringContaining("Your page works") });
		expect(JSON.stringify(found)).toContain("Open appearance");
		expect(JSON.stringify(found)).not.toContain("Open the page");
		expect(openTab(await load())).toBe("Overview");

		// It does not change an address that is set, and someone who turned the page off is not sent to it each time.
		await preview({ ...query, setup: "/emails" }, admin);
		expect(await host.inspect.setting("previewPath")).toBe(PATH);
		await host.admin.submit("/overview", "save_preview_page", { preview_path: "" });
		expect(openTab(await load())).toBe("Overview");
	});

	it("shows the design that is saved, next to the button that opens the page", async () => {
		host = await createEnv({ settings: { previewPath: PATH, previewPageVersion: PAGE_VERSION, baseColor: "olive", accentColor: "teal", font: "serif", radius: "large", logoUrl: "/_emdash/api/media/file/logo.png", iconUrl: "/_emdash/api/media/file/icon.png" } });
		const tab = async () => JSON.stringify(await host.admin.act("/overview", "refresh"));
		const shown = await tab();
		const NAMES = '"fields":[{"label":"Base colour","value":"Olive"},{"label":"Accent colour","value":"Teal"},{"label":"Font","value":"Serif"},{"label":"Corner radius","value":"Large"}]';
		expect(shown).toContain(NAMES);
		// With one picture of them together, which the preview page draws.
		const pictures = (view: string) => [...view.matchAll(/"url":"\/email-preview\?(draw=[^"]*)"/g)].map(([, query]) => Object.fromEntries(new URLSearchParams(query)));
		expect(pictures(shown)).toEqual([
			{ draw: "design", font: "serif", radius: "999", light: expect.stringMatching(/^#009689(,#[0-9a-f]{6}){4}$/), dark: expect.stringMatching(/^#00d5be(,#[0-9a-f]{6}){4}$/) },
		]);
		// Without copies EmDash can only show the originals.
		expect(shown).toContain('"type":"image","url":"/_emdash/api/media/file/logo.png"');
		expect(shown).toContain('"type":"image","url":"/_emdash/api/media/file/icon.png"');
		// The footer message is words, not design, and is only on the preview page.
		expect(shown).not.toContain("because you subscribed to");

		// EmDash refuses the whole page when it has a picture of another site.
		await host.fixtures.plugin.setting("logoUrl", "https://cdn.example.com/old.png");
		const changed = await tab();
		expect(changed).not.toContain("cdn.example.com");
		expect(changed).toContain('"text":"No logo chosen"');

		await host.fixtures.plugin.setting("logoUrl", "");
		const empty = await tab();
		expect(empty).toContain('"text":"No logo chosen"');
		expect(pictures(empty)[0]).toEqual({ draw: "empty", role: "logo" });

		// The page may not be there before it is opened, and an older one cannot draw this, so there are only names.
		for (const version of ["", OLD]) {
			await host.fixtures.plugin.setting("previewPageVersion", version);
			const plain = await tab();
			expect(plain).toContain(NAMES);
			expect(pictures(plain)).toEqual([]);
		}
	});

	it("links to the entry from the panel once its choices are saved, until it is sent", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		await respondBroadcast(host);
		const id = await createEntry();
		const expectLink = (view: unknown) => {
			const links = previewLinks(view);
			expect(links).toHaveLength(1);
			expect(Object.fromEntries(links[0].searchParams)).toEqual({
				plugin: "broadcasts",
				collection: "posts",
				entry: id,
			});
		};
		// Edit, as no segment is chosen yet. There is nothing to test before there is.
		expect(previewLinks(await host.admin.loadEditorPanel(PANEL, "posts", id))).toEqual([]);
		const values = { segment: SEGMENT_ID, topic: TOPIC_ID, subject: "", preheader: "" };
		expectLink(await host.admin.submitEditorPanel(PANEL, "posts", id, "save", values));
		await host.actions.content.schedule("posts", id, new Date(Date.now() + 3_600_000).toISOString());
		expectLink(await pressPanel(host, id, "approve"));
		await host.actions.content.unschedule("posts", id);
		await host.actions.content.publish("posts", id);
		expectLink(await host.admin.loadEditorPanel(PANEL, "posts", id));
		expect(previewLinks(await pressPanel(host, id, "send_now"))).toEqual([]);
	});
});

describe("version of the preview page", () => {
	const TITLE = ": one step left";
	const appearance = async () => JSON.stringify(await host.admin.loadPage("/overview"));

	it("tells administrators about a newer page, on the page and above the tabs, until they open the new one", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const admin = await user("admin");
		// Nothing is known about the page before it is opened.
		expect(await appearance()).not.toContain(TITLE);

		expect((await preview({ page: OLD }, admin)).update?.title).toContain(TITLE);
		const tab = await appearance();
		// Above the tabs, so it is there whichever one is open.
		const { blocks } = await host.admin.loadPage("/overview");
		expect(blocks.find((block) => block.type === "banner")?.title).toContain(TITLE);
		expect(tab).toContain(TITLE);
		expect(JSON.stringify(blocks.slice(0, blocks.findIndex((block) => block.type === "tab")))).toContain(PROMPT);
		expect(tab.match(/"command_line"/g)).toHaveLength(1);
		expect(tab).toContain("examples/README.md#update-it-yourself");

		const current = await preview({ page: PAGE_VERSION }, admin);
		expect(current.update).toBeUndefined();
		expect(current.note).not.toContain(TITLE);
		expect(await appearance()).not.toContain(TITLE);
	});

	it("keeps the big message off the email of an entry", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const shown = await preview({ collection: "posts", entry: await createEntry(), page: PAGE_VERSION }, await user("admin"));
		expect(shown.update).toBeUndefined();
	});

	it("learns from the page that it was replaced, without anyone opening it, and only with the secret", async () => {
		host = await createEnv({ settings: { previewPath: PATH, previewPageVersion: OLD } });
		const load = async () => (await host.admin.loadPage("/overview")).blocks;
		// Out of date, so the settings ask the page by showing it as a picture.
		expect((await load()).at(-1)?.type).toBe("image");
		expect(JSON.stringify(await load())).toContain("reload this page and press Check again");
		const kv = new Map<string, unknown>();
		const ctx = { plugin: { id: "test" }, kv: { get: async (key: string) => kv.get(key) ?? null, set: async (key: string, value: unknown) => void kv.set(key, value) } } as unknown as PluginContext;
		const check = (previewPageVersion: string) => pageCheck(ctx, { previewPath: PATH, previewPageVersion } as Settings);
		// Nobody has opened it yet, so it may not be there.
		expect(await check("")).toEqual([]);
		const [picture] = (await check(OLD)) as Array<{ url: string }>;
		const asked = new URL(picture.url, "https://example.com");
		expect(asked.pathname).toBe(PATH);
		expect(asked.searchParams.get("plugin")).toBe("test");
		// The secret the fake above made, stored where the route looks for it.
		await host.fixtures.plugin.kv("state:page-check", asked.searchParams.get("check")!);

		// What the page sends the browser to.
		const answer = (check: string, more: Record<string, string> = { tagline: " A tagline ", form: "false" }) =>
			host.actions.routes.request("page-check", { method: "GET", url: `https://example.com/?${new URLSearchParams({ check, page: PAGE_VERSION, ...more })}` });

		expect((await answer("guess")).status).toBe(404);
		expect(await host.inspect.setting("previewPageVersion")).toBe(OLD);
		const response = await answer(asked.searchParams.get("check")!);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(await host.inspect.setting("previewPageVersion")).toBe(PAGE_VERSION);
		expect(await host.inspect.setting("siteTagline")).toBe("A tagline");
		expect(await host.inspect.setting("signUpForm")).toBe(false);
		// The secret works once.
		expect((await answer(asked.searchParams.get("check")!)).status).toBe(404);
		// The settings go on asking, for a tagline that has changed.
		const after = await load();
		expect(JSON.stringify(after)).not.toContain(TITLE);
		const again = new URL((after.at(-1) as { url: string }).url, "https://example.com").searchParams.get("check")!;
		expect(again).not.toBe(asked.searchParams.get("check"));
		// An older copy of the page does not know these, which is not the same as having none. Nor does this one for someone who is
		// not logged in.
		await (await answer(again, { form: "" })).arrayBuffer();
		expect(await host.inspect.setting("siteTagline")).toBe("A tagline");
		expect(await host.inspect.setting("signUpForm")).toBe(false);
	});

	it("does not tell editors, who cannot change the site", async () => {
		host = await createEnv({ settings: { previewPath: PATH } });
		const id = await createEntry();
		const email = await preview({ collection: "posts", entry: id, page: OLD }, await user("editor"));
		expect(JSON.stringify(email)).not.toContain(TITLE);
		expect(await appearance()).toContain(TITLE);
	});

	it("starts over when the address of the page changes", async () => {
		host = await createEnv({ settings: { previewPath: PATH, previewPageVersion: OLD } });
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
		const { title, text, prompt } = update(OLD)!;
		expect(prompt).toContain("broadcasts%409.9.9/examples/README.md");
		expect(title).toBe("Version 9.9.9: one step left");
		// A second number would look like a second thing to keep up to date.
		expect(text).not.toMatch(/\d+\.\d+\.\d+/);
		expect(text).toContain("pass common accessibility checks");
	});

	it("reads the version a page says, and nothing else", () => {
		expect(["1.0.0", "1.2.30"].map(pageVersion)).toEqual(["1.0.0", "1.2.30"]);
		for (const value of [undefined, "", "x", "1", 4, "1.5", "1e9", "1.2.3-beta", "<b>"]) expect(pageVersion(value), String(value)).toBe("");
	});

	it("compares versions as numbers", () => {
		expect(isOlder("0.9.0", "0.14.0")).toBe(true);
		expect(isOlder("0.14.0", "0.9.0")).toBe(false);
		expect(isOlder("0.14.0", "0.14.0")).toBe(false);
		expect(isOlder("0.14.9", "1.0.0")).toBe(true);
	});
});

describe("addresses", () => {
	it("only takes a path on this site for a picture, however a browser would read it", () => {
		for (const path of ["/logo.png", "/_emdash/api/media/file/a.png"]) expect(isSitePath(path), path).toBe(true);
		for (const other of ["//evil.example/a.png", "/\\evil.example/a.png", "/\t/evil.example/a.png", "/\n/evil.example", "https://evil.example/a.png", "logo.png"]) {
			expect(isSitePath(other), JSON.stringify(other)).toBe(false);
		}
	});

	it("links a translated entry to its own language, as EmDash does once it is published", async () => {
		const link = (entry: object, collection: object = {}, published: string | null = null) =>
			resolveEntryUrl(
				{ site: { locale: "en" }, content: { getPublicUrl: async () => published } } as unknown as PluginContext,
				{ slug: "posts", routable: true, urlPattern: "/posts/{slug}", ...collection } as unknown as Parameters<typeof resolveEntryUrl>[1],
				{ id: "1", slug: "x", status: "scheduled", data: {}, ...entry },
				"https://example.com",
			);
		expect(await link({ locale: "en" })).toBe("https://example.com/posts/x");
		expect(await link({ locale: "fr" })).toBe("https://example.com/fr/posts/x");
		expect(await link({ locale: "fr" }, { urlPattern: "/{locale}/news/{slug}" })).toBe("https://example.com/fr/news/x");
		expect(await link({}, { urlPattern: "/{year}/{slug}" })).toBeNull();
		expect(await link({}, { routable: false })).toBeNull();
		expect(await link({ status: "published" }, {}, "https://old.example.com/site/fr/posts/x")).toBe("https://example.com/site/fr/posts/x");
	});

	it("refuses a request that is far too large", async () => {
		host = await createEnv();
		const response = await host.actions.routes.request("preview/save", {
			method: "POST",
			url: "https://example.com/_emdash/api/plugins/broadcasts/preview/save",
			headers: { "X-EmDash-Request": "1" },
			body: { base: "x".repeat(70_000) },
			user: await user("admin"),
		});
		expect(response.status).toBe(413);
		await response.text();
	});
});
