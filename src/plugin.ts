import type { PluginContext, SandboxedPlugin } from "emdash/plugin";
import { handleAdmin } from "./lib/admin.js";
import { loadEntry, toEntry } from "./lib/fields.js";
import { handlePanel } from "./lib/panel.js";
import { handlePageCheck, handlePreview, handleSaveBrand, handleSendToMe } from "./lib/preview.js";
import { handlePicture, handleResizer, handleSavePicture, handleStoredPicture } from "./lib/pictures.js";
import { loadSettings } from "./lib/settings.js";
import { handleConfirm, handleSignUp, handleSignUpForm } from "./lib/sign-up.js";
import {
	deactivate,
	getCollectionInfo,
	getRecord,
	lapseIfChanged,
	onScheduled,
	revokeApproval,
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

type Route = NonNullable<SandboxedPlugin["routes"]>[string];

/** A button of the preview page, for people who can publish. EmDash takes 1 MB unless told otherwise. */
const post = (handler: Extract<Route, { handler: unknown }>["handler"], maxBytes?: number): Route => ({
	permission: "content:publish_any",
	methods: ["POST"],
	request: { body: "json", ...(maxBytes ? { maxBytes } : {}) },
	handler,
});

/**
 * Sandboxed plugin entry.
 *
 * Nothing is sent without an approval record whose content hash still matches
 * the entry when it publishes. See README.md for the full state machine.
 */
const plugin: SandboxedPlugin = {
	hooks: {
		// Sending takes several requests, and a slow answer has to be waited for.
		"content:afterPublish": {
			timeout: 30_000,
			handler: async (event, ctx) =>
				guard(ctx, "content:afterPublish", async () => {
					const entry = toEntry(event.content);
					if (!entry) return;
					const record = await getRecord(ctx, event.collection, entry.id);
					// Unscheduled before, so the entry goes out without it. Scheduling the entry again must not bring it back.
					if (record?.status === "inactive" && record.prevStatus) await revokeApproval(ctx, event.collection, entry.id);
					if (record?.status !== "approved") return;
					const settings = await loadSettings(ctx);
					const collection = await getCollectionInfo(ctx, event.collection);
					if (!collection) return;
					await sendRecord(ctx, settings, collection, entry);
				}),
		},

		// What an entry looks like in these two events depends on whether its collection has revisions, so it is read again.
		"content:afterSave": async (event, ctx) =>
			guard(ctx, "content:afterSave", async () => {
				const id = toEntry(event.content)?.id;
				if (event.isNew || !id || !(await getRecord(ctx, event.collection, id))) return;
				const settings = await loadSettings(ctx);
				const collection = await getCollectionInfo(ctx, event.collection);
				const entry = await loadEntry(ctx, event.collection, id);
				if (collection && entry) await lapseIfChanged(ctx, settings, collection, entry);
			}),

		"content:afterSchedule": async (event, ctx) =>
			guard(ctx, "content:afterSchedule", async () => {
				const id = toEntry(event.content)?.id;
				if (!id || !(await getRecord(ctx, event.collection, id))) return;
				const settings = await loadSettings(ctx);
				const collection = await getCollectionInfo(ctx, event.collection);
				const entry = await loadEntry(ctx, event.collection, id);
				if (collection && entry) await onScheduled(ctx, settings, collection, entry, entry.scheduledAt ?? null);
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
				// An entry that is restored needs a new review.
				await revokeApproval(ctx, event.collection, event.id, event.permanent);
			}),
	},

	routes: {
		// The Broadcasts page and the card on the dashboard, which EmDash offers to everyone who can log in. Inside, only
		// editors get to see anything, and settings writes are re-checked for admin role.
		admin: {
			permission: "content:read",
			request: { body: "json", maxBytes: 64 * 1024, headers: ["origin"] },
			handler: handleAdmin,
		},
		// Editor sidebar panel declared in emdash-plugin.jsonc. EmDash limits the size of what it sends here.
		"editor/panel": { permission: "content:publish_any", handler: handlePanel },
		// What the site's own preview page shows. Called by examples/email-preview.astro. Copies from before 0.29.0 use GET, and are told to update.
		preview: { permission: "content:publish_any", methods: ["GET", "POST"], handler: handlePreview },
		// The save button on that page. Re-checked for admin role inside.
		"preview/save": post(handleSaveBrand, 64 * 1024),
		// That page makes a small copy of the logo and icon. Re-checked for admin role inside.
		"preview/picture": post(handleSavePicture),
		// And adds them to the media library, unless they are kept here. Re-checked for admin role inside.
		"preview/stored": post(handleStoredPicture),
		// It also finds out whether the site can resize the pictures in entries. Re-checked for admin role inside.
		"preview/resizer": post(handleResizer),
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
		// The sign-up form on the site, for visitors. Everything they send is checked inside.
		"sign-up/form": { public: true, methods: ["GET"], request: { body: "none" }, cacheControl: "public, max-age=60", handler: handleSignUpForm },
		"sign-up": { public: true, methods: ["POST"], request: { body: "json", maxBytes: 8 * 1024 }, handler: handleSignUp },
		"sign-up/confirm": { public: true, methods: ["POST"], request: { body: "json", maxBytes: 8 * 1024 }, handler: handleConfirm },
		// The button that emails what that page shows to the person who presses it, and to nobody else.
		"preview/send": post(handleSendToMe, 64 * 1024),
	},
};

export default plugin;
