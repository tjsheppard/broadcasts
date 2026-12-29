import type { Block, BlockResponse } from "@emdash-cms/blocks";
import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { frugal } from "./ctx.js";
import { loadEntry, sha256 } from "./fields.js";
import { fail, ok, readInput, sendTestEmail, str, type Toast } from "./forms.js";
import { previewLink, type Link } from "./preview.js";
import { prepare, resolveAudience, type Prepared, type ResolvedAudience } from "./prepare.js";
import { describeError, type ProviderClient } from "./providers/provider.js";
import { loadResults, resultFields } from "./reports.js";
import { clientFor, effectiveSiteUrl, loadAudience, loadSettings, saveSelection } from "./settings.js";
import {
    approveEntry,
    canRetry,
    getCollectionInfo,
    getRecord,
    reconcileStale,
    revokeApproval,
    sendRecord,
} from "./state.js";
import type { Audience, AudienceLists, BroadcastRecord, EntryLike, Selection, Settings } from "./types.js";
import {
    audienceLabel,
    banner,
    broadcastsLink,
    divided,
    fmtTime,
    isAdmin,
    NO_API_KEY,
    NO_FROM_ADDRESS,
    NONE_VALUE,
    KEEP_PICTURES,
} from "./ui.js";

/** How old the segments and topics offered in the Edit view can be. */
const LISTS_FRESH_MS = 60_000;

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
                banner("Broadcasts are not enabled for this collection. An administrator can enable it in the Collections tab of the Broadcasts plugin.", "default"),
                broadcastsLink(),
            ],
        };
    }

    const [collection, entry] = await Promise.all([getCollectionInfo(ctx, ref.collection), loadEntry(ctx, ref.collection, ref.id)]);
    if (!collection || !entry) {
        return { blocks: [banner("This entry could not be loaded.", "error")] };
    }

    const client = clientFor(ctx, settings);
    const input = readInput(routeCtx.input);
    const isAction = input.type === "block_action" || input.type === "form_submit";

    const { lists, error: listError } = await fetchLists(ctx, client, input.action_id === "reload");
    const preview = previewLink(routeCtx, ctx, settings, "Preview and test", ref);
    const env: PanelEnv = { ctx, settings, client, collection, entry, user: routeCtx.user, lists, listError, preview };

    let toast: Toast | undefined;
    if (isAction && input.action_id && !VIEW_ACTIONS.has(input.action_id)) {
        toast = await runAction(env, input.action_id, input.values ?? {}, input.value);
    }

    const editing = isAction && (input.action_id === "edit" || (input.action_id === "save" && toast?.type === "error"));
    const blocks = await renderPanel(env, editing);
    return toast ? { blocks, toast } : { blocks };
}

/** Buttons that only switch between views. */
const VIEW_ACTIONS = new Set(["edit"]);

async function runAction(
    env: PanelEnv,
    action: string,
    values: Record<string, unknown>,
    value: unknown,
): Promise<Toast> {
    const { ctx, settings, collection, entry } = env;
    const status = entry.status;

    switch (action) {
        case "reload":
            return env.listError ? fail(env.listError) : ok("Segments and topics refreshed.");

        case "save":
            return saveChoices(env, values);

        case "revoke":
            return (await cancel(env))
                ? ok("Broadcast unscheduled.")
                : fail("The broadcast was not unscheduled, because it is already going out or has just changed.");

        case "approve":
        case "send_now": {
            if (!env.client) return fail(NO_API_KEY);
            if (env.listError) return fail(env.listError);
            const now = action === "send_now";
            if (now && status !== "published") return fail("The entry is not published.");
            if (!now && status !== "scheduled") return fail("The entry is not scheduled.");

            const prep = await prepare(ctx, settings, collection, entry, env.lists);
            // The button knows which email it was shown with.
            if (value !== (await fingerprint(prep))) {
                return fail("This broadcast changed after you opened it, so nothing was sent. Review it again first.");
            }
            const approved = await approveEntry(ctx, settings, prep, entry, env.user, now ? null : (entry.scheduledAt ?? null));
            if (!approved.ok) return fail(approved.errors.join(" "));
            if (!now) {
                // The entry can publish or be unscheduled while its broadcast is being saved, and then nothing else would act on it.
                env.entry = (await loadEntry(ctx, collection.slug, entry.id)) ?? entry;
                if (env.entry.status === "scheduled") return ok("Broadcast scheduled. It sends when the entry publishes.");
                if (env.entry.status !== "published") {
                    await cancel(env);
                    return fail("The entry is no longer scheduled, so the broadcast is not either.");
                }
            }
            const result = await sendRecord(ctx, settings, collection, env.entry);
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
                // Tests go to the reader's own address, unless the site has no preview page to send them from.
                to: env.preview.length > 0 ? undefined : values.test_to,
                user: env.user,
                collection: collection.slug,
                subject: prep.subject,
                render: prep.render,
            });
        }

        default:
            return fail("Unknown action.");
    }
}

