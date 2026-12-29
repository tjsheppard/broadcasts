import { afterEach, describe, expect, it } from "vitest";
import type { PluginRuntimeTestHost } from "@emdash-cms/plugin-test";
import page from "../examples/email-preview.astro?raw";
import component from "../examples/sign-up/SignUp.astro?raw";
import block from "../examples/sign-up/sign-up.ts?raw";
import { createResendClient } from "../src/lib/providers/resend";
import { PAGE_VERSION } from "../src/lib/preview-page";
import { createEnv, json, SEGMENT_ID, TOPIC_ID } from "./helpers";

let host: PluginRuntimeTestHost;
afterEach(async () => {
	await host?.dispose();
});

const VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const EMAILS = "https://api.resend.com/emails";
const CONTACTS = "https://api.resend.com/contacts";
const KEY = "a-key-for-the-tests";

/** Everything the form needs. A second collection would make people choose. */
async function openForm(settings: Record<string, unknown> = {}) {
	host = await createEnv({
		settings: { signUpCollections: ["posts"], turnstileSiteKey: "0x4site", privacyUrl: "/privacy", audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } }, ...settings },
	});
	await host.actions.plugin.updateSettings({ turnstileSecret: "0x4secret" });
	await host.fixtures.plugin.kv("state:sign-up-key", KEY);
}

const TOPICS = "https://api.resend.com/topics?limit=100";
/** A second collection with an audience of its own. */
async function addEvents(topicId: string) {
	await host.fixtures.collection({ slug: "events", label: "Events", supports: ["drafts"], routable: true, urlPattern: "/events/{slug}", fields: [{ slug: "title", label: "Title", type: "string" }] });
	const audiences = { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID }, events: { segmentId: "seg_2", topicId } };
	for (const [key, value] of Object.entries({ enabledCollections: ["posts", "events"], signUpCollections: ["posts", "events"], audiences })) await host.fixtures.plugin.setting(key, value);
}

/** Outside Cloudflare, EmDash only believes a header with the visitor's address when it is told to. */
process.env.EMDASH_TRUSTED_PROXY_HEADERS = "x-visitor";

async function call(route: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
	const response = await host.actions.routes.request(route, {
		method: body ? "POST" : "GET",
		url: `https://example.com/_emdash/api/plugins/broadcasts/${route}`,
		headers,
		...(body ? { body } : {}),
	});
	expect(response.status).toBe(200);
	return ((await response.json()) as { data: unknown }).data;
}

