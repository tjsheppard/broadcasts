import { afterEach, describe, expect, it } from "vitest";
import type { PluginRuntimeTestHost } from "@emdash-cms/plugin-test";
import type { BroadcastRecord } from "../src/lib/types";
import { API_KEY, createEnv, drafts, endTestEmailWait, json, paragraph, press, respondBroadcast, SEGMENT_ID, sends, TOPIC_ID } from "./helpers";

let host: PluginRuntimeTestHost;
afterEach(async () => {
	await host?.dispose();
});

const PANEL = "send-broadcast";
const SAVE = { segment: SEGMENT_ID, topic: TOPIC_ID, subject: "Hello", preheader: "" };
const FUTURE = () => new Date(Date.now() + 3_600_000).toISOString();

async function createEntry(data: Record<string, unknown> = {}): Promise<string> {
	const created = await host.actions.content.create("posts", {
		data: { title: "Hello", content: [paragraph("Body text")], ...data },
	});
	if (!created.success) throw new Error(JSON.stringify(created.error));
	return created.data.item.id;
}

const record = (id: string) => host.inspect.storage.get<BroadcastRecord>("broadcasts", `posts:${id}`);

const loadPanel = async (id: string) => JSON.stringify(await host.admin.loadEditorPanel(PANEL, "posts", id));

const savePanel = (id: string, values: Record<string, unknown> = {}) =>
	host.admin.submitEditorPanel(PANEL, "posts", id, "save", { ...SAVE, ...values });

const BROADCASTS = "https://api.resend.com/broadcasts";

/** What Resend says about the first broadcast when it is asked. */
const respondFirst = (body: Record<string, unknown>, status = 200) => host.http.respond(`${BROADCASTS}/bc_1`, json({ id: "bc_1", ...body }, status));

const REFUSED = () => json({ name: "validation_error", message: "bad from" }, 422);
const DOWN = () => json({ message: "down" }, 500);

/** An entry whose broadcast Resend took as a draft, and then did not send. */
async function failedEntry(response = REFUSED()): Promise<string> {
	await host.http.respond(BROADCASTS, json({ id: "bc_1" }));
	await host.http.respond(`${BROADCASTS}/bc_1/send`, response);
	const id = await createEntry();
	await runScheduler(await approveScheduled(id));
	return id;
}

async function approveScheduled(id: string, at = FUTURE()) {
	const scheduled = await host.actions.content.schedule("posts", id, at);
	if (!scheduled.success) throw new Error(JSON.stringify(scheduled.error));
	await savePanel(id);
	await press(host, id, "approve");
	return at;
}

async function runScheduler(at: string) {
	host.scheduled.setTime(new Date(Date.parse(at) + 60_000));
	const result = await host.scheduled.run();
	await host.waitForDeferredTasks();
	return result;
}