/** Stands for everything a review shows, and for the whole email. */
const fingerprint = ({ audience, sender, subject, preheader, render }: Prepared): Promise<string> =>
    sha256(JSON.stringify([audience?.segmentId, audience?.topicId, sender, subject, preheader, render.html]));

/** Takes back a scheduled broadcast. False when it could not be, as it may then still go out. */
const cancel = async ({ ctx, collection, entry }: PanelEnv): Promise<boolean> =>
    (await revokeApproval(ctx, collection.slug, entry.id)) || (await getRecord(ctx, collection.slug, entry.id)) === null;

/**
 * Saves the Edit form. Only what differs from the defaults is kept, so choosing a default again makes the entry follow it,
 * also when it changes later.
 */
async function saveChoices(env: PanelEnv, values: Record<string, unknown>): Promise<Toast> {
    const { ctx, collection, entry, lists } = env;
    if (!lists) return fail(env.listError ?? NO_API_KEY);
    const defaults = env.settings.audiences[collection.slug] ?? {};
    // The form has no field for what is locked.
    const segmentId = defaults.lockSegment ? (defaults.segmentId ?? "") : str(values.segment, 100).replace(NONE_VALUE, "");
    const topicId = defaults.lockTopic ? (defaults.topicId ?? "") : str(values.topic, 100).replace(NONE_VALUE, "");
    const gone = (what: string, locked?: boolean) =>
        fail(locked ? `The ${what} set for this collection no longer exists. Ask an administrator to choose another.` : `That ${what} no longer exists.`);
    if (!segmentId) return fail("Choose a segment.");
    if (!lists.segments.some((item) => item.id === segmentId)) return gone("segment", defaults.lockSegment);
    if (topicId && !lists.topics.some((item) => item.id === topicId)) return gone("topic", defaults.lockTopic);

    const prep = await prepare(ctx, env.settings, collection, entry, lists);
    const subject = str(values.subject, 200);
    if (!subject && !prep.defaultSubject) return fail("Enter a subject.");
    const preheader = str(values.preheader, 200);

    const choices: Selection = {
        ...(defaults.lockSegment || segmentId === defaults.segmentId ? {} : { segmentId }),
        ...(defaults.lockTopic || topicId === (defaults.topicId ?? "") ? {} : { topicId }),
        ...(subject && subject !== prep.defaultSubject ? { subject } : {}),
        ...(preheader && preheader !== prep.defaultPreheader ? { preheader } : {}),
    };
    await saveSelection(ctx, env.settings, collection.slug, entry.id, choices);

    // Changing what goes out cancels what was scheduled. Saving it as it is does not.
    const before = prep.audience;
    const changed =
        before?.segmentId !== segmentId ||
        (before.topicId ?? "") !== topicId ||
        prep.subject !== (choices.subject ?? prep.defaultSubject) ||
        prep.preheader !== (choices.preheader ?? prep.defaultPreheader);
    if (changed && !(await cancel(env))) {
        return fail("The broadcast went out or changed while you were editing it, so this was not part of it.");
    }
    return ok("Broadcast saved.");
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
    if (!env.client) return [banner(NO_API_KEY, "alert"), broadcastsLink(), ...links(env.preview)];

    let record = await getRecord(ctx, collection.slug, entry.id);
    if (record?.status === "sending") record = await reconcileStale(ctx, settings, record);
    if (record?.status === "sent" || record?.status === "sending" || record?.status === "approved") {
        return record.status === "sent" ? sentView(env, record) : progressView(env, record);
    }

    if (!lists) {
        return [
            banner(env.listError ?? "Try again in a moment.", "error", "Could not load segments and topics"),
            actions({ type: "button", action_id: "reload", label: "Try again", style: "secondary" }, ...env.preview),
        ];
    }

    const prep = await prepare(ctx, settings, collection, entry, lists);
    const defaults = settings.audiences[collection.slug] ?? {};
    let shown = lists;
    let audience = currentAudience(prep.audience, shown);
    // The Edit view offers these lists, so they should not be old. There is no button to fetch them again.
    if ((editing || !audience) && Date.now() - shown.fetchedAt > LISTS_FRESH_MS) {
        shown = (await fetchLists(ctx, env.client, true)).lists ?? shown;
        audience = currentAudience(resolveAudience(defaults, prep.selection, shown), shown);
    }
    if (editing || !audience) return editView(prep, shown, defaults, collection.label, prep.audience !== null && !audience);
    return reviewView(env, prep, audience, record, await fingerprint(prep));
}

