import type { CollectionSchemaInfo, StorageCollection } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { schema } from "./ctx.js";
import { contentHash, resolveFieldMap } from "./fields.js";
import { countSent, picturesInUse } from "./pictures.js";
import { lacksTopic, type Prepared } from "./prepare.js";
import { describeError, ProviderError, type FoundBroadcast } from "./providers/provider.js";
import { clientFor, loadAudience, senderFor } from "./settings.js";
import type { BroadcastRecord, EntryLike, Settings } from "./types.js";
import { NO_API_KEY, NO_FROM_ADDRESS } from "./ui.js";

/** A send stuck in `sending` for longer than this was interrupted. See `reconcileStale`. */
const STALE_SENDING_MS = 5 * 60 * 1000;

const LAPSED = "The entry changed after the broadcast was scheduled.";

export const recordId = (collection: string, entryId: string) => `${collection}:${entryId}`;

function store(ctx: PluginContext): StorageCollection<BroadcastRecord> {
    return ctx.storage.broadcasts as StorageCollection<BroadcastRecord>;
}

export async function getRecord(
    ctx: PluginContext,
    collection: string,
    entryId: string,
): Promise<BroadcastRecord | null> {
    return store(ctx).get(recordId(collection, entryId));
}

/** Whether editing the entry has to cancel this one: it is scheduled, or it would be again when the entry is rescheduled. */
const isPending = (record: BroadcastRecord): boolean =>
    record.status === "approved" || (record.status === "inactive" && record.prevStatus === "approved");

const sameSender = (settings: Settings, record: BroadcastRecord): boolean => {
    const { from, replyTo } = senderFor(settings, record.collection);
    return from === record.from && replyTo === record.replyTo;
};

/** A retry sends the email as it was approved, so another sender needs a new review. */
export const canRetry = (settings: Settings, record: BroadcastRecord | null, entry: EntryLike): record is BroadcastRecord =>
    record?.status === "failed" && entry.status === "published" && sameSender(settings, record);

export async function getCollectionInfo(
    ctx: PluginContext,
    slug: string,
): Promise<CollectionSchemaInfo | null> {
    return schema(ctx).getCollection(slug);
}

interface Held {
    value: BroadcastRecord;
    revision: string;
}

/**
 * Read-modify-write with compare-and-set. `fn` returns null to leave the record alone. `held` is the record as it was last
 * read or written, which saves a read, as every one counts toward the sandbox's limit.
 */
async function mutate(
    ctx: PluginContext,
    id: string,
    fn: (record: BroadcastRecord) => BroadcastRecord | null,
    held?: Held,
): Promise<Held | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const current = attempt === 0 && held ? held : await store(ctx).getVersioned(id);
        const next = current && fn(current.value);
        if (!next) return null;
        const value = { ...next, updatedAt: new Date().toISOString() };
        const result = await store(ctx).compareAndSet(id, current.revision, value);
        if (result.applied) return { value, revision: result.revision };
    }
    return null;
}

const asSent = (record: BroadcastRecord, sentAt?: string): BroadcastRecord => ({
    ...record,
    status: "sent",
    prevStatus: undefined,
    sentAt: sentAt ?? new Date().toISOString(),
    error: undefined,
    html: "",
    text: "",
});

const notChecked = (error: unknown) => `Nothing was sent, because the earlier attempt could not be checked. ${describeError(error)}`;

/**
 * An attempt that failed can have left a draft at the provider, and may have gone out after all. Before another email takes
 * its place the draft is deleted, so that it can never be sent as well. Returns why that is not possible, or null.
 */
async function dropEarlierAttempt(ctx: PluginContext, settings: Settings, record: BroadcastRecord): Promise<string | null> {
    const client = clientFor(ctx, settings);
    const { broadcastId } = record;
    if (!broadcastId || !client) return null;
    let found: FoundBroadcast | null;
    try {
        found = await client.getBroadcast(broadcastId);
        if (found?.isDraft) await client.deleteBroadcast(broadcastId);
    } catch (error) {
        return notChecked(error);
    }
    if (!found || found.isDraft) return null;
    const { sentAt } = found;
    const sent = await mutate(ctx, recordId(record.collection, record.entryId), (r) =>
        r.broadcastId === broadcastId && r.status !== "sending" && r.status !== "sent" ? asSent(r, sentAt) : null,
    );
    if (sent) await countSent(ctx, sent.value);
    return "This broadcast had already been sent, so it was not sent again.";
}