describe("approval and sending", () => {
	it("sends the approved snapshot once when the scheduled entry publishes", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		const at = await approveScheduled(id);
		expect((await record(id))?.status).toBe("approved");
		expect(drafts(host)).toEqual([]);

		const result = await runScheduler(at);
		expect(result.published.length).toBe(1);

		const sent = await record(id);
		expect(sent?.status).toBe("sent");
		expect(sent?.broadcastId).toBe("bc_1");
		expect(sent?.html).toBe("");

		expect(sends(host)).toEqual(["bc_1"]);
		expect(drafts(host)).toHaveLength(1);
		const [body] = drafts(host);
		expect(body).toMatchObject({ segment_id: SEGMENT_ID, subject: "Hello" });
		expect(body.html).toContain("Body text");
		expect(body.html).toContain("Read “Hello” on the web");
		expect(body.html).toMatch(/href="https:\/\/example\.com\/posts\/[^"]+"/);
		expect(body.html).toContain("{{{RESEND_UNSUBSCRIBE_URL}}}");
		const last = host.http.requests().at(-1);
		expect(last?.headers.authorization ?? last?.headers.Authorization).toBe(`Bearer ${API_KEY}`);
	});

	it("does not send a second time when published again", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await runScheduler(await approveScheduled(id));
		await host.actions.content.unpublish("posts", id);
		await host.actions.content.publish("posts", id);
		await host.waitForDeferredTasks();
		expect(sends(host)).toEqual(["bc_1"]);
		expect((await record(id))?.status).toBe("sent");
	});

	it("keeps the broadcast name within Resend's 70 character limit for long titles", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry({ title: "October 2026 Social Entrepreneurs & Public newsletter" });
		await runScheduler(await approveScheduled(id));
		const [{ name }] = drafts(host);
		expect(name.length).toBeLessThanOrEqual(70);
		expect(name).toMatch(/^October 2026 .* \(\d{4}-\d{2}-\d{2}\)$/);
	});

	it("sends nothing for a scheduled entry that was never approved", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		const at = FUTURE();
		await host.actions.content.schedule("posts", id, at);
		await runScheduler(at);
		expect(drafts(host)).toEqual([]);
		expect(await record(id)).toBeNull();
	});

	it("lapses the approval when the entry is edited, and sends nothing", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		const at = await approveScheduled(id);

		await host.actions.content.update("posts", id, { data: { content: [paragraph("Edited body")] } });
		await host.waitForDeferredTasks();
		expect((await record(id))?.status).toBe("lapsed");

		await runScheduler(at);
		expect(drafts(host)).toEqual([]);
	});

	it("deactivates on unschedule and revives when rescheduled unchanged", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await approveScheduled(id);
		await host.actions.content.unschedule("posts", id);
		await host.waitForDeferredTasks();
		expect((await record(id))?.status).toBe("inactive");

		const at = FUTURE();
		await host.actions.content.schedule("posts", id, at);
		await host.waitForDeferredTasks();
		expect((await record(id))?.status).toBe("approved");
		await runScheduler(at);
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("does not revive an approval if the entry changed while unscheduled", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await approveScheduled(id);
		await host.actions.content.unschedule("posts", id);
		await host.actions.content.update("posts", id, { data: { content: [paragraph("Different")] } });
		const at = FUTURE();
		await host.actions.content.schedule("posts", id, at);
		await host.waitForDeferredTasks();
		await runScheduler(at);
		expect(drafts(host)).toEqual([]);
		expect((await record(id))?.status).not.toBe("sent");
	});

	it("removes an unsent approval when the entry is permanently deleted", async () => {
		host = await createEnv();
		const id = await createEntry();
		await approveScheduled(id);
		await host.actions.content.trash("posts", id);
		await host.actions.content.delete("posts", id);
		await host.waitForDeferredTasks();
		expect(await record(id)).toBeNull();
	});

	it("sends immediately for a published entry via the confirmed button, only once", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		await host.waitForDeferredTasks();
		expect(drafts(host)).toEqual([]);

		await savePanel(id);
		await Promise.all([press(host, id, "send_now"), press(host, id, "send_now")]);
		await press(host, id, "send_now");
		expect(sends(host)).toEqual(["bc_1"]);
		expect((await record(id))?.status).toBe("sent");
	});

	it("records a failure, never retries automatically, and sends the same broadcast on a manual retry", async () => {
		host = await createEnv();
		const id = await failedEntry();
		expect(await record(id)).toMatchObject({ status: "failed", broadcastId: "bc_1", error: "bad from" });
		expect(sends(host)).toEqual(["bc_1"]);

		expect(await loadPanel(id)).toContain("Retry broadcast");
		await respondFirst({ status: "draft" });
		await host.http.respond(`${BROADCASTS}/bc_1/send`, json({ id: "bc_1" }));
		await press(host, id, "retry");
		expect((await record(id))?.status).toBe("sent");
		expect(sends(host)).toEqual(["bc_1", "bc_1"]);
		expect(drafts(host)).toHaveLength(1);
	});

	it("sends nothing when Resend loses the draft, and leaves only a draft when its answer gets lost", async () => {
		host = await createEnv();
		await host.http.respond(BROADCASTS, DOWN());
		const id = await createEntry();
		await runScheduler(await approveScheduled(id));
		expect((await record(id))?.status).toBe("failed");
		expect((await record(id))?.broadcastId).toBeUndefined();
		expect(sends(host)).toEqual([]);

		await respondBroadcast(host, "bc_2");
		await press(host, id, "retry");
		expect(await record(id)).toMatchObject({ status: "sent", broadcastId: "bc_2" });
		expect(sends(host)).toEqual(["bc_2"]);
	});

	it("notices that a broadcast went out although Resend answered with an error", async () => {
		host = await createEnv();
		await respondFirst({ status: "queued" });
		const id = await failedEntry(DOWN());
		expect((await record(id))?.status).toBe("sent");
	});

	it("does not send again when the attempt that seemed to fail went out after all", async () => {
		host = await createEnv();
		await respondFirst({ status: "draft" });
		const id = await failedEntry(DOWN());
		expect((await record(id))?.error).toContain("may still have gone out");
		await respondFirst({ status: "sent", sent_at: "2026-12-01T09:00:00.000Z" });
		await press(host, id, "retry");
		expect(await record(id)).toMatchObject({ status: "sent", broadcastId: "bc_1", sentAt: "2026-12-01T09:00:00.000Z" });
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("still checks the first attempt after the broadcast is edited or the entry is republished", async () => {
		host = await createEnv();
		const id = await failedEntry();
		await savePanel(id, { subject: "Second try" });
		await host.actions.content.unpublish("posts", id);
		await host.actions.content.publish("posts", id);
		await host.waitForDeferredTasks();
		expect(await loadPanel(id)).toContain("Send broadcast now");

		await respondFirst({ status: "sent" });
		const response = await press(host, id, "send_now");
		expect(response.toast?.message).toContain("already been sent");
		expect((await record(id))?.status).toBe("sent");
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("sends nothing while Resend cannot say what became of the first attempt", async () => {
		host = await createEnv();
		const id = await failedEntry();
		await respondFirst({}, 500);
		expect((await press(host, id, "retry")).toast?.message).toContain("could not be checked");
		expect((await record(id))?.status).toBe("failed");
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("deletes the draft of a failed attempt before it sends an edited broadcast", async () => {
		host = await createEnv();
		const id = await failedEntry();
		await savePanel(id, { subject: "Second try" });
		await respondFirst({ status: "draft" });
		await respondFirst({ deleted: true });
		await respondBroadcast(host, "bc_2");
		await press(host, id, "send_now");
		expect(await record(id)).toMatchObject({ status: "sent", subject: "Second try", broadcastId: "bc_2" });
		expect(host.http.requests().filter((r) => r.method === "DELETE").map((r) => r.url)).toEqual([`${BROADCASTS}/bc_1`]);
		expect(sends(host)).toEqual(["bc_1", "bc_2"]);
	});

	it("refuses to approve when settings are incomplete", async () => {
		host = await createEnv({ settings: { fromAddress: "" } });
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, FUTURE());
		await savePanel(id);
		const response = await press(host, id, "approve");
		expect(response.toast?.type).toBe("error");
		expect(await record(id)).toBeNull();
	});

	it("opens on Edit until a segment and a topic are chosen, then on Review, where it can be sent", async () => {
		host = await createEnv();
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, FUTURE());

		const first = await loadPanel(id);
		expect(first).toContain('"action_id":"save"');
		expect(first).not.toContain('"action_id":"approve"');

		const unsaved = await savePanel(id, { segment: "__none__" });
		expect(unsaved.toast).toMatchObject({ type: "error", message: "Choose a segment." });
		expect(JSON.stringify(unsaved.blocks)).toContain('"action_id":"save"');
		expect((await savePanel(id, { topic: "__none__" })).toast).toMatchObject({ type: "error", message: "Choose a topic." });

		const review = JSON.stringify((await savePanel(id)).blocks);
		expect(review).toContain("To Subscribers (topic: Weekly)");
		expect(review).toContain('"action_id":"approve"');
		expect(review).not.toContain('"action_id":"save"');

		const edit = JSON.stringify((await host.admin.actEditorPanel(PANEL, "posts", id, "edit")).blocks);
		expect(edit).toContain(`"initial_value":"${TOPIC_ID}"`);
		expect(edit).not.toContain('"action_id":"approve"');
		// Saving it as it is changes nothing, and goes back to Review.
		expect(JSON.stringify((await savePanel(id)).blocks)).toContain('"action_id":"approve"');
	});

	it("does not send without a topic, also when the entry was saved or reviewed that way before", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID } } } });
		// Without topics in Resend there is nothing to choose, and unsubscribing is from everything.
		const topics = (items: Array<{ id: string; name: string }>) =>
			host.fixtures.plugin.kv("cache:audience", { segments: [{ id: SEGMENT_ID, name: "Subscribers" }], topics: items, fetchedAt: Date.now() });
		await topics([]);
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		const value = /"action_id":"send_now"[^{}]*"value":"([^"]+)"/.exec(await loadPanel(id))?.[1];
		expect(value).toBeTruthy();
		expect(await editPanel(id)).toContain("No topics yet");
		expect((await savePanel(id, { topic: "__none__" })).toast?.type).toBe("success");

		// Then a first topic is made in Resend, while that review is still open.
		await topics([{ id: TOPIC_ID, name: "Weekly" }]);
		const edit = await loadPanel(id);
		expect(edit).toContain("Choose a topic");
		expect(edit).not.toContain("no longer exists");
		expect(edit).not.toContain('"action_id":"send_now"');
		expect((await host.admin.actEditorPanel(PANEL, "posts", id, "send_now", { value })).toast?.message).toBe("Choose a topic.");
		expect(await record(id)).toBeNull();
		expect(drafts(host)).toEqual([]);
	});

	it("does not retry a broadcast that has no topic, and sends it again with one", async () => {
		host = await createEnv();
		const id = await failedEntry();
		const { topicId: _id, topicName: _name, ...older } = (await record(id))!;
		await host.fixtures.plugin.storage("broadcasts", `posts:${id}`, older);
		const panel = await loadPanel(id);
		expect(panel).not.toContain('"action_id":"retry"');
		expect(panel).toContain('"action_id":"send_now"');
		expect(panel).toContain("To Subscribers (topic: Weekly)");
		expect((await host.admin.actEditorPanel(PANEL, "posts", id, "retry")).toast?.message).toContain("has no topic");
		expect((await host.admin.act("/overview", "retry", { value: `posts:${id}` })).toast?.message).toContain("has no topic");
		expect(sends(host)).toEqual(["bc_1"]);

		// The first attempt is only a draft in Resend, which makes way for the new one.
		await respondFirst({ status: "draft" });
		await respondFirst({ deleted: true });
		await respondBroadcast(host, "bc_2");
		expect((await press(host, id, "send_now")).toast?.message).toBe("Broadcast sent.");
		expect(sends(host)).toEqual(["bc_1", "bc_2"]);
		expect(drafts(host)[1]).toMatchObject({ topic_id: TOPIC_ID });
	});

	it("opens on Review with the default audience, and back on Edit when it is deleted in Resend", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } } } });
		const id = await createEntry();
		const panel = await loadPanel(id);
		expect(panel).toContain("To Subscribers");
		expect(panel).toContain("Publish or schedule this entry");
		await host.fixtures.plugin.setting("audiences", { posts: { segmentId: "seg_deleted", topicId: TOPIC_ID } });
		const gone = await loadPanel(id);
		expect(gone).toContain("no longer exists");
		expect(gone).toContain('"action_id":"save"');
	});

	const editPanel = async (id: string) => JSON.stringify((await host.admin.actEditorPanel(PANEL, "posts", id, "edit")).blocks);

	it("follows a default again, also when it changes later, once it is chosen again", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID } } } });
		const id = await createEntry();
		await savePanel(id, { topic: TOPIC_ID, subject: "My own" });
		expect(await loadPanel(id)).toContain("topic: Weekly");
		const edit = await editPanel(id);
		expect(edit).toContain('"label":"Subscribers (default)"');
		expect(edit).toContain('"label":"Choose a topic"');
		for (const gone of ["cancel_edit", "reload", "reset"]) expect(edit).not.toContain(`"action_id":"${gone}"`);

		await host.fixtures.plugin.setting("audiences", { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } });
		await savePanel(id, { subject: "" });
		const after = await loadPanel(id);
		expect(after).toContain("To Subscribers (topic: Weekly)");
		expect(after).not.toContain("My own");
		expect(await editPanel(id)).toContain('"label":"Weekly (default)"');
	});

	it("keeps what an administrator has locked, whatever was chosen for the entry before", async () => {
		host = await createEnv();
		const id = await createEntry();
		await savePanel(id);
		const values = { collection_from: "", collection_reply_to: "", segment: "__none__", topic: "__none__", lock_segment: true, lock_topic: true };
		expect((await host.admin.submit("/overview", "save_collection:posts", values)).toast?.message).toBe("Choose the segment to lock.");
		expect((await host.admin.submit("/overview", "save_collection:posts", { ...values, segment: SEGMENT_ID })).toast?.message).toBe("Choose the topic to lock.");
		expect((await host.admin.submit("/overview", "save_collection:posts", { ...values, segment: SEGMENT_ID, topic: TOPIC_ID })).toast?.type).toBe("success");

		expect(await loadPanel(id)).toContain("To Subscribers (topic: Weekly)");
		const edit = await editPanel(id);
		expect(edit).toContain("Set for every entry in Posts: segment Subscribers, topic Weekly.");
		expect(edit).not.toContain('"action_id":"segment"');
		expect(edit).not.toContain('"action_id":"topic"');
		// A form from before the lock cannot get round it.
		const saved = JSON.stringify((await savePanel(id, { segment: "seg_other", topic: "top_other", subject: "Mine" })).blocks);
		expect(saved).toContain("To Subscribers (topic: Weekly)");
		expect(saved).toContain("Mine");
	});

	it("lets editors choose a topic where a collection was locked to none before", async () => {
		host = await createEnv({ settings: { audiences: { posts: { segmentId: SEGMENT_ID, lockSegment: true, lockTopic: true } } } });
		const id = await createEntry();
		expect(await loadPanel(id)).toContain('"action_id":"topic"');
		expect(JSON.stringify((await savePanel(id)).blocks)).toContain("To Subscribers (topic: Weekly)");
	});

	it("unschedules a scheduled broadcast, which can then be edited", async () => {
		host = await createEnv();
		const id = await createEntry();
		await approveScheduled(id);
		const scheduled = await loadPanel(id);
		expect(scheduled).toContain('"action_id":"revoke"');
		expect(scheduled).not.toContain('"action_id":"edit"');
		const after = await host.admin.actEditorPanel(PANEL, "posts", id, "revoke");
		expect(await record(id)).toBeNull();
		expect(JSON.stringify(after.blocks)).toContain('"action_id":"edit"');
	});

	it("links to EmDash's default /{collection}/{slug} when the collection has no URL pattern", async () => {
		host = await createEnv({ urlPattern: null });
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, FUTURE());
		await savePanel(id);
		const panel = JSON.stringify(await host.admin.loadEditorPanel(PANEL, "posts", id));
		expect(panel).toContain('"action_id":"approve"');

		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", { test_to: "someone@example.com" });
		const sent = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		expect(JSON.parse(new TextDecoder().decode(sent[0].body)).html).toContain("https://example.com/posts/");
	});

	it("sends a test email for a draft", async () => {
		host = await createEnv();
		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		const id = await createEntry();
		await savePanel(id);
		expect(await loadPanel(id)).toContain("test_email");

		const response = await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", {
			test_to: "someone@example.com",
		});
		expect(response.toast?.type).toBe("success");
		const sent = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		const body = JSON.parse(new TextDecoder().decode(sent[0].body));
		expect(body).toMatchObject({ to: ["someone@example.com"] });
		for (const part of [body.html, body.text]) {
			expect(part).not.toContain("RESEND_UNSUBSCRIBE_URL");
			expect(part).toContain("Unsubscribe (this link works in the real broadcast)");
		}
		expect(drafts(host)).toEqual([]);
	});

	it("puts the entry's title at the top of the email, unless an administrator turns that off for the collection", async () => {
		host = await createEnv();
		const id = await createEntry({ title: "From the entry" });
		await savePanel(id, { subject: "Only for the inbox" });
		const sentHtml = async () => {
			await endTestEmailWait(host);
			await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
			await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", { test_to: "someone@example.com" });
			const sent = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
			return JSON.parse(new TextDecoder().decode(sent[sent.length - 1].body)).html as string;
		};
		expect(await sentHtml()).toMatch(/<h1[^>]*>From the entry<\/h1>/);
		// An entry has no say in it.
		expect(await editPanel(id)).not.toContain("show_subject");

		await host.admin.submit("/overview", "save_collection:posts", { title: "title", excerpt: "excerpt", body: "content", show_title: false });
		expect(await host.inspect.setting("showTitles")).toEqual({ posts: false });
		expect(await sentHtml()).not.toContain("<h1");
	});
});