/** The chosen or default audience, or null when there is none or it has been deleted at the provider. */
function currentAudience(audience: ResolvedAudience | null, lists: AudienceLists): ResolvedAudience | null {
    if (!audience || !lists.segments.some((item) => item.id === audience.segmentId)) return null;
    if (audience.topicId && !lists.topics.some((item) => item.id === audience.topicId)) return null;
    return audience;
}

/** A broadcast that went out, and what became of it. */
async function sentView({ settings, client, user }: PanelEnv, record: BroadcastRecord): Promise<Block[]> {
    const by = `${record.sendAfter ? "scheduled" : "sent"} by ${record.approvedBy}`;
    const { results, problem } = await loadResults(client, [record]);
    const found = results.get(record.broadcastId ?? "");
    return [
        banner(`${fmtTime(record.sentAt)}, ${by}.`, "default", "Sent"),
        ...summary(record),
        ...(found ? [resultFields(found)] : [context(problem ?? "Results can take 15 minutes to appear.")]),
        ...(record.usesLibrary ? [context(KEEP_PICTURES)] : []),
        broadcastsLink(),
        // The provider has the email that went out. The plugin does not keep a copy to preview, and editors have no account there.
        ...(record.broadcastId && isAdmin(user)
            ? [actions({ type: "link", label: `Open in ${settings.provider.name}`, target: { kind: "external", url: settings.provider.broadcastUrl(record.broadcastId) }, appearance: "secondary" })]
            : []),
    ];
}