type ApproveResult = { ok: true } | { ok: false; errors: string[] };

export async function approveEntry(
    ctx: PluginContext,
    settings: Settings,
    prep: Prepared,
    entry: EntryLike,
    user: { id: string; email?: string } | undefined,
    sendAfter: string | null,
): Promise<ApproveResult> {
    const errors = [...prep.render.errors, ...prep.render.sendErrors];
    if (!settings.apiKey) errors.push(NO_API_KEY);
    if (!prep.sender.from) errors.push(NO_FROM_ADDRESS);
    if (!prep.audience) errors.push("Choose a segment.");
    if (errors.length > 0 || !prep.audience) return { ok: false, errors };

    const id = recordId(prep.collection.slug, entry.id);
    const existing = await store(ctx).getVersioned(id);
    if (existing?.value.status === "sending") {
        return { ok: false, errors: ["This entry is being sent right now."] };
    }
    if (existing?.value.status === "sent") {
        return { ok: false, errors: ["A broadcast has already been sent for this entry."] };
    }
    const blocked = existing ? await dropEarlierAttempt(ctx, settings, existing.value) : null;
    if (blocked) return { ok: false, errors: [blocked] };

    const record: BroadcastRecord = {
        collection: prep.collection.slug,
        entryId: entry.id,
        title: prep.fields.title,
        status: "approved",
        segmentId: prep.audience.segmentId,
        segmentName: prep.audience.segmentName,
        ...(prep.audience.topicId
            ? { topicId: prep.audience.topicId, topicName: prep.audience.topicName }
            : {}),
        ...prep.sender,
        subject: prep.subject,
        preheader: prep.preheader,
        html: prep.render.html,
        text: prep.render.text,
        pictures: picturesInUse(settings),
        usesLibrary: prep.render.usesLibrary,
        contentHash: prep.hash,
        approvedBy: user?.email || user?.id || "unknown",
        sendAfter,
        updatedAt: new Date().toISOString(),
    };
    const result = await store(ctx).compareAndSet(id, existing?.revision ?? null, record);
    if (!result.applied) {
        return { ok: false, errors: ["The broadcast changed while saving. Try again."] };
    }
    return { ok: true };
}

/**
 * Remove an approval (or a lapsed/failed/inactive record). Sent and sending records stay, and so does one that
 * was attempted before, as an inactive record: that attempt has to be checked before the next one.
 */
export async function revokeApproval(
    ctx: PluginContext,
    collection: string,
    entryId: string,
    permanent = false,
): Promise<boolean> {
    const id = recordId(collection, entryId);
    const current = await store(ctx).getVersioned(id);
    if (!current) return false;
    if (current.value.status === "sent" || current.value.status === "sending") return false;
    if (current.value.broadcastId && !permanent) {
        return (await mutate(ctx, id, (r) =>
            r.status === "sent" || r.status === "sending" ? null : { ...r, status: "inactive", prevStatus: undefined }, current,
        )) !== null;
    }
    return (await store(ctx).compareAndDelete(id, current.revision)).applied;
}

/** Approval whose entry content no longer matches the snapshot becomes `lapsed`. */
export async function lapseIfChanged(
    ctx: PluginContext,
    settings: Settings,
    collection: CollectionSchemaInfo,
    entry: EntryLike,
): Promise<void> {
    const id = recordId(collection.slug, entry.id);
    const record = await store(ctx).get(id);
    if (!record || !isPending(record)) return;
    const hash = await contentHash(entry, resolveFieldMap(collection, settings.fieldMaps[collection.slug]));
    if (hash === record.contentHash) return;
    await mutate(ctx, id, (r) =>
        isPending(r) && r.contentHash !== hash
            ? { ...r, status: "lapsed", prevStatus: undefined, error: LAPSED }
            : null,
    );
}

