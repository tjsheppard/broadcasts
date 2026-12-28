import type { PluginContext, SandboxedPlugin } from "emdash/plugin";
import { handleAdmin } from "./lib/admin.js";
import { toEntry } from "./lib/fields.js";
import { handlePanel } from "./lib/panel.js";
import { handlePageCheck, handlePreview, handleSaveBrand, handleSendToMe } from "./lib/preview.js";
import { handlePicture, handleResizer, handleSavePicture, handleStoredPicture } from "./lib/pictures.js";
import { loadSettings } from "./lib/settings.js";
import {
	deactivate,
	getCollectionInfo,
	getRecord,
	isSendable,
	lapseIfChanged,
	onScheduled,
	sendRecord,
} from "./lib/state.js";

/** Hooks must never throw into the content pipeline; failures are logged and recorded on the broadcast record. */
async function guard(ctx: PluginContext, hook: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
	} catch (error) {
		ctx.log.error(`${hook} failed`, { message: error instanceof Error ? error.message : String(error) });
	}
}

/**
 * Sandboxed plugin entry.
 *
 * Nothing is sent without an approval record whose content hash still matches
 * the entry when it publishes. See README.md for the full state machine.
 */
const plugin: SandboxedPlugin = {
	hooks: {
		"content:afterPublish": async (event, ctx) =>
			guard(ctx, "content:afterPublish", async () => {
				const entry = toEntry(event.content);
				if (!entry) return;
				const record = await getRecord(ctx, event.collection, entry.id);
				if (!record || !isSendable(record)) return;
				const settings = await loadSettings(ctx);
				const collection = await getCollectionInfo(ctx, event.collection);
				if (!collection) return;
				await sendRecord(ctx, settings, collection, entry);
			}),

		"content:afterSave": async (event, ctx) =>
			guard(ctx, "content:afterSave", async () => {
				if (event.isNew) return;
				const entry = toEntry(event.content);
				if (!entry) return;
				const record = await getRecord(ctx, event.collection, entry.id);
				if (!record || !isSendable(record)) return;
				const settings = await loadSettings(ctx);
				const collection = await getCollectionInfo(ctx, event.collection);
				if (!collection) return;
				await lapseIfChanged(ctx, settings, collection, entry);
			}),

		"content:afterSchedule": async (event, ctx) =>
			guard(ctx, "content:afterSchedule", async () => {
				const entry = toEntry(event.content);
				if (!entry) return;
				const record = await getRecord(ctx, event.collection, entry.id);
				if (!record) return;
				const settings = await loadSettings(ctx);
				const collection = await getCollectionInfo(ctx, event.collection);
				if (!collection) return;
				await onScheduled(ctx, settings, collection, entry, entry.scheduledAt ?? null);
			}),

		"content:afterUnschedule": async (event, ctx) =>
			guard(ctx, "content:afterUnschedule", async () => {
				const entry = toEntry(event.content);
				if (entry) await deactivate(ctx, event.collection, entry.id);
			}),

		"content:afterUnpublish": async (event, ctx) =>
			guard(ctx, "content:afterUnpublish", async () => {
				const entry = toEntry(event.content);
				if (entry) await deactivate(ctx, event.collection, entry.id);
			}),

		"content:afterDelete": async (event, ctx) =>
			guard(ctx, "content:afterDelete", async () => {
				await deactivate(ctx, event.collection, event.id, event.permanent);
			}),
	},

	routes: {
		// The Resend Broadcasts page. Settings writes are re-checked for admin role inside.
		admin: { permission: "content:publish_any", handler: handleAdmin },
		// Editor sidebar panel declared in emdash-plugin.jsonc.
		"editor/panel": { permission: "content:publish_any", handler: handlePanel },
		// What the site's own preview page shows. Called by examples/email-preview.astro.
		preview: { permission: "content:publish_any", handler: handlePreview },
		// The save button on that page. Re-checked for admin role inside.
		"preview/save": { permission: "content:publish_any", methods: ["POST"], handler: handleSaveBrand },
		// That page makes a small copy of the logo and icon. Re-checked for admin role inside.
		"preview/picture": { permission: "content:publish_any", methods: ["POST"], request: { body: "json" }, handler: handleSavePicture },
		// And adds them to the media library, unless they are kept here. Re-checked for admin role inside.
		"preview/stored": { permission: "content:publish_any", methods: ["POST"], request: { body: "json" }, handler: handleStoredPicture },
		// It also finds out whether the site can resize the pictures in entries. Re-checked for admin role inside.
		"preview/resizer": { permission: "content:publish_any", methods: ["POST"], request: { body: "json" }, handler: handleResizer },
		// The preview page sends a browser here to say which version it is. It takes a secret instead of a login.
		"page-check": {
			public: true,
			methods: ["GET"],
			request: { body: "none" },
			response: "raw",
			cacheControl: "no-store",
			handler: handlePageCheck,
		},
		// The copies that are kept here, for inboxes. It needs no login, and can only read them.
		picture: {
			public: true,
			methods: ["GET", "HEAD"],
			request: { body: "none" },
			response: "raw",
			cacheControl: "public, max-age=31536000, immutable",
			handler: handlePicture,
		},
		// The button that emails what that page shows to the person who presses it, and to nobody else.
		"preview/send": { permission: "content:publish_any", methods: ["POST"], handler: handleSendToMe },
	},
};

export default plugin;