describe("sender and audience of a collection", () => {
	const from = "Events <events@example.com>";

	it("sends from the collection's own address to its own segment and topic", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		await host.admin.submit("/overview", "save_sender", { sender_name: "News", from_address: "news@example.com", reply_to: "hi@example.com" });
		await host.admin.submit("/overview", "save_collection:posts", { collection_name: "Events", collection_from: "events@example.com", collection_reply_to: "", segment: SEGMENT_ID, topic: TOPIC_ID });
		const id = await createEntry();
		expect(await loadPanel(id)).toContain("To Subscribers (topic: Weekly)");

		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", { test_to: "someone@example.com" });
		const [test] = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		expect(JSON.parse(new TextDecoder().decode(test.body)).from).toBe(from);

		const at = new Date(Date.now() + 60_000).toISOString();
		await host.actions.content.schedule("posts", id, at);
		await press(host, id, "approve");
		await runScheduler(at);
		// The reply-to it has none of its own for is the usual one.
		expect(drafts(host)[0]).toMatchObject({ from, reply_to: "hi@example.com", segment_id: SEGMENT_ID, topic_id: TOPIC_ID });
	});

	it("needs no From email in the Sending tab, and refuses one that is not an email", async () => {
		host = await createEnv({ settings: { fromAddress: "" } });
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		const values = { collection_name: "Events", collection_from: "events@example.com", collection_reply_to: "", segment: SEGMENT_ID, topic: TOPIC_ID };
		for (const wrong of [{ collection_from: "nobody" }, { collection_from: from }, { collection_reply_to: "nobody" }, { segment: "seg_deleted" }]) {
			expect((await host.admin.submit("/overview", "save_collection:posts", { ...values, ...wrong })).toast?.type).toBe("error");
		}
		expect(await host.inspect.setting("senders")).toBeFalsy();
		expect(await loadPanel(id)).toContain('"action_id":"save"');

		expect((await host.admin.submit("/overview", "save_collection:posts", values)).toast?.type).toBe("success");
		expect(await loadPanel(id)).toContain('"action_id":"send_now"');
	});
});

describe("entry panel on a site with a preview page", () => {
	it("leaves tests to that page, and puts it next to the send button", async () => {
		host = await createEnv({ settings: { previewPath: "/email-preview" } });
		const id = await createEntry();
		const view = async (action: string) => (await host.admin.actEditorPanel(PANEL, "posts", id, action)).blocks;
		// Nothing to look at before the choices are saved.
		expect(await loadPanel(id)).not.toContain("Preview and test");
		await savePanel(id);
		const draft = await loadPanel(id);
		expect(draft).toContain("Preview and test");
		expect(draft).not.toContain("test_to");

		await host.actions.content.publish("posts", id);
		const row = (await host.admin.loadEditorPanel(PANEL, "posts", id)).blocks.find((block) => block.type === "actions") as { elements: Array<{ label: string }> };
		expect(row.elements.map((element) => element.label)).toEqual(["Preview and test", "Send broadcast now"]);
		const editing = JSON.stringify(await view("edit"));
		expect(editing).not.toContain("Preview and test");
	});
});

describe("fields of a collection", () => {
	it("needs a field for the subject, preview text and body, but not for the featured image", async () => {
		host = await createEnv();
		const fields = { title: "title", excerpt: "excerpt", image: "__none__", body: "content" };
		expect((await host.admin.submit("/overview", "save_collection:posts", fields)).toast?.type).toBe("success");
		for (const role of ["title", "excerpt", "body"]) {
			expect((await host.admin.submit("/overview", "save_collection:posts", { ...fields, [role]: "__none__" })).toast?.message, role).toContain("Choose a field for the");
		}
		expect(await host.inspect.setting("fieldMaps")).toEqual({ posts: { ...fields, image: null } });
	});
});

