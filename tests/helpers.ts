import { createPluginRuntimeTestHost, type PluginRuntimeTestHost } from "@emdash-cms/plugin-test";

export const SEGMENT_ID = "seg_1";
export const TOPIC_ID = "top_1";
export const API_KEY = "re_test_key_123";

export const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Host with Resend configured and one published-ready collection of entries. */
export async function createEnv(
	options: { settings?: Record<string, unknown>; urlPattern?: string | null; routable?: boolean; revisions?: boolean; apiKey?: false } = {},
): Promise<PluginRuntimeTestHost> {
	process.env.EMDASH_ENCRYPTION_KEY ??= "emdash_enc_v1_QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU";
	const host = await createPluginRuntimeTestHost({ site: { name: "Test", url: "https://example.com" } });
	await host.fixtures.collection({
		slug: "posts",
		label: "Posts",
		supports: options.revisions ? ["drafts", "revisions"] : ["drafts"],
		routable: options.routable ?? true,
		...(options.urlPattern === null ? {} : { urlPattern: options.urlPattern ?? "/posts/{slug}" }),
		fields: [
			{ slug: "title", label: "Title", type: "string" },
			{ slug: "excerpt", label: "Excerpt", type: "text" },
			{ slug: "featured_image", label: "Featured image", type: "image" },
			{ slug: "content", label: "Content", type: "portableText" },
		],
	});
	const settings = {
		fromAddress: "News <news@example.com>",
		enabledCollections: ["posts"],
		...options.settings,
	};
	for (const [key, value] of Object.entries(settings)) await host.fixtures.plugin.setting(key, value);
	if (options.apiKey !== false) await host.actions.plugin.updateSettings({ apiKey: API_KEY });
	await host.http.respond(
		"https://api.resend.com/segments?limit=100",
		json({ data: [{ id: SEGMENT_ID, name: "Subscribers" }], has_more: false }),
	);
	await host.http.respond(
		"https://api.resend.com/topics?limit=100",
		json({ data: [{ id: TOPIC_ID, name: "Weekly" }], has_more: false }),
	);
	return host;
}

/** Lets the next test email go out without the wait between two of them. */
export async function endTestEmailWait(host: PluginRuntimeTestHost): Promise<void> {
	for (const { id } of await host.inspect.kv.list()) {
		if (id.startsWith("state:test-emails:")) await host.fixtures.plugin.kv(id, []);
	}
}

export const paragraph = (text: string) => ({
	_type: "block",
	_key: crypto.randomUUID(),
	style: "normal",
	children: [{ _type: "span", _key: crypto.randomUUID(), text, marks: [] }],
	markDefs: [],
});

const BROADCASTS = "https://api.resend.com/broadcasts";

/** Lets Resend take one broadcast: first as a draft, then to send it. */
export async function respondBroadcast(host: PluginRuntimeTestHost, id = "bc_1"): Promise<void> {
	await host.http.respond(BROADCASTS, json({ id }));
	await host.http.respond(`${BROADCASTS}/${id}/send`, json({ id }));
}

const posts = (host: PluginRuntimeTestHost, url: (url: string) => boolean) => host.http.requests().filter((r) => r.method === "POST" && url(r.url));

/** The broadcasts that Resend was asked to keep as a draft. */
export const drafts = (host: PluginRuntimeTestHost): Array<Record<string, string>> =>
	posts(host, (url) => url === BROADCASTS).map((r) => JSON.parse(new TextDecoder().decode(r.body)));

/** The ids of the broadcasts that Resend was asked to send. */
export const sends = (host: PluginRuntimeTestHost): string[] =>
	posts(host, (url) => url.startsWith(BROADCASTS) && url.endsWith("/send")).map((r) => r.url.slice(BROADCASTS.length + 1, -"/send".length));

/** Presses a button of the entry panel the way EmDash does, with the value it has there. */
export async function press(host: PluginRuntimeTestHost, id: string, action: string) {
	const panel = JSON.stringify(await host.admin.loadEditorPanel("send-broadcast", "posts", id));
	const [, value] = new RegExp(`"action_id":"${action}"[^{}]*"value":"([^"]+)"`).exec(panel) ?? [];
	return host.admin.actEditorPanel("send-broadcast", "posts", id, action, { value });
}
