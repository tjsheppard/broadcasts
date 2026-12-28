import type { Block, BlockResponse } from "@emdash-cms/blocks";
import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { content, frugal } from "./ctx.js";
import { toEntry } from "./fields.js";
import { fail, ok, readInput, sendTestEmail, str, type Toast } from "./forms.js";
import { previewLink, type Link } from "./preview.js";
import { prepare, type Prepared, type ResolvedAudience } from "./prepare.js";
import { describeError, type Provider, type ProviderClient } from "./providers/provider.js";
import { clientFor, deleteSelection, effectiveSiteUrl, loadAudience, loadSettings, saveSelection } from "./settings.js";
import {
    approveEntry,
    getCollectionInfo,
    getRecord,
    reconcileStale,
    revokeApproval,
    sendRecord,
} from "./state.js";
import type { AudienceLists, BroadcastRecord, EntryLike, Settings } from "./types.js";
import {
    audienceLabel,
    banner,
    broadcastsLink,
    divided,
    fmtTime,
    NO_FROM_ADDRESS,
    noApiKey,
    NONE_VALUE,
    KEEP_PICTURES,
} from "./ui.js";

type Button = Extract<Extract<Block, { type: "actions" }>["elements"][number], { type: "button" }>;

interface PanelEnv {
    ctx: PluginContext;
    settings: Settings;
    client: ProviderClient | null;
    collection: CollectionSchemaInfo;
    entry: EntryLike;
    user: SandboxedRouteContext["user"];
    lists: AudienceLists | null;
    listError: string | null;
    /** Link to this email on the site's preview page, if it has one. */
    preview: Link[];
}

async function fetchLists(
    ctx: PluginContext,
    client: ProviderClient | null,
    force: boolean,
): Promise<{ lists: AudienceLists | null; error: string | null }> {
    if (!client) return { lists: null, error: null };
    try {
        return { lists: await loadAudience(ctx, client, force), error: null };
    } catch (error) {
        return { lists: null, error: describeError(error) };
    }
}

export async function handlePanel(
    routeCtx: SandboxedRouteContext,
    rawCtx: PluginContext,
): Promise<BlockResponse> {
    const ctx = frugal(rawCtx);
    const ref = routeCtx.ui?.entry;
    if (!ref) return { blocks: [banner("Open this panel from a saved entry.", "alert")] };

    const settings = await loadSettings(ctx);
    if (!settings.enabledCollections.includes(ref.collection)) {
        return {
            blocks: [
                banner("Broadcasts are not enabled for this collection. An administrator can enable it in the Collections tab of Resend Broadcasts.", "default"),
                broadcastsLink(),
            ],
        };
    }

    const [collection, item] = await Promise.all([
        getCollectionInfo(ctx, ref.collection),
        content(ctx).get(ref.collection, ref.id),
    ]);
    const entry = toEntry(item);
    if (!collection || !entry) {
        return { blocks: [banner("This entry could not be loaded.", "error")] };
    }

    const client = clientFor(ctx, settings);
    const input = readInput(routeCtx.input);
    const isAction = input.type === "block_action" || input.type === "form_submit";

    const { lists, error: listError } = await fetchLists(ctx, client, input.action_id === "reload");
    const preview = previewLink(routeCtx, ctx, settings, "Preview email", ref);
    const env: PanelEnv = { ctx, settings, client, collection, entry, user: routeCtx.user, lists, listError, preview };

    let toast: Toast | undefined;
    if (isAction && input.action_id && !VIEW_ACTIONS.has(input.action_id)) {
        toast = await runAction(env, input.action_id, input.values ?? {});
    }

    // Re-read after an action so the view reflects the new state.
    const fresh = isAction ? toEntry(await content(ctx).get(ref.collection, ref.id)) : entry;
    env.entry = fresh ?? entry;

    const editing =
        isAction &&
        (input.action_id === "edit" || input.action_id === "reload" || (input.action_id === "save" && toast?.type === "error"));
    const blocks = await renderPanel(env, editing);
    return toast ? { blocks, toast } : { blocks };
}

/** Buttons that only switch between the Edit and Review views. */
const VIEW_ACTIONS = new Set(["edit", "cancel_edit"]);