describe("name and tagline", () => {
	/** The sender and footer of a test email of an entry, with these settings. */
	async function emailWith(settings: Record<string, unknown>) {
		host = await createEnv({ settings: { fromAddress: "news@example.com", ...settings } });
		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		await host.admin.submitEditorPanel(PANEL, "posts", await createEntry(), "test_email", { test_to: "someone@example.com" });
		const [sent] = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		const { from, html, text } = JSON.parse(new TextDecoder().decode(sent.body)) as Record<string, string>;
		await host.dispose();
		const [, name, tagline] = /<strong class="em-head"[^>]*>([^<]*)<\/strong><br>([^<]*)<br><br>/.exec(html) ?? [];
		return { from, name, tagline, text, subscribedTo: /because you subscribed to <a[^>]*>([^<]*)</.exec(html)?.[1] };
	}
	const COLLECTION = { senders: { posts: { name: "Events", tagline: "What is on", fromAddress: "events@example.com", replyTo: "" } } };

	it("comes from the site, then the Sending tab, then the collection", async () => {
		const site = await emailWith({ siteTagline: "A site & more" });
		expect(site).toMatchObject({ from: "Test <news@example.com>", name: "Test", tagline: "A site &amp; more", subscribedTo: "Test" });
		expect(site.text).toContain("--\nTest\nA site & more\n\n");
		const sending = { siteTagline: "A site", name: "News", tagline: "News that matters" };
		expect(await emailWith(sending)).toMatchObject({ from: "News <news@example.com>", name: "News", tagline: "News that matters", subscribedTo: "News" });
		expect(await emailWith({ ...sending, ...COLLECTION })).toMatchObject({ from: "Events <events@example.com>", name: "Events", tagline: "What is on", subscribedTo: "Events" });
		// Each field on its own.
		const half = { senders: { posts: { ...COLLECTION.senders.posts, tagline: "", fromAddress: "" } } };
		expect(await emailWith({ ...sending, ...half })).toMatchObject({ from: "Events <news@example.com>", tagline: "News that matters" });
	});

	it("leaves both out of the footer without a tagline", async () => {
		const { name, text } = await emailWith({});
		expect(name).toBeUndefined();
		expect(text).toContain("--\nYou are receiving this email");
	});

	it("puts a name that would read as something else in quotes, and lets none add an address", async () => {
		expect((await emailWith({ name: "Smith, Jones & Co." })).from).toBe('"Smith, Jones & Co." <news@example.com>');
		expect((await emailWith({ name: 'Eve" <eve@evil.example>\r\nBcc: x' })).from).toBe('"Eve eve@evil.exampleBcc: x" <news@example.com>');
	});

	it("still reads an address that was saved together with its name", async () => {
		const old = { fromAddress: "News <news@example.com>", senders: { posts: { fromAddress: "Events <events@example.com>", replyTo: "" } } };
		expect((await emailWith({ fromAddress: old.fromAddress })).from).toBe("News <news@example.com>");
		expect((await emailWith(old)).from).toBe("Events <events@example.com>");
		host = await createEnv({ settings: old });
		const { Sending, Collections } = tabsOf(await host.admin.loadPage("/overview"));
		expect(Sending).toMatch(/"action_id":"sender_name"[^}]*"initial_value":"News"/);
		expect(Sending).toMatch(/"action_id":"from_address"[^}]*"initial_value":"news@example.com"/);
		expect(Collections).toMatch(/"action_id":"collection_name"[^}]*"initial_value":"Events"/);
	});

	it("shows in each field what is used when it is empty", async () => {
		const placeholder = (tab: string, field: string) => new RegExp(`"action_id":"${field}"[^}]*"placeholder":"([^"]*)"`).exec(tab)?.[1];
		host = await createEnv({ settings: { fromAddress: "news@example.com", siteTagline: "A site" } });
		const before = tabsOf(await host.admin.loadPage("/overview"));
		expect([placeholder(before.Sending, "sender_name"), placeholder(before.Sending, "tagline")]).toEqual(["Test", "A site"]);
		expect([placeholder(before.Collections, "collection_name"), placeholder(before.Collections, "collection_tagline")]).toEqual(["Test", "A site"]);
		const saved = await host.admin.submit("/overview", "save_sender", { sender_name: "News", tagline: "News that matters", from_address: "news@example.com", reply_to: "hi@example.com" });
		const { Collections } = tabsOf(saved);
		expect(["name", "tagline", "from", "reply_to"].map((field) => placeholder(Collections, `collection_${field}`))).toEqual(["News", "News that matters", "news@example.com", "hi@example.com"]);
	});
});

describe("footer text", () => {
	it("has one for every email and one for each collection, and refuses one that is too long", async () => {
		host = await createEnv();
		const id = await createEntry();
		const sender = { sender_name: "News", from_address: "news@example.com", footer_text: " A registered charity " };
		const mapping = { title: "title", excerpt: "excerpt", body: "content", collection_footer: "Members only" };
		await host.admin.submit("/overview", "save_sender", sender);
		await host.admin.submit("/overview", "save_collection:posts", mapping);

		const long = "x".repeat(1001);
		for (const [action, values] of [["save_sender", { ...sender, footer_text: long }], ["save_collection:posts", { ...mapping, collection_footer: long }]] as const) {
			expect((await host.admin.submit("/overview", action, values)).toast).toMatchObject({ type: "error", message: "Footer text can be up to 1000 characters." });
		}
		expect(await host.inspect.setting("footerText")).toBe("A registered charity");
		expect(await host.inspect.setting("footerTexts")).toEqual({ posts: "Members only" });

		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", { test_to: "someone@example.com" });
		const [sent] = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		expect(JSON.parse(new TextDecoder().decode(sent.body)).html).toContain("Members only<br><br>A registered charity<br><br>");
	});
});

describe("featured image", () => {
	const picture = (name: string) => ({ provider: "external", id: "", src: `https://example.com/${name}.jpg`, alt: "Hills" });
	const sent = () => drafts(host)[0].html;

	it("goes out with the approved email, from a field found by its name", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry({ featured_image: picture("hills") });
		await runScheduler(await approveScheduled(id));
		expect((await record(id))?.status).toBe("sent");
		expect(sent()).toContain("https://example.com/hills.jpg");
	});

	it("needs a new approval when the picture changes", async () => {
		host = await createEnv();
		const id = await createEntry({ featured_image: picture("hills") });
		const at = await approveScheduled(id);
		await host.actions.content.update("posts", id, { data: { featured_image: picture("sea") } });
		await runScheduler(at);
		expect((await record(id))?.status).not.toBe("sent");
		expect(drafts(host)).toEqual([]);
	});

	it("can be turned off for the collection", async () => {
		host = await createEnv({ settings: { fieldMaps: { posts: { image: null } } } });
		await respondBroadcast(host);
		const id = await createEntry({ featured_image: picture("hills") });
		await runScheduler(await approveScheduled(id));
		expect((await record(id))?.status).toBe("sent");
		expect(sent()).not.toContain("hills.jpg");
	});
});

describe("settings and gating", () => {
	it("stores the API key encrypted", async () => {
		host = await createEnv();
		const raw = await host.inspect.settings.raw("apiKey");
		expect(JSON.stringify(raw)).not.toContain(API_KEY);
	});

	it("does nothing for collections that are not enabled", async () => {
		host = await createEnv({ settings: { enabledCollections: [] } });
		await respondBroadcast(host);
		const id = await createEntry();
		const panel = await host.admin.loadEditorPanel(PANEL, "posts", id);
		expect(JSON.stringify(panel)).toContain("not enabled");
		await host.actions.content.publish("posts", id);
		await host.waitForDeferredTasks();
		expect(drafts(host)).toEqual([]);
	});

	it("asks for an API key when none is set", async () => {
		host = await createEnv();
		await host.actions.plugin.updateSettings({ apiKey: "" });
		const id = await createEntry();
		const panel = await host.admin.loadEditorPanel(PANEL, "posts", id);
		expect(JSON.stringify(panel)).toContain("API key");
	});
});

type Page = Awaited<ReturnType<PluginRuntimeTestHost["admin"]["loadPage"]>>;

/** Each tab of the page as JSON, by label. */
function tabsOf(page: Page): Record<string, string> {
	const tab = page.blocks.find((b) => b.type === "tab");
	return Object.fromEntries((tab?.type === "tab" ? tab.panels : []).map((p) => [p.label, JSON.stringify(p.blocks)]));
}

async function respondAudience() {
	await host.http.respond(
		"https://api.resend.com/segments?limit=100",
		json({ data: [{ id: SEGMENT_ID, name: "Subscribers" }], has_more: false }),
	);
	await host.http.respond(
		"https://api.resend.com/topics?limit=100",
		json({ data: [{ id: TOPIC_ID, name: "Weekly" }], has_more: false }),
	);
}

/** Within the period that reports open on. */
const SEEDED = Date.now() - 40 * 86_400_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

async function seedRecords(status: BroadcastRecord["status"], count: number) {
	for (let i = 0; i < count; i++) {
		const at = new Date(SEEDED + i * 60_000).toISOString();
		const data: BroadcastRecord = {
			collection: "posts",
			entryId: `${status}-${i}`,
			title: `${status} ${i}`,
			status,
			segmentId: SEGMENT_ID,
			segmentName: "Subscribers",
			from: "News <news@example.com>",
			replyTo: "",
			subject: "Hello",
			preheader: "",
			html: "",
			text: "",
			contentHash: "x",
			approvedBy: "me@example.com",
			sendAfter: null,
			broadcastId: `bc_${i}`,
			sentAt: at,
			updatedAt: at,
		};
		await host.fixtures.plugin.storage("broadcasts", `posts:${data.entryId}`, data);
	}
}