/** The entry was unscheduled or unpublished, so nothing may go out. Scheduling it again revives what was approved. */
export async function deactivate(ctx: PluginContext, collection: string, entryId: string): Promise<void> {
    await mutate(ctx, recordId(collection, entryId), (r) =>
        r.status === "sent" || r.status === "sending" || r.status === "inactive" ? null : { ...r, status: "inactive", prevStatus: r.status },
    );
}

/** An entry was (re)scheduled: refresh the send time and revive a deactivated approval if nothing changed. */
export async function onScheduled(
    ctx: PluginContext,
    settings: Settings,
    collection: CollectionSchemaInfo,
    entry: EntryLike,
    scheduledAt: string | null,
): Promise<void> {
    const id = recordId(collection.slug, entry.id);
    const hash = await contentHash(entry, resolveFieldMap(collection, settings.fieldMaps[collection.slug]));
    await mutate(ctx, id, (r) => {
        if (r.status === "inactive" && r.prevStatus === "approved") {
            if (r.contentHash !== hash) return { ...r, status: "lapsed", prevStatus: undefined, error: LAPSED };
            return { ...r, status: "approved", prevStatus: undefined, sendAfter: scheduledAt };
        }
        if (r.status === "approved") return { ...r, sendAfter: scheduledAt };
        return null;
    });
}

type SendOutcome = { ok: true } | { ok: false; message: string };

function broadcastName(title: string, maxLength: number): string {
    const suffix = ` (${new Date().toISOString().slice(0, 10)})`;
    return `${title.slice(0, maxLength - suffix.length).trimEnd()}${suffix}`;
}

/**
 * Send the approved snapshot as a broadcast, exactly once.
 *
 * The approval is claimed with compare-and-set before any request is made, so a double-fired hook, a retry click and a
 * concurrent publish cannot both send. The broadcast is first created as a draft, and its id is kept before it is sent. Every
 * later attempt sends that same broadcast, so one whose answer got lost cannot go out twice.
 * Only the approved snapshot is sent, never the live fields.
 */