/** A broadcast that is scheduled or on its way. Nothing about it can be edited here. */
function progressView({ preview }: PanelEnv, record: BroadcastRecord): Block[] {
    if (record.status === "sending") {
        return [banner("Reopen this panel in a moment to see the result.", "default", "Sending"), ...summary(record), ...links(preview)];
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

/** One form, so nothing is saved until its button is pressed, and nothing can be sent before it is saved. */
function editView(prep: Prepared, lists: AudienceLists, defaults: Audience, collection: string, gone: boolean): Block[] {
    const { audience, selection } = prep;
    const select = (actionId: string, label: string, none: string, items: Array<{ id: string; name: string }>, standard?: string, saved?: string) => ({
        type: "select" as const,
        action_id: actionId,
        label,
        options: [{ label: none, value: NONE_VALUE }, ...items.map((item) => ({ label: item.id === standard ? `${item.name} (default)` : item.name, value: item.id }))],
        initial_value: saved && items.some((item) => item.id === saved) ? saved : NONE_VALUE,
    });
    const name = (items: Array<{ id: string; name: string }>, id?: string) => items.find((item) => item.id === id)?.name;
    const locked = [
        ...(defaults.lockSegment ? [`segment ${name(lists.segments, defaults.segmentId) ?? "(deleted)"}`] : []),
        ...(defaults.lockTopic ? [defaults.topicId ? `topic ${name(lists.topics, defaults.topicId) ?? "(deleted)"}` : "no topic"] : []),
    ];
    const lockedGone =
        (defaults.lockSegment && !name(lists.segments, defaults.segmentId)) ||
        (defaults.lockTopic && defaults.topicId && !name(lists.topics, defaults.topicId));
    return [
        ...(lockedGone
            ? [banner(`The segment or topic set for ${collection} no longer exists. Ask an administrator to choose another.`, "alert")]
            : gone
              ? [banner("The segment or topic chosen before no longer exists. Choose another.", "alert")]
              : []),
        ...(locked.length > 0 ? [context(`Set for every entry in ${collection}: ${locked.join(", ")}.`)] : []),
        {
            type: "form",
            // EmDash keeps showing what was in the form, also when an option is gone. A new id redraws it.
            block_id: gone ? "choices:gone" : "choices",
            fields: [
                ...(defaults.lockSegment ? [] : [select("segment", "Segment", "Choose a segment", lists.segments, defaults.segmentId, audience?.segmentId)]),
                // Without a default topic, none is the default, which only needs saying when there is a default segment.
                ...(defaults.lockTopic
                    ? []
                    : [select("topic", "Topic (optional)", defaults.segmentId && !defaults.topicId ? "No topic (default)" : "No topic", lists.topics, defaults.topicId, audience?.topicId)]),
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
            ],
            submit: { label: "Save and review", action_id: "save" },
        },
    ];
}

/** Exactly what will go out, then a test, then the button that sends it. */
function reviewView(env: PanelEnv, prep: Prepared, audience: ResolvedAudience, record: BroadcastRecord | null, key: string): Block[] {
    const { status } = env.entry;
    const { errors, sendErrors, warnings } = prep.render;
    const isLive = status === "published" || status === "scheduled";
    // A retry sends the email as it was approved, so that is what to show.
    const failed = canRetry(env.settings, record, env.entry) ? record : null;

    const notices: Block[] = [];
    if (record?.status === "failed") {
        notices.push(banner(record.error ?? "The broadcast was not accepted.", "error", "Not sent"));
    } else if (record?.status === "lapsed") {
        notices.push(banner("The entry changed after this was scheduled. Review it, then schedule or send it again.", "alert", "Unscheduled"));
    }

    const email = summary(failed ?? { ...audience, subject: prep.subject, preheader: prep.preheader }, {
        type: "button",
        action_id: "edit",
        label: "Edit",
        style: "secondary",
    });
    // A draft has no public URL yet, so problems that only block sending would be noise.
    const blockers = isLive ? [...errors, ...sendErrors] : errors;
    if (blockers.length > 0) email.push(banner(blockers.join(" "), "alert", "This email cannot be sent yet"));
    if (!effectiveSiteUrl(env.ctx)) {
        email.push(banner("No site URL is set, so links and images will not work. Set one in EmDash's general settings.", "alert"));
    }
    for (const warning of warnings) email.push(banner(warning, "default"));
    if (prep.render.usesLibrary) email.push(context(KEEP_PICTURES));

    // Tests are sent from the preview page. A site that has none keeps a way to send one from here.
    const test: Block[] =
        env.preview.length > 0 || errors.length > 0
            ? []
            : [{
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
              }];

    let send: Block[];
    if (!isLive) send = [context("Publish or schedule this entry to send the broadcast."), ...links(env.preview)];
    else if (!prep.sender.from) send = [banner(NO_FROM_ADDRESS, "alert"), ...links(env.preview)];
    else if (blockers.length > 0) send = links(env.preview);
    else send = sendBlocks(env, prep.subject, audience, failed, key);
    return divided([[...notices, ...email], test, send].filter((group) => group.length > 0));
}

function sendBlocks(
    { entry, preview }: PanelEnv,
    subject: string,
    audience: ResolvedAudience,
    failed: BroadcastRecord | null,
    key: string,
): Block[] {
    if (failed) {
        return [
            actions(...preview, {
                type: "button",
                action_id: "retry",
                label: "Retry broadcast",
                style: "primary",
                confirm: {
                    title: "Retry this broadcast?",
                    text: `This sends “${failed.subject}” to ${audienceLabel(failed)}, unless it already went out the first time.`,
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
            actions(...preview, {
                type: "button",
                action_id: "approve",
                label: "Schedule broadcast",
                style: "primary",
                value: key,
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
        actions(...preview, {
            type: "button",
            action_id: "send_now",
            label: "Send broadcast now",
            style: "primary",
            value: key,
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