describe("admin pages", () => {
	it("renders the overview with approved entries", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await approveScheduled(id);
		const page = await host.admin.loadPage("/overview");
		const { Overview } = tabsOf(page);
		expect(Overview).toContain("Hello");
		expect(Overview).toContain('"text":"Scheduled"');
		expect(Overview).not.toContain("Needs attention");
	});

	it("lists a scheduled entry without a broadcast as needing attention", async () => {
		host = await createEnv();
		const id = await createEntry();
		await host.actions.content.schedule("posts", id, FUTURE());
		const { Overview } = tabsOf(await host.admin.loadPage("/overview"));
		expect(Overview).toContain("Needs attention");
		expect(Overview).toContain("No broadcast");
	});

	it("clears a failed broadcast, and starts again as if the entry was never used", async () => {
		host = await createEnv();
		const id = await failedEntry();
		expect(await loadPanel(id)).toContain("Not sent");
		const editor = await host.fixtures.user({ email: "editor@example.com", role: "editor" });
		const cleared = await host.admin.act("/overview", "clear", { value: `posts:${id}`, user: editor });
		expect(cleared.toast).toMatchObject({ type: "success" });
		expect(JSON.stringify(cleared.blocks)).not.toContain('"text":"Needs attention"');

		// Back to choosing a segment, with nothing filled in and nothing sent.
		const panel = await loadPanel(id);
		expect(panel).toContain("Save and review");
		expect(panel).not.toContain("Not sent");
		expect(panel).not.toContain('"initial_value":"Hello"');
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("still asks Resend about a cleared attempt before sending again", async () => {
		host = await createEnv();
		const id = await failedEntry();
		await host.admin.act("/overview", "clear", { value: `posts:${id}` });
		await respondFirst({ status: "sent", sent_at: "2026-01-01T00:00:00Z" });
		await savePanel(id);
		const response = await press(host, id, "send_now");
		expect(response.toast?.message).toContain("already been sent");
		expect(sends(host)).toEqual(["bc_1"]);
		expect((await record(id))?.status).toBe("sent");
	});

	it("clears a scheduled entry until it is given another time", async () => {
		host = await createEnv();
		const id = await createEntry();
		await approveScheduled(id);
		await host.actions.content.update("posts", id, { data: { title: "Changed" } });
		await host.waitForDeferredTasks();
		expect((await record(id))?.status).toBe("lapsed");
		const cleared = await host.admin.act("/overview", "clear", { value: `posts:${id}` });
		expect(cleared.toast).toMatchObject({ type: "success" });
		expect(await record(id)).toBeNull();
		expect(JSON.stringify(cleared.blocks)).not.toContain('"text":"Needs attention"');
		expect(tabsOf(await host.admin.loadPage("/overview")).Overview).not.toContain("Needs attention");

		await host.actions.content.schedule("posts", id, new Date(Date.now() + 7_200_000).toISOString());
		expect(tabsOf(await host.admin.loadPage("/overview")).Overview).toContain("Needs attention");
	});

	it("does not clear a broadcast that is scheduled or sent", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		const at = await approveScheduled(id);
		expect((await host.admin.act("/overview", "clear", { value: `posts:${id}` })).toast?.type).toBe("error");
		expect((await record(id))?.status).toBe("approved");
		await runScheduler(at);
		expect((await host.admin.act("/overview", "clear", { value: `posts:${id}` })).toast?.type).toBe("error");
		expect((await record(id))?.status).toBe("sent");
	});

	it("shows editors the broadcasts and reports without the settings", async () => {
		host = await createEnv();
		await seedRecords("sent", 1);
		await respondResults([0]);
		const editor = await host.fixtures.user({ email: "editor@example.com", role: "editor" });
		const page = await host.admin.loadPage("/overview", { user: editor });
		expect(Object.keys(tabsOf(page))).toEqual(["Overview", "Reports"]);
		expect(tabsOf(page).Reports).toContain("sent 0");
		const text = JSON.stringify(page);
		expect(text).not.toContain("api_key");
		expect(text).not.toMatch(/Resend\b/);
	});

	it("pages through sent broadcasts, and stays within EmDash's page limits when every list is full", async () => {
		host = await createEnv();
		await Promise.all([seedRecords("sent", 40), seedRecords("failed", 40), seedRecords("approved", 40)]);
		const sentIn = (page: Page) => [...tabsOf(page).Reports.matchAll(/"name":"(sent \d+)"/g)].map((match) => match[1]);
		const first = await host.admin.loadPage("/overview");
		const cursor = /"next_cursor":"([^"]+)"/.exec(tabsOf(first).Reports)?.[1];
		expect(sentIn(first).length).toBeGreaterThan(5);
		expect(sentIn(first)[0]).toBe("sent 39");
		expect(tabsOf(first).Reports).toContain("40 broadcasts");

		const older = await host.admin.act("/overview", "report_page", { value: { cursor, sort: null } });
		expect(sentIn(older).length).toBeGreaterThan(5);
		expect(sentIn(older).filter((name) => sentIn(first).includes(name))).toEqual([]);
		expect(tabsOf(older).Reports).toContain("Back to latest");
	});

	it("renders settings with a non-empty option list for every select", async () => {
		host = await createEnv();
		const page = await host.admin.loadPage("/overview");
		const text = JSON.stringify(page);
		expect(text).toContain("posts");
		const selects = [...text.matchAll(/"type":"select"[^}]*?"options":(\[.*?\])/g)];
		for (const match of selects) expect(JSON.parse(match[1]).length).toBeGreaterThan(0);
	});

	it("shows a field mapping per enabled collection and saves it", async () => {
		host = await createEnv();
		const page = await host.admin.loadPage("/overview");
		const text = tabsOf(page).Collections;
		expect(text).toContain('"block_id":"collection:posts:true"');
		for (const label of ["Subject", "Preview text", "Body"]) expect(text).toContain(`"label":"${label}"`);
		expect(text).not.toContain("Image");

		const saved = await host.admin.submit("/overview", "save_collection:posts", {
			title: "title",
			excerpt: "excerpt",
			body: "content",
		});
		expect(saved.toast?.type).toBe("success");
		expect(await host.inspect.setting("fieldMaps")).toEqual({
			posts: { title: "title", excerpt: "excerpt", body: "content" },
		});
	});

	const webPageToggle = async () =>
		/"action_id":"web_page"[^}]*"initial_value":(true|false)/.exec(tabsOf(await host.admin.loadPage("/overview")).Collections)?.[1];

	/** The HTML of a test email for an entry whose body ends in a block that cannot be emailed. */
	async function testEmail(id: string): Promise<string> {
		await savePanel(id);
		await endTestEmailWait(host);
		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", { test_to: "someone@example.com" });
		const sent = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		return JSON.parse(new TextDecoder().decode(sent[sent.length - 1].body)).html;
	}

	it("links to the entry only from collections whose entries have a web page", async () => {
		host = await createEnv();
		const id = await createEntry({ content: [paragraph("Body text"), { _type: "someWidget", _key: "w" }] });
		expect(await webPageToggle()).toBe("true");
		const linked = await testEmail(id);
		expect(linked).toContain(">Read on the web</a>");
		expect(linked).toContain("Continue reading on the web");

		const saved = await host.admin.submit("/overview", "save_collection:posts", { title: "title", excerpt: "excerpt", body: "content", web_page: false });
		expect(saved.toast).toMatchObject({ type: "success", message: "Posts saved." });
		expect(await host.inspect.setting("webPages")).toEqual({ posts: false });
		expect(await webPageToggle()).toBe("false");
		const plain = await testEmail(id);
		expect(plain).toContain("Body text");
		expect(plain).not.toContain("on the web");
		expect(plain).not.toContain("https://example.com/posts/");
	});

	it("sends from a collection that is not routable, without asking for a web page", async () => {
		host = await createEnv({ routable: false });
		expect(await webPageToggle()).toBeUndefined();
		await respondBroadcast(host);
		const id = await createEntry();
		await runScheduler(await approveScheduled(id));
		expect((await record(id))?.status).toBe("sent");
		const [{ html }] = drafts(host);
		expect(html).toContain("Body text");
		expect(html).not.toContain("on the web");
	});

	it("puts every setting under one tab", async () => {
		host = await createEnv();
		const tabs = tabsOf(await host.admin.loadPage("/overview"));
		const expected = {
			Overview: [],
			Reports: ["report_period", "report_dates", "count_subscribers"],
			Sending: ["api_key", "sender_name", "tagline", "from_address", "reply_to", "footer_text", "sender_address"],
			Collections: ["collections", "reload", "collection_name", "collection_tagline", "collection_from", "collection_reply_to", "segment", "lock_segment", "topic", "lock_topic", "title", "excerpt", "image", "body", "show_title", "web_page", "collection_footer"],
			Appearance: ["preview_path"],
			"Sign-up": ["privacy_url", "site_key", "turnstile_secret"],
			Advanced: ["picture_home", "clear_broadcasts", "reset_settings"],
		};
		expect(Object.keys(tabs)).toEqual(Object.keys(expected));
		for (const [label, ids] of Object.entries(expected)) {
			for (const id of ids) {
				const found = Object.keys(tabs).filter((tab) => tabs[tab].includes(`"action_id":"${id}"`));
				expect(found, id).toEqual([label]);
			}
		}
	});

	it("saves one section without touching the others", async () => {
		host = await createEnv();
		const keys = ["name", "tagline", "fromAddress", "replyTo", "enabledCollections", "audiences", "senders", "senderAddress", "footerText", "logoUrl"];
		await host.fixtures.plugin.setting("logoUrl", "/logo.png");
		const sender = { sender_name: "News", from_address: "news@example.com", reply_to: "hi@example.com", footer_text: "Hello" };
		await host.admin.submit("/overview", "save_sender", { ...sender, sender_address: "1 Example Street\nLondon" });
		await host.admin.submit("/overview", "save_collection:posts", { collection_name: "Events", collection_from: "events@example.com", segment: SEGMENT_ID, topic: TOPIC_ID });
		const read = async () => Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await host.inspect.setting(key)])));
		const before = await read();
		expect(before).toEqual({
			name: "News",
			tagline: "",
			fromAddress: "news@example.com",
			replyTo: "hi@example.com",
			enabledCollections: ["posts"],
			audiences: { posts: { segmentId: SEGMENT_ID, topicId: TOPIC_ID } },
			senders: { posts: { name: "Events", tagline: "", fromAddress: "events@example.com", replyTo: "" } },
			senderAddress: "1 Example Street\nLondon",
			footerText: "Hello",
			logoUrl: "/logo.png",
		});

		await host.admin.submit("/overview", "save_collections", { collections: [] });
		expect(await read()).toEqual({ ...before, enabledCollections: [] });
		await host.admin.submit("/overview", "save_sender", { ...sender, sender_address: "" });
		expect((await read()).senderAddress).toBe("");
	});

	it("shows only the API key until Resend accepts one", async () => {
		host = await createEnv();
		await host.actions.plugin.updateSettings({ apiKey: "" });
		const first = await host.admin.loadPage("/overview");
		expect(tabsOf(first)).toEqual({});
		expect(JSON.stringify(first)).toContain('"action_id":"api_key"');

		await respondAudience();
		const connected = await host.admin.submit("/overview", "save_key", { api_key: "re_new" });
		expect(connected.toast?.message).toBe("Connected to Resend.");
		expect(Object.keys(tabsOf(connected))).toContain("Sending");
	});

	it("keeps the working API key when Resend rejects a new one", async () => {
		host = await createEnv();
		await host.admin.loadPage("/overview");
		await host.http.respond(
			"https://api.resend.com/segments?limit=100",
			json({ name: "invalid_api_key", message: "API key is invalid" }, 401),
		);
		const rejected = await host.admin.submit("/overview", "save_key", { api_key: "re_wrong" });
		expect(rejected.toast?.type).toBe("error");

		await respondAudience();
		await host.admin.act("/overview", "reload");
		const last = host.http.requests().at(-1);
		expect(last?.headers.authorization ?? last?.headers.Authorization).toBe(`Bearer ${API_KEY}`);
	});

	it("says what is missing when EmDash cannot keep the API key", async () => {
		host = await createEnv({ apiKey: false });
		const key = process.env.EMDASH_ENCRYPTION_KEY;
		delete process.env.EMDASH_ENCRYPTION_KEY;
		try {
			const saved = await host.admin.submit("/overview", "save_key", { api_key: "re_new" });
			expect(saved.toast).toMatchObject({ type: "error", message: expect.stringContaining("EMDASH_ENCRYPTION_KEY") });
		} finally {
			process.env.EMDASH_ENCRYPTION_KEY = key;
		}
	});

	it("clears broadcasts and saved choices but keeps settings", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await approveScheduled(id);
		expect(await record(id)).not.toBeNull();

		await respondAudience();
		const response = await host.admin.act("/overview", "clear_broadcasts");
		expect(response.toast?.type).toBe("success");
		expect(await record(id)).toBeNull();
		expect(await host.inspect.setting("fromAddress")).toBe("News <news@example.com>");
	});

	it("forgets the choices saved on an entry when the broadcasts are cleared, and accepts new ones", async () => {
		host = await createEnv();
		const id = await createEntry();
		const subject = async () =>
			/"action_id":"subject"[^}]*"initial_value":"([^"]*)"/.exec(JSON.stringify(await host.admin.actEditorPanel(PANEL, "posts", id, "edit")))?.[1];
		await savePanel(id, { subject: "Before" });
		expect(await subject()).toBe("Before");

		await respondAudience();
		await host.admin.act("/overview", "clear_broadcasts");
		expect(await subject()).toBe("");
		await savePanel(id, { subject: "After" });
		expect(await subject()).toBe("After");
	});

	it("keeps choices saved after a clear when the clock is behind", async () => {
		// The servers that answer two requests do not have to agree on the time.
		host = await createEnv({ settings: { choicesResetAt: Date.now() + 60_000 } });
		const id = await createEntry();
		await savePanel(id, { subject: "After" });
		expect(JSON.stringify(await host.admin.actEditorPanel(PANEL, "posts", id, "edit"))).toContain("After");
	});

	it("resets every setting but keeps the broadcasts", async () => {
		host = await createEnv();
		const id = await createEntry();
		await approveScheduled(id);
		const saves: Array<[string, Record<string, unknown>]> = [
			["save_sender", { sender_name: "News", from_address: "news@example.com", reply_to: "hi@example.com", tagline: "News that matters", sender_address: "1 Example Street" }],
			["save_collection:posts", { collection_from: "", collection_reply_to: "", segment: SEGMENT_ID, topic: TOPIC_ID }],
			["save_collection:posts", { title: "title", excerpt: "excerpt", body: "content", web_page: false, collection_footer: "Posts only" }],
			["save_preview_page", { preview_path: "/email-preview" }],
		];
		for (const [action, values] of saves) {
			expect((await host.admin.submit("/overview", action, values)).toast?.type, action).toBe("success");
		}
		const appearance = { siteTagline: "From the site", logoUrl: "/logo.png", iconUrl: "/icon.png", baseColor: "stone", accentColor: "emerald", font: "serif", radius: "large", footerText: "Hello" };
		for (const [key, value] of Object.entries(appearance)) await host.fixtures.plugin.setting(key, value);
		await host.fixtures.plugin.setting("previewPageVersion", 1);

		const response = await host.admin.act("/overview", "reset_settings");
		expect(response.toast).toMatchObject({ type: "success", message: "Settings reset. Your broadcasts were kept." });
		// A second load, so that nothing is answered from the memory of the first.
		for (const page of [response, await host.admin.loadPage("/overview")]) {
			expect(tabsOf(page)).toEqual({});
			expect(JSON.stringify(page)).toContain('"has_value":false');
		}
		const keys = [
			"apiKey", "name", "tagline", "siteTagline", "fromAddress", "replyTo", "audiences", "senders", "enabledCollections", "fieldMaps", "logoUrl", "iconUrl", "baseColor",
			"accentColor", "font", "radius", "senderAddress", "footerText", "footerTexts", "webPages", "showTitles", "previewPath", "previewPageVersion",
		];
		for (const key of keys) expect((await host.inspect.setting(key)) ?? null, key).toBeNull();
		expect((await record(id))?.status).toBe("approved");
	});

	it("does not bring back cleared choices when the settings are reset", async () => {
		host = await createEnv();
		const id = await createEntry();
		await savePanel(id, { subject: "Before" });
		await respondAudience();
		await host.admin.act("/overview", "clear_broadcasts");
		await host.admin.act("/overview", "reset_settings");

		await respondAudience();
		await host.admin.submit("/overview", "save_key", { api_key: API_KEY });
		await host.admin.submit("/overview", "save_collections", { collections: ["posts"] });
		expect(JSON.stringify(await host.admin.actEditorPanel(PANEL, "posts", id, "edit"))).not.toContain("Before");
	});

	it("says so when an entry publishes after the settings were reset, and can still send it later", async () => {
		host = await createEnv();
		const id = await createEntry();
		const at = await approveScheduled(id);
		await host.admin.act("/overview", "reset_settings");
		await runScheduler(at);
		expect(drafts(host)).toEqual([]);
		expect(await record(id)).toMatchObject({ status: "failed", error: expect.stringContaining("turned off for this collection") });

		await respondAudience();
		await host.admin.submit("/overview", "save_key", { api_key: API_KEY });
		await host.admin.submit("/overview", "save_sender", { sender_name: "News", from_address: "news@example.com" });
		await host.admin.submit("/overview", "save_collections", { collections: ["posts"] });
		await respondBroadcast(host);
		const retried = await host.admin.act("/overview", "retry", { value: `posts:${id}` });
		expect(retried.toast?.message).toBe("Broadcast sent.");
		expect((await record(id))?.status).toBe("sent");
	});

	it("still loads when the enabled collections have too many fields to show", async () => {
		host = await createEnv();
		const slugs = Array.from({ length: 8 }, (_, i) => `many${i}`);
		for (const slug of slugs) {
			await host.fixtures.collection({
				slug,
				label: slug,
				fields: Array.from({ length: 25 }, (_, i) => ({ slug: `f${i}`, label: `F${i}`, type: "string" as const })),
			});
		}
		await host.fixtures.plugin.setting("enabledCollections", ["posts", ...slugs]);
		await Promise.all([seedRecords("sent", 5), seedRecords("failed", 5), seedRecords("approved", 5)]);
		const { Collections } = tabsOf(await host.admin.loadPage("/overview"));
		expect(Collections).toContain('"block_id":"collection:posts:true"');
		expect(Collections).toMatch(/There is no room to show the settings of: .*many7/);
	});

	it("unlinks a sent entry so it can be scheduled again", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await runScheduler(await approveScheduled(id));
		expect((await record(id))?.status).toBe("sent");

		const response = await host.admin.act("/overview", "unlink", { value: `posts:${id}` });
		expect(response.toast?.type).toBe("success");
		expect(await record(id)).toBeNull();
		expect(tabsOf(response).Reports).toContain("No broadcasts in this period");
	});
});