export async function sendRecord(
    ctx: PluginContext,
    settings: Settings,
    collection: CollectionSchemaInfo,
    entry: EntryLike,
    options: { retry?: boolean } = {},
): Promise<SendOutcome> {
    const id = recordId(collection.slug, entry.id);
    const existing = await store(ctx).getVersioned(id);
    if (!existing) return { ok: false, message: "No broadcast is scheduled for this entry." };

    const canSend = (r: BroadcastRecord) => r.status === "approved" || (options.retry === true && r.status === "failed");
    if (!canSend(existing.value)) return { ok: false, message: "This broadcast was sent or changed in the meantime." };
    if (options.retry && !sameSender(settings, existing.value)) {
        return { ok: false, message: "The sender has changed since this broadcast was scheduled. Open the entry to review it, then send it again." };
    }
    // Only one from before 0.33.1, or from when there were no topics yet.
    if (options.retry && !existing.value.topicId) {
        try {
            const client = clientFor(ctx, settings);
            if (client && lacksTopic("", await loadAudience(ctx, client))) {
                return { ok: false, message: "This broadcast has no topic. Open the entry and send it again with one." };
            }
        } catch (error) {
            return { ok: false, message: describeError(error) };
        }
    }

    // Recorded, so that an email that did not go out with its entry shows under "Needs attention".
    if (!settings.enabledCollections.includes(collection.slug)) {
        const message = "Broadcasts were turned off for this collection when the entry was published, so nothing was sent.";
        await mutate(ctx, id, (r) => (canSend(r) ? { ...r, status: "failed", error: message } : null), existing);
        return { ok: false, message };
    }

    const hash = await contentHash(entry, resolveFieldMap(collection, settings.fieldMaps[collection.slug]));
    if (hash !== existing.value.contentHash) {
        await mutate(ctx, id, (r) => (canSend(r) ? { ...r, status: "lapsed", error: LAPSED } : null), existing);
        return { ok: false, message: `${LAPSED} Nothing was sent.` };
    }

    const attemptId = crypto.randomUUID();
    const claimed = await mutate(ctx, id, (r) => (canSend(r) ? { ...r, status: "sending", attemptId, error: undefined } : null), existing);
    if (!claimed) return { ok: false, message: "This broadcast is already being sent or has been sent." };

    let held = claimed;
    const keep = async (change: (r: BroadcastRecord) => BroadcastRecord): Promise<boolean> => {
        const next = await mutate(ctx, id, (r) => (r.attemptId === attemptId && r.status === "sending" ? change(r) : null), held);
        if (next) held = next;
        return next !== null;
    };
    const fail = async (message: string): Promise<SendOutcome> => {
        await keep((r) => ({ ...r, status: "failed", error: message }));
        ctx.log.error("Broadcast failed", { collection: collection.slug, entryId: entry.id, message });
        return { ok: false, message };
    };
    const succeed = async (sentAt?: string): Promise<SendOutcome> => {
        if (await keep((r) => asSent(r, sentAt))) await countSent(ctx, held.value);
        ctx.log.info("Broadcast sent", { collection: collection.slug, entryId: entry.id, broadcastId: held.value.broadcastId });
        return { ok: true };
    };

    const client = clientFor(ctx, settings);
    if (!client) return fail(NO_API_KEY);
    const { value: email } = claimed;
    let { broadcastId } = email;
    if (broadcastId) {
        let earlier: FoundBroadcast | null;
        try {
            earlier = await client.getBroadcast(broadcastId);
        } catch (error) {
            return fail(notChecked(error));
        }
        if (earlier && !earlier.isDraft) return succeed(earlier.sentAt);
        // Someone deleted the draft, so it takes a new one.
        if (!earlier) broadcastId = undefined;
    }
    if (!broadcastId) {
        try {
            const created = await client.createBroadcast({
                segmentId: email.segmentId,
                topicId: email.topicId,
                from: email.from,
                replyTo: email.replyTo || undefined,
                subject: email.subject,
                html: email.html,
                text: email.text,
                name: broadcastName(email.title, settings.provider.maxNameLength),
            });
            broadcastId = created.id;
        } catch (error) {
            return fail(describeError(error));
        }
        const kept = await keep((r) => ({ ...r, broadcastId }));
        if (!kept) return { ok: false, message: "This broadcast changed in the meantime, so nothing was sent." };
    }

    try {
        await client.sendBroadcast(broadcastId);
    } catch (error) {
        if (!(error instanceof ProviderError && error.uncertain)) return fail(describeError(error));
        const found = await client.getBroadcast(broadcastId).catch(() => null);
        if (found && !found.isDraft) return succeed(found.sentAt);
        return fail(`${describeError(error)} The broadcast may still have gone out. Retry checks that before sending it.`);
    }
    return succeed();
}

export const isStale = (record: BroadcastRecord): boolean =>
    record.status === "sending" && Date.now() - Date.parse(record.updatedAt) >= STALE_SENDING_MS;

/** Resolve a send that was interrupted (e.g. the worker was evicted mid-request). */
export async function reconcileStale(ctx: PluginContext, settings: Settings, record: BroadcastRecord): Promise<BroadcastRecord> {
    if (!isStale(record)) return record;
    let found: FoundBroadcast | null = null;
    // Nothing is sent before the id is kept.
    let error = "The send was interrupted before anything went out.";
    if (record.broadcastId) {
        try {
            found = (await clientFor(ctx, settings)?.getBroadcast(record.broadcastId)) ?? null;
        } catch {
            error = "The send was interrupted. Retry checks whether it went out before sending it.";
        }
    }
    const sent = found && !found.isDraft ? found : null;
    const next = await mutate(ctx, recordId(record.collection, record.entryId), (r) =>
        r.attemptId !== record.attemptId || r.status !== "sending" ? null : sent ? asSent(r, sent.sentAt) : { ...r, status: "failed", error },
    );
    if (next && sent) await countSent(ctx, next.value);
    return next?.value ?? record;
}