async function runAction(
    env: PanelEnv,
    action: string,
    values: Record<string, unknown>,
): Promise<Toast> {
    const { ctx, settings, collection, entry } = env;
    const status = entry.status;

    switch (action) {
        case "reload":
            return env.listError ? fail(env.listError) : ok("Segments and topics reloaded.");

        case "save":
            return saveChoices(env, values);

        case "reset":
            return resetChoices(env);

        case "revoke":
            await revokeApproval(ctx, collection.slug, entry.id);
            return ok("Broadcast unscheduled.");

        case "approve":
        case "send_now": {
            if (!env.client) return fail(noApiKey(settings));
            if (env.listError) return fail(env.listError);
            const now = action === "send_now";
            if (now && status !== "published") return fail("The entry is not published.");
            if (!now && status !== "scheduled") return fail("The entry is not scheduled.");

            const prep = await prepare(ctx, settings, collection, entry, env.lists);
            const approved = await approveEntry(
                ctx,
                settings,
                prep,
                entry,
                env.user,
                now ? null : (entry.scheduledAt ?? null),
            );
            if (!approved.ok) return fail(approved.errors.join(" "));
            if (!now) return ok("Broadcast scheduled. It sends when the entry publishes.");

            const result = await sendRecord(ctx, settings, collection, entry);
            return result.ok ? ok("Broadcast sent.") : fail(result.message);
        }

        case "retry": {
            if (status !== "published") return fail("The entry is not published.");
            const result = await sendRecord(ctx, settings, collection, entry, { retry: true });
            return result.ok ? ok("Broadcast sent.") : fail(result.message);
        }

        case "test_email": {
            const prep = await prepare(ctx, settings, collection, entry, env.lists);
            return sendTestEmail(ctx, settings, {
                kind: "Test",
                to: values.test_to,
                user: env.user,
                subject: prep.subject,
                render: prep.render,
            });
        }

        default:
            return fail("Unknown action.");
    }
}

/** Saves the Edit form. */
async function saveChoices(env: PanelEnv, values: Record<string, unknown>): Promise<Toast> {
    const { ctx, collection, entry, lists } = env;
    if (!lists) return fail(env.listError ?? noApiKey(env.settings));
    const segmentId = str(values.segment, 100) || NONE_VALUE;
    const topicId = str(values.topic, 100) || NONE_VALUE;
    if (segmentId === NONE_VALUE) return fail("Choose a segment.");
    if (!lists.segments.some((item) => item.id === segmentId)) return fail("That segment no longer exists.");
    if (topicId !== NONE_VALUE && !lists.topics.some((item) => item.id === topicId)) return fail("That topic no longer exists.");

    const prep = await prepare(ctx, env.settings, collection, entry, lists);
    const subject = str(values.subject, 200);
    if (!subject && !prep.defaultSubject) return fail("Enter a subject.");
    const preheader = str(values.preheader, 200);

    await saveSelection(ctx, env.settings, collection.slug, entry.id, {
        segmentId,
        topicId: topicId === NONE_VALUE ? "" : topicId,
        ...(subject && subject !== prep.defaultSubject ? { subject } : {}),
        ...(preheader && preheader !== prep.defaultPreheader ? { preheader } : {}),
        ...(values.show_subject === true ? { showSubject: true } : {}),
    });
    // Changing the choices invalidates any earlier approval.
    await revokeApproval(ctx, collection.slug, entry.id);
    return ok("Broadcast saved.");
}