/** What each of these guards against was once possible. */
describe("the email that was reviewed is the one that goes out", () => {
	const update = async (id: string, data: Record<string, unknown>) => {
		const updated = await host.actions.content.update("posts", id, { data });
		if (!updated.success) throw new Error(JSON.stringify(updated.error));
		await host.waitForDeferredTasks();
	};

	it("sends the newest version from a collection with revisions, where EmDash keeps it apart from the entry", async () => {
		host = await createEnv({ revisions: true });
		await respondBroadcast(host);
		const id = await createEntry({ title: "First" });
		const picture = { provider: "external", id: "", src: "https://example.com/hills.jpg", alt: "Hills" };
		await update(id, { title: "Second", content: [paragraph("Newest text")], featured_image: picture });
		const at = await approveScheduled(id);
		expect(await record(id)).toMatchObject({ status: "approved", title: "Second" });
		await runScheduler(at);
		expect((await record(id))?.status).toBe("sent");
		expect(drafts(host)[0].html).toContain("Newest text");
		expect(drafts(host)[0].html).toContain("hills.jpg");
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("cancels it when an entry with revisions is edited, and brings it back only when it is rescheduled unchanged", async () => {
		host = await createEnv({ revisions: true });
		await respondBroadcast(host);
		const id = await createEntry({ title: "First" });
		await update(id, { title: "Second" });
		await approveScheduled(id);
		await host.actions.content.unschedule("posts", id);
		await host.waitForDeferredTasks();
		const at = FUTURE();
		await host.actions.content.schedule("posts", id, at);
		await host.waitForDeferredTasks();
		expect((await record(id))?.status).toBe("approved");
		await update(id, { title: "Third" });
		expect(await record(id)).toMatchObject({ status: "lapsed", error: "The entry changed after the broadcast was scheduled." });
		await runScheduler(at);
		expect(drafts(host)).toEqual([]);
	});

	it("sends nothing when an unscheduled entry is published later, and does not bring it back after that", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await approveScheduled(id);
		await host.actions.content.unschedule("posts", id);
		await host.waitForDeferredTasks();
		await host.actions.content.publish("posts", id);
		await host.waitForDeferredTasks();
		expect(drafts(host)).toEqual([]);
		expect(await record(id)).toBeNull();
		expect(await loadPanel(id)).toContain("Send broadcast now");
	});

	it("sends nothing for an entry that comes back from the trash", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await approveScheduled(id);
		await host.actions.content.trash("posts", id);
		await host.waitForDeferredTasks();
		expect(await record(id)).toBeNull();
	});

	it("asks for another look when the entry, the choices or the sender changed while the review was open", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		await savePanel(id);
		const button = async () => /"action_id":"send_now"[^{}]*"value":"([^"]+)"/.exec(await loadPanel(id))?.[1];
		const changes = [
			() => update(id, { content: [paragraph("Not reviewed")] }),
			() => savePanel(id, { subject: "Another subject" }),
			() => host.fixtures.plugin.setting("fromAddress", "Other <other@example.com>"),
		];
		for (const change of changes) {
			const value = await button();
			expect(value).toBeTruthy();
			await change();
			const response = await host.admin.actEditorPanel(PANEL, "posts", id, "send_now", { value });
			expect(response.toast).toMatchObject({ type: "error", message: expect.stringContaining("Review it again") });
		}
		expect((await host.admin.actEditorPanel(PANEL, "posts", id, "send_now")).toast?.type).toBe("error");
		expect(drafts(host)).toEqual([]);
		await press(host, id, "send_now");
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("goes out from the sender it was approved with", async () => {
		host = await createEnv({ settings: { replyTo: "hi@example.com" } });
		await respondBroadcast(host);
		const id = await createEntry();
		const at = await approveScheduled(id);
		await host.fixtures.plugin.setting("fromAddress", "Other <other@example.com>");
		await host.fixtures.plugin.setting("replyTo", "");
		await runScheduler(at);
		expect(drafts(host)[0]).toMatchObject({ from: "News <news@example.com>", reply_to: "hi@example.com" });
	});

	it("needs a new review, not a retry, once the sender of a failed broadcast has changed", async () => {
		host = await createEnv();
		const id = await failedEntry();
		await host.fixtures.plugin.setting("fromAddress", "Other <other@example.com>");
		const panel = await loadPanel(id);
		expect(panel).not.toContain("Retry broadcast");
		expect(panel).toContain("Send broadcast now");
		const retried = await host.admin.act("/overview", "retry", { value: `posts:${id}` });
		expect(retried.toast?.message).toContain("The sender has changed");
		expect(sends(host)).toEqual(["bc_1"]);
	});

	it("does not say a broadcast is unscheduled while it is going out", async () => {
		host = await createEnv();
		const id = await createEntry();
		await approveScheduled(id);
		const approved = await record(id);
		await host.fixtures.plugin.storage("broadcasts", `posts:${id}`, { ...approved, status: "sending", updatedAt: new Date().toISOString() });
		expect((await host.admin.actEditorPanel(PANEL, "posts", id, "revoke")).toast?.type).toBe("error");
		expect((await savePanel(id, { subject: "Too late" })).toast?.type).toBe("error");
		expect((await record(id))?.status).toBe("sending");
	});

	it("lists a send that was interrupted, and checks it before sending it again", async () => {
		host = await createEnv();
		const id = await failedEntry();
		const interrupt = async () => {
			const old = await record(id);
			await host.fixtures.plugin.storage("broadcasts", `posts:${id}`, { ...old, status: "sending", updatedAt: new Date(Date.now() - 600_000).toISOString() });
		};
		await interrupt();
		const { Overview } = tabsOf(await host.admin.loadPage("/overview"));
		expect(Overview).toContain("Needs attention");
		expect(Overview).toContain("Interrupted");
		expect(Overview).toContain('"action_id":"retry"');

		await respondFirst({ status: "sent", sent_at: "2026-12-01T09:00:00Z" });
		const retried = await host.admin.act("/overview", "retry", { value: `posts:${id}` });
		expect(retried.toast?.message).toBe("This broadcast had already been sent.");
		expect((await record(id))?.status).toBe("sent");
		expect(sends(host)).toEqual(["bc_1"]);
	});
});