/** Signs up the way the form does. `isHuman` is what Turnstile says of the visitor. */
async function signUp(values: Record<string, unknown> = {}, isHuman = true, ip = "") {
	// Each answer is for one request.
	await host.http.respond(VERIFY, json(isHuman ? { success: true } : { success: false, "error-codes": ["timeout-or-duplicate"] }));
	await host.http.respond(EMAILS, json({ id: "em_1" }));
	return call("sign-up", { email: "visitor@example.org", lists: ["posts"], token: "from-turnstile", page: "/news?from=home", website: "", ...values }, ip ? { "x-visitor": ip } : {});
}
const asked = (url: string) => host.http.requests().filter((request) => request.url.startsWith(url));
const sent = (url: string) => asked(url).filter(({ method }) => method !== "GET").map(({ body }) => JSON.parse(new TextDecoder().decode(body)));

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** A link as the plugin makes it, or as someone with another key would. */
async function tokenOf(claim: Record<string, unknown>, key = KEY): Promise<string> {
	const utf8 = (text: string) => new TextEncoder().encode(text);
	const body = base64(utf8(JSON.stringify({ email: "visitor@example.org", lists: ["posts"], until: Date.now() + 60_000, ...claim })));
	const imported = await crypto.subtle.importKey("raw", utf8(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	return `${body}.${base64(new Uint8Array(await crypto.subtle.sign("HMAC", imported, utf8(body))))}`;
}

describe("the form", () => {
	it("says what it needs to draw itself, and no more", async () => {
		await openForm();
		const form = await call("sign-up/form");
		expect(form).toMatchObject({ lists: [{ value: "posts", label: "Weekly" }], siteKey: "0x4site", privacyUrl: "/privacy" });
		expect(JSON.stringify(form)).not.toMatch(/secret|seg_1|top_1|re_test/);
	});

	it("has the saved design, for the button and the card on a light and a dark page", async () => {
		await openForm({ baseColor: "olive", accentColor: "teal", radius: "large" });
		expect(await call("sign-up/form")).toMatchObject({
			light: ["#009689", expect.any(String), "#fbfbf9", "#2b2b22", "#e8e8e3"],
			dark: ["#00d5be", "#0c0c09", "#1d1d16", "#e8e8e3", "#474739"],
			radius: "999px",
		});
	});

	it("has the words from Appearance, and none until there are some", async () => {
		await openForm();
		expect((await call("sign-up/form")).words).toEqual({});
		await host.fixtures.plugin.setting("signUpWords", { heading: "Join us" });
		expect((await call("sign-up/form")).words).toEqual({ heading: "Join us" });
	});

	it("has a form to begin with, and those from Appearance after that", async () => {
		await openForm();
		// No topics means all of them.
		expect((await call("sign-up/form")).forms).toEqual([{ id: "default", name: "Default", layout: "inline", topics: [] }]);
		const forms = [{ id: "default", name: "Newsletter", layout: "card", topics: ["posts"] }, { id: "events", name: "Events", layout: "side", topics: ["events"] }];
		await host.fixtures.plugin.setting("signUpForms", forms);
		expect((await call("sign-up/form")).forms).toEqual(forms);
	});

	it("uses the name of the collection while the topics cannot be loaded", async () => {
		await openForm();
		await host.fixtures.plugin.kv("cache:audience", { segments: [], topics: [], fetchedAt: Date.now() });
		expect((await call("sign-up/form")).lists).toEqual([{ value: "posts", label: "Posts" }]);
	});

	it("offers collections with the same topic as one", async () => {
		await openForm();
		await addEvents(TOPIC_ID);
		expect((await call("sign-up/form")).lists).toEqual([{ value: "posts", label: "Weekly" }]);
		expect(await signUp({ lists: [] })).toEqual({});
		const [{ text }] = sent(EMAILS);
		expect(text).toContain("to email you: Weekly.");
		// They join both.
		await host.http.respond(`${CONTACTS}/visitor%40example.org`, json({ name: "not_found", message: "Contact not found" }, 404));
		await host.http.respond(TOPICS, json({ data: [{ id: TOPIC_ID, name: "Weekly" }], has_more: false }));
		await host.http.respond(CONTACTS, json({ id: "c_1" }));
		expect(await call("sign-up/confirm", { token: /#broadcasts=(\S+)/.exec(text)![1] })).toEqual({});
		expect(sent(CONTACTS)[0]).toMatchObject({ segments: [{ id: SEGMENT_ID }, { id: "seg_2" }], topics: [{ id: TOPIC_ID, subscription: "opt_in" }] });
	});

	it("stays hidden, and takes nobody, until everything is set up", async () => {
		for (const missing of [{ signUpCollections: [] }, { turnstileSiteKey: "" }, { fromAddress: "" }, { audiences: { posts: { segmentId: SEGMENT_ID } } }, { enabledCollections: [] }]) {
			await openForm(missing);
			// Editors can already choose a form.
			expect(await call("sign-up/form")).toEqual({ lists: [], forms: [expect.objectContaining({ id: "default" })] });
			expect(await signUp()).toEqual({ problem: "closed" });
			expect(asked(EMAILS)).toHaveLength(0);
			await host.dispose();
		}
	});
});

describe("signing up", () => {
	it("sends one email with a link, and adds nobody yet", async () => {
		await openForm();
		expect(await signUp()).toEqual({});
		expect(sent(VERIFY)[0]).toMatchObject({ secret: "0x4secret", response: "from-turnstile" });
		const [email] = sent(EMAILS);
		expect(email).toMatchObject({ from: "News <news@example.com>", to: ["visitor@example.org"], subject: "Confirm your subscription to News" });
		expect(email.text).toMatch(/https:\/\/example\.com\/news\?from=home#broadcasts=[\w-]+\.[\w-]+/);
		expect(email.html).not.toMatch(/unsubscribe/i);
		expect(asked(CONTACTS)).toHaveLength(0);
	});

	it("only links to the site itself", async () => {
		await openForm();
		await signUp({ page: "https://evil.example/" });
		await signUp({ page: "//evil.example/" });
		expect(sent(EMAILS)).toHaveLength(2);
		for (const { text } of sent(EMAILS)) {
			expect(text).toContain("https://example.com/#broadcasts=");
			expect(text).not.toContain("evil.example");
		}
	});

	it("refuses bots, wrong addresses and more than one address", async () => {
		await openForm();
		expect(await signUp({ website: "https://spam.example" })).toEqual({});
		for (const email of ["", "nobody", "a@example.org, b@example.org", "a@example.org\nBcc: b@example.org", 5]) expect(await signUp({ email })).toEqual({ problem: "email" });
		expect(asked(VERIFY)).toHaveLength(0);
		expect(asked(EMAILS)).toHaveLength(0);
	});

	it("refuses who Turnstile refuses", async () => {
		await openForm();
		expect(await signUp({}, false)).toEqual({ problem: "robot" });
		expect(asked(EMAILS)).toHaveLength(0);
	});

	it("sends one address three links a day, however it is written", async () => {
		await openForm();
		for (const email of ["visitor@example.org", "Visitor@Example.org", "visitor@example.org"]) expect(await signUp({ email })).toEqual({});
		expect(await signUp()).toEqual({ problem: "sent" });
		expect(await signUp({ email: "other@example.org" })).toEqual({});
		expect(sent(EMAILS)).toHaveLength(4);
		// What is kept says nothing about who it was.
		expect(JSON.stringify((await host.inspect.kv.list()).filter(({ id }) => id === "state:sign-ups"))).not.toContain("example.org");
	});

	it("takes 40 sign-ups an hour from one network", async () => {
		await openForm();
		for (let i = 0; i < 40; i++) expect(await signUp({ email: `visitor${i}@example.org` }, true, "192.0.2.1")).toEqual({});
		expect(sent(VERIFY)[0].remoteip).toBe("192.0.2.1");
		expect(await signUp({ email: "last@example.org" }, true, "192.0.2.1")).toEqual({ problem: "busy" });
		expect(await signUp({ email: "last@example.org" }, true, "192.0.2.2")).toEqual({});
		expect(JSON.stringify(await host.inspect.kv.list())).not.toContain("192.0.2");
	});

	it("asks which one when there are several", async () => {
		await openForm();
		await addEvents("top_2");
		expect((await call("sign-up/form")).lists).toHaveLength(2);
		expect(await signUp({ lists: [] })).toEqual({ problem: "lists" });
		expect(await signUp({ lists: ["pages"] })).toEqual({ problem: "lists" });
		expect(await signUp({ lists: ["events"] })).toEqual({});
		expect(sent(EMAILS)[0].text).toContain("to email you: Events.");
	});

	it("takes a form for one topic, while the site offers more", async () => {
		await openForm();
		await addEvents("top_2");
		expect(await signUp({ lists: ["posts"] })).toEqual({});
		const [{ text }] = sent(EMAILS);
		expect(text).toContain("to email you: Weekly.");
		await host.http.respond(`${CONTACTS}/visitor%40example.org`, json({ name: "not_found", message: "Contact not found" }, 404));
		await host.http.respond(TOPICS, json({ data: [{ id: TOPIC_ID, name: "Weekly" }, { id: "top_2", name: "Events" }], has_more: false }));
		await host.http.respond(CONTACTS, json({ id: "c_1" }));
		expect(await call("sign-up/confirm", { token: /#broadcasts=(\S+)/.exec(text)![1] })).toEqual({});
		expect(sent(CONTACTS)[0]).toMatchObject({ segments: [{ id: SEGMENT_ID }], topics: [{ id: TOPIC_ID, subscription: "opt_in" }, { id: "top_2", subscription: "opt_out" }] });
	});
});

describe("confirming", () => {
	it("adds the person of the link", async () => {
		await openForm();
		await host.http.respond(`${CONTACTS}/visitor%40example.org`, json({ name: "not_found", message: "Contact not found" }, 404));
		await host.http.respond(CONTACTS, json({ id: "c_1" }));
		await signUp();
		// Asked again, as someone new is left out of every other topic.
		await host.http.respond(TOPICS, json({ data: [{ id: TOPIC_ID, name: "Weekly" }], has_more: false }));
		const [, token] = /#broadcasts=(\S+)/.exec(sent(EMAILS)[0].text)!;
		expect(await call("sign-up/confirm", { token })).toEqual({});
		expect(sent(CONTACTS)).toEqual([{ email: "visitor@example.org", unsubscribed: false, segments: [{ id: SEGMENT_ID }], topics: [{ id: TOPIC_ID, subscription: "opt_in" }] }]);
	});

	it("refuses a link that is old, changed or made by someone else", async () => {
		await openForm();
		const good = await tokenOf({});
		const other = await tokenOf({ email: "someone@example.org" }, "another key");
		for (const token of ["", "x", "x.y", await tokenOf({ until: Date.now() - 1 }), other, `${other.split(".")[0]}.${good.split(".")[1]}`]) {
			expect(await call("sign-up/confirm", { token })).toEqual({ problem: "expired" });
		}
		expect(asked(CONTACTS)).toHaveLength(0);
	});

	it("adds nobody to a collection that is no longer offered", async () => {
		await openForm({ signUpCollections: [] });
		expect(await call("sign-up/confirm", { token: await tokenOf({}) })).toEqual({ problem: "closed" });
		expect(asked(CONTACTS)).toHaveLength(0);
	});
});

describe("adding someone to the lists", () => {
	/** Answers each request with what is given for it, and says what was changed. */
	async function subscribe(answers: Record<string, unknown>) {
		const changes: Array<[string, unknown]> = [];
		const http = {
			async fetch(url: string, init?: RequestInit) {
				const path = url.replace("https://api.resend.com", "").replace(/\?.*/, "");
				if (init?.method !== "GET") {
					changes.push([`${init?.method} ${path}`, init?.body ? JSON.parse(String(init.body)) : undefined]);
					return json({ id: "x" });
				}
				return path in answers ? json(answers[path]) : json({ name: "not_found", message: "Not found" }, 404);
			},
		};
		await createResendClient(http, "key", async () => {}).subscribe("a@b.c", ["seg_1"], ["top_1"]);
		return changes;
	}
	const TOPICS = { "/topics": { data: [{ id: "top_1", name: "News" }, { id: "top_2", name: "Events" }], has_more: false } };
	const PATH = "/contacts/a%40b.c";
	const [IN, OUT] = [{ id: "top_1", subscription: "opt_in" }, { id: "top_2", subscription: "opt_out" }];

	it("gives someone new only what they asked for", async () => {
		expect(await subscribe(TOPICS)).toEqual([["POST /contacts", { email: "a@b.c", unsubscribed: false, segments: [{ id: "seg_1" }], topics: [IN, OUT] }]]);
	});

	it("leaves the other subjects of a subscriber alone", async () => {
		const known = { ...TOPICS, [PATH]: { unsubscribed: false }, [`${PATH}/segments`]: { data: [{ id: "seg_1" }], has_more: false } };
		expect(await subscribe(known)).toEqual([[`PATCH ${PATH}/topics`, [IN]]]);
	});

	it("does not bring back what someone had left", async () => {
		const left = { ...TOPICS, [PATH]: { unsubscribed: true }, [`${PATH}/segments`]: { data: [], has_more: false } };
		expect(await subscribe(left)).toEqual([[`PATCH ${PATH}/topics`, [IN, OUT]], [`POST ${PATH}/segments/seg_1`, undefined], [`PATCH ${PATH}`, { unsubscribed: false }]]);
	});
});

describe("the Sign-up tab", () => {
	const submit = async (action: string, values: Record<string, unknown>) => (await host.admin.submit("/overview", action, values)).toast;

	it("says what is missing, and saves what people can sign up for", async () => {
		await openForm({ signUpCollections: [], turnstileSiteKey: "" });
		expect(JSON.stringify(await host.admin.loadPage("/overview"))).toContain("Visitors do not see the form until you have added a tick beside a collection below and both Turnstile keys.");
		expect((await submit("save_sign_up", { sign_up_collections: ["posts", "unknown"], privacy_url: "javascript:alert(1)" }))?.type).toBe("error");
		expect((await submit("save_sign_up", { sign_up_collections: ["posts", "unknown"], privacy_url: "https://example.com/privacy" }))?.type).toBe("success");
		expect(await host.inspect.setting("signUpCollections")).toEqual(["posts"]);
	});

	it("says where to go first while no collection can be ticked", async () => {
		await openForm({ audiences: { posts: { segmentId: SEGMENT_ID } } });
		const page = JSON.stringify(await host.admin.loadPage("/overview"));
		expect(page).toContain("until you have added a default segment and topic in the Collections tab.");
		expect(page).toContain("You can tick a collection here once it has a default segment and topic in the Collections tab. Posts has no topic.");
		expect(page).not.toContain("sign_up_collections");
		await host.dispose();
		// One is ready, and the other is not.
		await openForm();
		await addEvents("");
		expect(JSON.stringify(await host.admin.loadPage("/overview"))).toContain("in the Collections tab. Events has no topic.");
	});

	it("saves a segment and a topic that are chosen one at a time", async () => {
		// EmDash leaves out the fields that a form did not have when it was first drawn.
		await openForm({ audiences: {} });
		const saved = () => host.inspect.setting("audiences");
		expect((await submit("save_collection:posts", { segment: SEGMENT_ID }))?.type).toBe("success");
		expect(await saved()).toEqual({ posts: { segmentId: SEGMENT_ID } });
		expect((await submit("save_collection:posts", { segment: SEGMENT_ID, topic: TOPIC_ID }))?.type).toBe("success");
		expect(await saved()).toEqual({ posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } });
		// Neither is there when they could not be loaded.
		expect((await submit("save_collection:posts", { collection_name: "News" }))?.type).toBe("success");
		expect(await saved()).toEqual({ posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } });
	});

	it("shows what visitors see instead of the collection", async () => {
		await openForm();
		expect(JSON.stringify(await host.admin.loadPage("/overview"))).toContain('Posts, shown as \\"Weekly\\"');
	});

	it("only has a step for the form when the site does not have it and people should be able to sign up", async () => {
		await openForm({ previewPath: "/email-preview", previewPageVersion: PAGE_VERSION });
		const page = async () => JSON.stringify(await host.admin.loadPage("/overview"));
		const STEP = "One step left";
		// Not known yet.
		expect(await page()).not.toContain(STEP);
		await host.fixtures.plugin.setting("signUpForm", false);
		expect(await page()).toContain(`${STEP}: add the sign-up form`);
		expect(await page()).toContain("Your site does not have the form yet. Once");
		await host.fixtures.plugin.setting("signUpCollections", []);
		expect(await page()).not.toContain(STEP);
		await host.fixtures.plugin.setting("signUpCollections", ["posts"]);
		await host.fixtures.plugin.setting("signUpForm", true);
		expect(await page()).not.toContain(STEP);
		expect(await page()).toContain("Your site has the form.");
	});

	it("checks the secret key with Cloudflare, and never shows it again", async () => {
		await openForm({ turnstileSiteKey: "" });
		await host.http.respond(VERIFY, json({ success: false, "error-codes": ["invalid-input-secret"] }));
		expect((await submit("save_turnstile", { site_key: "0x4new", turnstile_secret: "0x4wrong" }))?.message).toContain("Cloudflare does not know this secret key");
		expect((await host.inspect.setting("turnstileSiteKey")) ?? "").toBe("");
		await host.http.respond(VERIFY, json({ success: false, "error-codes": ["invalid-input-response"] }));
		expect((await submit("save_turnstile", { site_key: "0x4new", turnstile_secret: "0x4right" }))?.type).toBe("success");
		// An empty field keeps the key.
		expect((await submit("save_turnstile", { site_key: "0x4new", turnstile_secret: "" }))?.type).toBe("success");
		await signUp();
		expect(sent(VERIFY).at(-1).secret).toBe("0x4right");
		expect(JSON.stringify(await host.admin.loadPage("/overview"))).not.toContain("0x4right");
	});
});

describe("the files for the site", () => {
	it("uses the same names as the plugin", () => {
		for (const name of ['"sign-up/form"', '"sign-up"', '"sign-up/confirm"']) expect(component).toContain(name);
		expect(block).toContain('type: "broadcasts-sign-up"');
		// How the preview page finds out whether the site has the form.
		for (const file of [block, page]) expect(file).toContain('"broadcasts-sign-up"');
		expect(block).toContain('id: "broadcasts-sign-up"');
		// The block asks for the forms with the ID that the form has, and the form reads what the block saves.
		const [id] = [component, block].map((file) => /^const PLUGIN = "(\w+)";$/m.exec(file)?.[1]);
		expect(id).toBeTruthy();
		expect(block).toContain(`const PLUGIN = "${id}";`);
		expect(block).toContain('handlePluginApiRoute(PLUGIN, "GET", "/sign-up/form"');
		for (const part of ["routes: { forms: {", 'optionsRoute: "forms"', 'action_id: "form"', 'initial_value: "default"']) expect(block).toContain(part);
		expect(component).toContain("form = node?.form");
		// Where the page takes the form from, and the parts of it that both give the design to.
		expect(page).toContain('"../broadcasts/SignUp.astro"');
		for (const name of ["--radius", "--button", "--button-text", "--band", "--band-text", "--card", "--card-text", "--card-line", "--deep", "--deep-text", "--deep-line", "--deep-glow"]) for (const file of [component, page]) expect(file).toContain(`"${name}"`);
		// The form has each design that administrators can choose. Forms and older entries keep the values.
		const designs = (file: string) => [...file.matchAll(/\{ label: "([^"]+)", value: "(inline|side|brand|centered|card|details)" \}/g)].map(([, label, value]) => [label, value]);
		expect(designs(page)).toHaveLength(6);
		expect(component).toContain(`const LAYOUTS = ${JSON.stringify(designs(page).map(([, value]) => value)).replaceAll(",", ", ")};`);
		// Each word that can be written has a usual one in the form.
		const written = [...page.matchAll(/name: "(\w+)", most: \d+/g)].map(([, name]) => name);
		expect(written).toEqual(["heading", "text", "button", "point1", "about1", "point2", "about2"]);
		for (const name of written) expect(component).toMatch(new RegExp(`\\n\\t${name}: "`));
		// Each answer of the plugin has its words.
		for (const problem of ["email", "lists", "robot", "busy", "sent", "closed", "expired", "failed"]) expect(component).toMatch(new RegExp(`\\n\\t\\t${problem}: "`));
	});
});