/** Forgets what was saved with the Edit form, so the entry follows the defaults again, also when those change. */
async function resetChoices({ ctx, collection, entry }: PanelEnv): Promise<Toast> {
    const record = await getRecord(ctx, collection.slug, entry.id);
    // The button is not there then, but the panel may have been open since before.
    if (record?.status === "approved" || record?.status === "sending" || record?.status === "sent") {
        return fail("This broadcast has been scheduled or sent since, so nothing was reset.");
    }
    // As with other choices, an earlier approval no longer counts.
    if (record && !(await revokeApproval(ctx, collection.slug, entry.id))) {
        return fail("This broadcast changed while it was being reset. Try again.");
    }
    await deleteSelection(ctx, collection.slug, entry.id);
    return ok("This entry uses the defaults again.");
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

const actions = (...elements: Extract<Block, { type: "actions" }>["elements"]): Block => ({ type: "actions", elements });
const links = (items: Link[]): Block[] => (items.length > 0 ? [actions(...items)] : []);
const context = (text: string): Block => ({ type: "context", text });

interface Summary extends Pick<ResolvedAudience, "segmentName" | "topicName"> {
    subject: string;
    preheader: string;
}

/** The email as it looks in an inbox, and who gets it. */
function summary(email: Summary, accessory?: Button): Block[] {
    return [
        { type: "section", text: email.subject || "No subject", ...(accessory ? { accessory } : {}) },
        ...(email.preheader ? [context(email.preheader)] : []),
        context(`To ${audienceLabel(email)}`),
    ];
}

async function renderPanel(env: PanelEnv, editing: boolean): Promise<Block[]> {
    const { ctx, settings, collection, entry, lists } = env;
    if (!env.client) return [banner(noApiKey(settings), "alert"), broadcastsLink(), ...links(env.preview)];

    let record = await getRecord(ctx, collection.slug, entry.id);
    if (record?.status === "sending") record = await reconcileStale(ctx, settings, record);
    if (record?.status === "sent" || record?.status === "sending" || record?.status === "approved") {
        return progressView(record, settings.provider, env.preview);
    }

    if (!lists) {
        return [
            banner(env.listError ?? "Try again in a moment.", "error", "Could not load segments and topics"),
            actions({ type: "button", action_id: "reload", label: "Try again", style: "secondary" }, ...env.preview),
        ];
    }

    const prep = await prepare(ctx, settings, collection, entry, lists);
    const audience = currentAudience(prep, lists);
    if (editing || !audience) return editView(prep, lists, settings.provider.name, audience !== null, env.preview);
    return reviewView(env, prep, audience, record);
}

/** The chosen or default audience, or null when there is none or it has been deleted at the provider. */
function currentAudience({ audience }: Prepared, lists: AudienceLists): ResolvedAudience | null {
    if (!audience || !lists.segments.some((item) => item.id === audience.segmentId)) return null;
    if (audience.topicId && !lists.topics.some((item) => item.id === audience.topicId)) return null;
    return audience;
}

/** A broadcast that is scheduled, on its way or sent. Nothing about it can be edited here. */
function progressView(record: BroadcastRecord, provider: Provider, preview: Link[]): Block[] {
    if (record.status === "sending") {
        return [banner("Reopen this panel in a moment to see the result.", "default", "Sending"), ...summary(record), ...links(preview)];
    }
    if (record.status === "sent") {
        const by = `${record.sendAfter ? "scheduled" : "sent"} by ${record.approvedBy}`;
        return [
            banner(`${fmtTime(record.sentAt)}, ${by}.`, "default", "Sent"),
            ...summary(record),
            ...(record.usesLibrary ? [context(KEEP_PICTURES)] : []),
            // The provider has the email that went out. The plugin does not keep a copy to preview.
            ...(record.broadcastId
                ? [
                      actions({
                          type: "link",
                          label: `View in ${provider.name}`,
                          target: { kind: "external", url: provider.broadcastUrl(record.broadcastId) },
                          appearance: "secondary",
                      }),
                  ]
                : []),
        ];
    }
    return [
        banner(`${sendsWhen(record.sendAfter)} Editing the entry cancels it.`, "default", "Scheduled"),
        ...summary(record),
        actions(...preview, {
            type: "button",
            action_id: "revoke",
            label: "Unschedule",
            style: "secondary",
            confirm: {
                title: "Unschedule this broadcast?",
                text: "The email will not go out when the entry publishes. You can edit the broadcast and schedule it again.",
                confirm: "Unschedule",
                deny: "Keep scheduled",
                style: "danger",
            },
        }),
    ];
}

const sendsWhen = (at: string | null | undefined) => `Sends when this entry publishes${at ? `, on ${fmtTime(at)}` : ""}.`;

const RESET_BUTTON: Button = {
    type: "button",
    action_id: "reset",
    label: "Reset to defaults",
    style: "secondary",
    confirm: {
        title: "Reset this entry's broadcast?",
        text: "The segment and topic go back to your defaults, and the subject and preview text to the ones from the entry. The entry itself does not change, and nothing is sent.",
        confirm: "Reset to defaults",
        deny: "Cancel",
    },
};

/** One form, so nothing is saved until its button is pressed, and nothing can be sent before it is saved. */
function editView(prep: Prepared, lists: AudienceLists, provider: string, canCancel: boolean, preview: Link[]): Block[] {
    const select = (actionId: string, label: string, none: string, items: Array<{ id: string; name: string }>, saved?: string) => ({
        type: "select" as const,
        action_id: actionId,
        label,
        options: [{ label: none, value: NONE_VALUE }, ...items.map((item) => ({ label: item.name, value: item.id }))],
        initial_value: saved && items.some((item) => item.id === saved) ? saved : NONE_VALUE,
    });
    const { audience, selection } = prep;
    const isGone = audience !== null && !canCancel;
    const hasChoices = Object.keys(selection).length > 0;
    return [
        ...(isGone
            ? [banner(`The segment or topic chosen before no longer exists in ${provider}. Choose another.`, "alert")]
            : []),
        {
            type: "form",
            // EmDash keeps showing what was in the form, also after a reset or when an option is gone. A new id redraws it.
            block_id: isGone ? "choices:gone" : hasChoices ? "choices" : "choices:defaults",
            fields: [
                select("segment", "Segment", "Choose a segment", lists.segments, audience?.segmentId),
                select("topic", "Topic (optional)", "No topic", lists.topics, audience?.topicId),
                {
                    type: "text_input",
                    action_id: "subject",
                    label: "Subject",
                    placeholder: prep.defaultSubject,
                    initial_value: selection.subject ?? "",
                },
                {
                    type: "text_input",
                    action_id: "preheader",
                    label: "Preview text",
                    placeholder: prep.defaultPreheader,
                    initial_value: selection.preheader ?? "",
                },
                {
                    type: "toggle",
                    action_id: "show_subject",
                    label: "Also show these in the email",
                    initial_value: selection.showSubject === true,
                },
            ],
            submit: { label: "Save and review", action_id: "save" },
        },
        actions(
            ...(canCancel ? [{ type: "button", action_id: "cancel_edit", label: "Cancel", style: "secondary" } as const] : []),
            { type: "button", action_id: "reload", label: `Reload from ${provider}`, style: "secondary" },
            ...preview,
            ...(hasChoices ? [RESET_BUTTON] : []),
        ),
    ];
}

/** Exactly what will go out, then a test, then the button that sends it. */
function reviewView(env: PanelEnv, prep: Prepared, audience: ResolvedAudience, record: BroadcastRecord | null): Block[] {
    const { status } = env.entry;
    const provider = env.settings.provider.name;
    const { errors, sendErrors, warnings } = prep.render;
    const isLive = status === "published" || status === "scheduled";
    // A retry sends the email as it was approved, so that is what to show.
    const failed = record?.status === "failed" && status === "published" ? record : null;

    const notices: Block[] = [];
    if (record?.status === "failed") {
        notices.push(banner(record.error ?? `${provider} did not accept the broadcast.`, "error", "Not sent"));
    } else if (record?.status === "lapsed") {
        notices.push(banner("The entry changed after this was scheduled. Review it and schedule it again.", "alert", "Unscheduled"));
    }

    const email = summary(failed ?? { ...audience, subject: prep.subject, preheader: prep.preheader }, {
        type: "button",
        action_id: "edit",
        label: "Edit",
        style: "secondary",
    });
    if (prep.selection.showSubject) email.push(context("The subject and preview text also show at the top of the email."));
    // A draft has no public URL yet, so problems that only block sending would be noise.
    const blockers = isLive ? [...errors, ...sendErrors] : errors;
    if (blockers.length > 0) email.push(banner(blockers.join(" "), "alert", "This email cannot be sent yet"));
    if (!effectiveSiteUrl(env.ctx)) {
        email.push(banner("No site URL is set, so links and images will not work. Set one in EmDash's general settings.", "alert"));
    }
    for (const warning of warnings) email.push(banner(warning, "default"));
    if (prep.render.usesLibrary) email.push(context(KEEP_PICTURES));
    email.push(...links(env.preview));

    const test: Block = {
        type: "form",
        block_id: "test",
        fields: [
            {
                type: "text_input",
                action_id: "test_to",
                label: "Send a test to",
                placeholder: env.user?.email ?? "name@example.com",
            },
        ],
        submit: { label: "Send test", action_id: "test_email" },
    };

    const groups: Block[][] = [[...notices, ...email]];
    if (errors.length === 0) groups.push([test]);
    if (!isLive) groups.push([context("Publish or schedule this entry to send the broadcast.")]);
    else if (!env.settings.fromAddress) groups.push([banner(NO_FROM_ADDRESS, "alert")]);
    else if (blockers.length === 0) groups.push(sendBlocks(env.entry, prep.subject, audience, failed, provider));
    return divided(groups);
}

function sendBlocks(
    entry: EntryLike,
    subject: string,
    audience: ResolvedAudience,
    failed: BroadcastRecord | null,
    provider: string,
): Block[] {
    if (failed) {
        return [
            actions({
                type: "button",
                action_id: "retry",
                label: "Retry broadcast",
                style: "primary",
                confirm: {
                    title: "Retry this broadcast?",
                    text: `This sends “${failed.subject}” to ${audienceLabel(failed)}, unless ${provider} already sent it the first time.`,
                    confirm: "Retry broadcast",
                    deny: "Cancel",
                    style: "danger",
                },
            }),
        ];
    }
    if (entry.status === "scheduled") {
        return [
            context(sendsWhen(entry.scheduledAt)),
            actions({
                type: "button",
                action_id: "approve",
                label: "Schedule broadcast",
                style: "primary",
                confirm: {
                    title: "Schedule this broadcast?",
                    text: `“${subject}” goes to ${audienceLabel(audience)}. ${sendsWhen(entry.scheduledAt)} Editing the entry before then cancels it.`,
                    confirm: "Schedule broadcast",
                    deny: "Cancel",
                },
            }),
        ];
    }
    return [
        context("This entry is published, so the broadcast sends straight away."),
        actions({
            type: "button",
            action_id: "send_now",
            label: "Send broadcast now",
            style: "primary",
            confirm: {
                title: "Send this broadcast now?",
                text: `“${subject}” goes to ${audienceLabel(audience)}. This cannot be undone.`,
                confirm: "Send broadcast",
                deny: "Cancel",
                style: "danger",
            },
        }),
    ];
}