describe("what editors are told and may do", () => {
	it("never names Resend in the entry panel, also when something goes wrong", async () => {
		host = await createEnv();
		const id = await failedEntry(json({ name: "restricted_api_key" }, 401));
		expect(await loadPanel(id)).toContain("restricted");
		expect(await loadPanel(id)).not.toMatch(/Resend\b/);
	});

	it("sends tests to their own address only, once the site has a preview page", async () => {
		host = await createEnv({ settings: { previewPath: "/email-preview" } });
		const id = await createEntry();
		await host.http.respond("https://api.resend.com/emails", json({ id: "em_1" }));
		const editor = await host.fixtures.user({ email: "editor@example.com", role: "editor" });
		await host.admin.submitEditorPanel(PANEL, "posts", id, "test_email", { test_to: "victim@example.org" }, { user: editor });
		const [sent] = host.http.requests().filter((r) => r.url === "https://api.resend.com/emails");
		expect(JSON.parse(new TextDecoder().decode(sent.body)).to).toEqual(["editor@example.com"]);
	});
});

const METRICS = "https://api.resend.com/emails/metrics";
const NUMBERS = { sent: 210, delivered: 200, unique_opened: 90, unique_clicked: 25, unsubscribed: 3, bounced: 10, complained: 1 };
const metricsUrl = (ids: string[], since: string) =>
	`${METRICS}?start_date=${since}&dimensions=broadcast&metrics=${Object.keys(NUMBERS).join(",")}&broadcast_id=${ids.join(",")}`;

/** What Resend counted for broadcasts made by `seedRecords`, newest first. */
const respondResults = (numbers: number[], values: Partial<typeof NUMBERS> = {}) =>
	host.http.respond(
		metricsUrl(numbers.map((i) => `bc_${i}`), dayOf(SEEDED + Math.min(...numbers) * 60_000 - 86_400_000)),
		json({ object: "metrics", data: numbers.map((i) => ({ broadcast_id: `bc_${i}`, broadcast_name: "x", ...NUMBERS, ...values })) }),
	);

describe("reports", () => {
	const user = (role: "admin" | "editor" | "author" | "subscriber") => host.fixtures.user({ email: `${role}@example.com`, role });
	const DETAILS = `posts:sent-0|12m`;

	it("adds up what was sent in a period, and lists each broadcast with its own numbers", async () => {
		host = await createEnv();
		await seedRecords("sent", 2);
		await respondResults([1, 0]);
		const { Reports } = tabsOf(await host.admin.loadPage("/overview"));
		expect(Reports).toContain('{"label":"Delivered","value":"400","description":"95.2% of 420 sent"}');
		expect(Reports).toContain('{"label":"Opened","value":"180","description":"45% of delivered"}');
		expect(Reports).toContain('{"label":"Bounced","value":"20","description":"4.8% of sent"}');
		expect(Reports).toMatch(/"name":"sent 1"[^{}]*"delivered":"200","opened":"90 \(45%\)","clicked":"25 \(12.5%\)","unsubscribed":"3 \(1.5%\)"/);
		expect(Reports).not.toContain("were counted");
	});

	it("only shows what was sent in the chosen dates, both included", async () => {
		host = await createEnv();
		await seedRecords("sent", 1);
		const show = async (from: string, to: string) => {
			await respondResults([0]);
			return host.admin.submit("/overview", "report_dates", { from, to });
		};
		const at = dayOf(SEEDED);
		const inside = await show(at, at);
		expect(tabsOf(inside).Reports).toContain("sent 0");
		const tab = inside.blocks.find((block) => block.type === "tab");
		expect(tab?.type === "tab" && tab.panels[tab.default_tab ?? 0].label).toBe("Reports");
		expect(tabsOf(await show(dayOf(SEEDED + 86_400_000), dayOf(Date.now()))).Reports).toContain("No broadcasts in this period");
		expect(tabsOf(await show("2020-01-01", dayOf(SEEDED - 86_400_000))).Reports).toContain("No broadcasts in this period");
		for (const [from, to] of [[at, "2020-01-01"], ["2026-02-31", at], ["", at]]) expect((await show(from, to)).toast?.type).toBe("error");
	});

	it("still lists the broadcasts when the numbers cannot be loaded", async () => {
		host = await createEnv();
		await seedRecords("sent", 1);
		await host.http.respond(metricsUrl(["bc_0"], dayOf(SEEDED - 86_400_000)), json({ message: "down" }, 500));
		const { Reports } = tabsOf(await host.admin.loadPage("/overview"));
		expect(Reports).toContain("The results could not be loaded. down");
		expect(Reports).toMatch(/"name":"sent 0"[^{}]*"delivered":"–"/);
	});

	it("says why there are no opens or clicks, and only shows administrators where to change that", async () => {
		host = await createEnv();
		await seedRecords("sent", 1);
		await respondResults([0], { unique_opened: 0, unique_clicked: 0 });
		const forAdmin = tabsOf(await host.admin.loadPage("/overview")).Reports;
		expect(forAdmin).toContain("No opens or clicks were counted. Resend only counts them once tracking is on");
		expect(forAdmin).toContain("How to turn on tracking");
		await respondResults([0], { unique_opened: 0 });
		const forEditor = tabsOf(await host.admin.loadPage("/overview", { user: await user("editor") })).Reports;
		expect(forEditor).toContain("No opens were counted. An administrator can check");
		expect(forEditor).not.toMatch(/Resend\b/);
	});

	it("opens one broadcast with its most clicked links, and goes back to the same period", async () => {
		host = await createEnv();
		await seedRecords("sent", 1);
		const details = async (as?: "editor") => {
			await respondResults([0]);
			await host.http.respond(`${BROADCASTS}/bc_0/clicked-links?limit=10`, json({ data: [{ id: "x", url: "https://example.com/posts/hello/", clicks: 42, unique_clicks: 30 }], has_more: false }));
			return JSON.stringify(await host.admin.act("/overview", "results", { value: DETAILS, ...(as ? { user: await user(as) } : {}) }));
		};
		const forAdmin = await details();
		expect(forAdmin).toContain('{"url":"example.com/posts/hello","people":"30","clicks":"42"}');
		expect(forAdmin).toContain('"action_id":"reports","label":"Back to Reports","style":"secondary","value":"12m"');
		expect(forAdmin).toContain("Open in Resend");
		expect(forAdmin).toContain('"action_id":"unlink"');
		const forEditor = await details("editor");
		expect(forEditor).toContain("example.com/posts/hello");
		expect(forEditor).not.toMatch(/Resend\b/);
		expect(forEditor).not.toContain('"action_id":"unlink"');

		const gone = await host.admin.act("/overview", "results", { value: "posts:nothing|90d" });
		expect(gone.toast?.type).toBe("error");
		expect(tabsOf(gone).Reports).toContain("Last 90 days");
	});

	it("shows the results in the entry once it is sent, with the link to Resend for administrators only", async () => {
		host = await createEnv();
		await respondBroadcast(host);
		const id = await createEntry();
		await host.actions.content.publish("posts", id);
		await savePanel(id);
		await press(host, id, "send_now");
		expect((await record(id))?.status).toBe("sent");
		const respond = () => host.http.respond(metricsUrl(["bc_1"], dayOf(Date.now() - 86_400_000)), json({ data: [{ broadcast_id: "bc_1", ...NUMBERS }] }));
		await respond();
		const forAdmin = await loadPanel(id);
		expect(forAdmin).toContain('{"label":"Opened","value":"90 (45%)"}');
		expect(forAdmin).toContain("Open in Resend");
		await respond();
		const forEditor = JSON.stringify(await host.admin.loadEditorPanel(PANEL, "posts", id, { user: await user("editor") }));
		expect(forEditor).toContain('{"label":"Opened","value":"90 (45%)"}');
		expect(forEditor).not.toMatch(/Resend\b/);
	});

	it("puts the last and the next broadcast on the dashboard, and what is stuck", async () => {
		host = await createEnv();
		expect(JSON.stringify(await host.admin.loadWidget("latest"))).toContain("No broadcasts have been sent yet.");
		await seedRecords("sent", 2);
		await seedRecords("approved", 1);
		await seedRecords("failed", 1);
		await respondResults([1]);
		const card = JSON.stringify(await host.admin.loadWidget("latest", { user: await user("editor") }));
		expect(card).toContain('"text":"sent 1"');
		expect(card).toContain('{"label":"Delivered","value":"200"}');
		expect(card).toContain("Next: approved 0");
		expect(card).toContain("One entry will not send until someone acts on it.");
	});

	it("shows nothing to people who cannot publish, and does nothing for them", async () => {
		host = await createEnv();
		await seedRecords("sent", 1);
		await seedRecords("failed", 1);
		for (const role of ["author", "subscriber"] as const) {
			const as = { user: await user(role) };
			const answers = [
				await host.admin.loadPage("/overview", as),
				await host.admin.loadWidget("latest", as),
				await host.admin.act("/overview", "results", { value: DETAILS, ...as }),
				await host.admin.act("/overview", "clear", { value: "posts:failed-0", ...as }),
				await host.admin.act("/overview", "count_subscribers", as),
				await host.admin.submit("/overview", "save_sender", { from_address: "x@example.com" }, as),
			];
			for (const answer of answers) expect(answer).toEqual({ blocks: [{ type: "context", text: "Editors see the site's email broadcasts and their results here." }] });
		}
		expect(await record("failed-0")).not.toBeNull();
		expect(host.http.requests()).toEqual([]);
	});

	const CONTACTS = `https://api.resend.com/segments/${SEGMENT_ID}/contacts?limit=100`;
	const people = (page: number, unsubscribed = 0) => Array.from({ length: 100 }, (_, i) => ({ id: `p${page}-${i}`, email: `secret${page}-${i}@example.com`, unsubscribed: i < unsubscribed }));

	it("counts the subscribers of a long list in more than one press, without keeping who they are", async () => {
		host = await createEnv();
		await host.http.respond(CONTACTS, json({ data: people(0, 10), has_more: true }));
		for (let page = 1; page <= 20; page++) {
			await host.http.respond(`${CONTACTS}&after=p${page - 1}-99`, json({ data: people(page), has_more: page < 20 }));
		}
		const editor = { user: await user("editor") };
		const first = await host.admin.act("/overview", "count_subscribers", editor);
		expect(first.toast?.message).toContain("Not finished yet");
		expect(JSON.stringify(first.blocks)).toContain("1,790 counted so far");
		const second = await host.admin.act("/overview", "count_subscribers", editor);
		expect(second.toast).toMatchObject({ type: "success" });
		expect(JSON.stringify(second.blocks)).toContain('{"name":"Subscribers","count":"2,090"}');
		expect(tabsOf(await host.admin.loadPage("/overview")).Reports).toContain('{"name":"Subscribers","count":"2,090"}');
		expect(JSON.stringify(await host.inspect.kv.list())).not.toContain("secret");
	});

	it("goes on with a count that failed halfway, and does not show an unread list as empty", async () => {
		host = await createEnv();
		await host.http.respond(CONTACTS, json({ message: "down" }, 500));
		const failed = await host.admin.act("/overview", "count_subscribers");
		expect(failed.toast).toMatchObject({ type: "error" });
		expect(JSON.stringify(failed.blocks)).not.toContain('"count":');
		await host.http.respond(CONTACTS, json({ data: people(0), has_more: true }));
		await host.http.respond(`${CONTACTS}&after=p0-99`, json({ message: "down" }, 500));
		await host.admin.act("/overview", "count_subscribers");
		await host.http.respond(`${CONTACTS}&after=p0-99`, json({ data: people(1).slice(0, 7), has_more: false }));
		expect(JSON.stringify((await host.admin.act("/overview", "count_subscribers")).blocks)).toContain('"count":"107"');
	});
});
