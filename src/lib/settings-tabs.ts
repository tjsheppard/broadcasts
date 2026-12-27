import type { Block } from "@emdash-cms/blocks";
import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { colourGuide } from "./colour-guide.js";
import { schema } from "./ctx.js";
import { FIELD_ROLES, resolveFieldMap, ROLE_LABELS, typesForRole } from "./fields.js";
import { ACCENT_OPTIONS, BASE_OPTIONS, FONT_OPTIONS, RADIUS_OPTIONS } from "./palette.js";
import { pageUpdate, previewGuideUrl } from "./preview-page.js";
import type { Link } from "./preview.js";
import { describeResendError, type ResendClient } from "./resend.js";
import { hasWebPage, loadAudience } from "./settings.js";
import type { AudienceLists, FieldMap, Settings } from "./types.js";
import { banner, countValues, divided, NONE_VALUE } from "./ui.js";

export const MAPPING_ACTION = "save_mapping:";

export type TabPanel = Extract<Block, { type: "tab" }>["panels"][number];
type FormBlock = Extract<Block, { type: "form" }>;
type LinkAppearance = "inline" | "secondary";

function form(id: string, actionId: string, label: string, fields: FormBlock["fields"]): Block {
    return { type: "form", block_id: id, fields, submit: { label, action_id: actionId } };
}

/** One setting group: what it is for on the left, its form on the right. */
function row(title: string, help: string, right: Block, below: Block[] = []): Block {
    return {
        type: "columns",
        columns: [[{ type: "section", text: title }, { type: "context", text: help }, ...below], [right]],
    };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

function accountRow(connected: boolean): Block {
    const link = (label: string, appearance: LinkAppearance): Block => ({
        type: "actions",
        elements: [{ type: "link", label, target: { kind: "external", url: "https://resend.com/api-keys" }, appearance }],
    });
    return row(
        "Resend account",
        connected
            ? "The API key this site uses to send. It needs full access. It is encrypted and never shown again."
            : "Create a key with full access in Resend, then paste it here. It is encrypted and never shown again.",
        form("account", "save_key", connected ? "Save key" : "Connect", [
            { type: "secret_input", action_id: "api_key", label: "API key", placeholder: "re_...", has_value: connected },
        ]),
        [connected ? link("Manage API keys", "inline") : link("Create an API key", "secondary")],
    );
}

function senderRow(settings: Settings): Block {
    return row(
        "Sender",
        "Who your emails come from. The domain must be verified in Resend.",
        form("sender", "save_sender", "Save sender", [
            {
                type: "text_input",
                action_id: "from_address",
                label: "From",
                placeholder: "Site Name <news@example.com>",
                initial_value: settings.fromAddress,
            },
            { type: "text_input", action_id: "reply_to", label: "Reply-to (optional)", initial_value: settings.replyTo },
        ]),
    );
}

function audienceRow(settings: Settings, lists: AudienceLists | null): Block {
    const select = (actionId: string, label: string, items: Array<{ id: string; name: string }>, saved: string | null) => ({
        type: "select" as const,
        action_id: actionId,
        label,
        options: [{ label: "No default", value: NONE_VALUE }, ...items.map((item) => ({ label: item.name, value: item.id }))],
        initial_value: saved && items.some((item) => item.id === saved) ? saved : NONE_VALUE,
    });
    return row(
        "Default audience",
        "Chosen for you on each new broadcast. Editors can change it before sending.",
        lists
            ? form("audience", "save_audience", "Save audience", [
                  select("segment", "Segment", lists.segments, settings.defaultSegmentId),
                  select("topic", "Topic", lists.topics, settings.defaultTopicId),
              ])
            : { type: "context", text: "Your segments and topics appear here once they load from Resend." },
        [
            {
                type: "actions",
                elements: [{ type: "button", action_id: "reload", label: "Reload from Resend", style: "secondary" }],
            },
        ],
    );
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

function collectionsRow(collections: CollectionSchemaInfo[], settings: Settings): Block {
    if (collections.length === 0) {
        return { type: "context", text: "This site has no collections yet. Create one in EmDash, then come back to enable it." };
    }
    return row(
        "Enabled collections",
        "Entries in these collections can be emailed when they publish. Once one is enabled, you can choose which of its fields to use.",
        // EmDash redraws saved ticks after every save but still submits unsaved ones. A new id each time
        // resets the form, so what it submits always matches what it shows.
        form(`collections:${Date.now()}`, "save_collections", "Save collections", [
            {
                type: "checkbox",
                action_id: "collections",
                label: "Collections",
                options: collections.map((c) => ({ label: c.label, value: c.slug })),
                initial_value: settings.enabledCollections.filter((slug) => collections.some((c) => c.slug === slug)),
            },
        ]),
    );
}

function mappingRow(collection: CollectionSchemaInfo, map: FieldMap, webPage: boolean): Block {
    const selects = FIELD_ROLES.map((role) => {
        const allowed = typesForRole(role);
        const options = collection.fields
            .filter((f) => allowed.has(f.type) || f.slug === map[role])
            .map((f) => ({ label: `${f.label} (${f.slug})`, value: f.slug }));
        return {
            type: "select" as const,
            action_id: role,
            label: ROLE_LABELS[role],
            options: [{ label: "None", value: NONE_VALUE }, ...options],
            initial_value: map[role] ?? NONE_VALUE,
        };
    });
    return row(
        collection.label,
        collection.routable
            ? "Which field fills each part of the email, and whether it links to the entry on your site, at the top and the end."
            : "Which field fills each part of the email. It has no link to the entry, because this collection is not routable in EmDash.",
        form(`mapping:${collection.slug}`, `${MAPPING_ACTION}${collection.slug}`, `Save ${collection.label} settings`, [
            ...selects,
            ...(collection.routable
                ? [{ type: "toggle" as const, action_id: "web_page", label: "Entries have a web page", initial_value: webPage }]
                : []),
        ]),
    );
}

// ---------------------------------------------------------------------------
// Appearance
// ---------------------------------------------------------------------------

const BRANDING_KEYS = ["logoUrl", "iconUrl", "baseColor", "accentColor", "font", "radius"] as const;
export type BrandingKey = (typeof BRANDING_KEYS)[number];

/**
 * Says which choices the branding form was drawn with. They can be changed on the preview page while this form stays open,
 * and saving the form, for example for another font, must not put the old ones back.
 */
const brandingFormId = (settings: Settings) => `branding:${JSON.stringify(BRANDING_KEYS.map((key) => settings[key]))}`;

/** The choices that `brandingFormId` put in the id of a form, if it is one. */
export function drawnBranding(formId: string): Partial<Record<BrandingKey, string>> {
    try {
        const values = JSON.parse(formId.slice("branding:".length)) as string[];
        return Object.fromEntries(BRANDING_KEYS.map((key, index) => [key, values[index]]));
    } catch {
        return {};
    }
}

/** Something to do in the site's project: a prompt to copy for an AI assistant, or a guide to follow instead. */
const siteTask = (title: string, description: string, prompt: string, link: string, guide: string): Block => ({
    type: "empty",
    size: "sm",
    title,
    description,
    command_line: prompt,
    actions: [{ type: "link", label: link, target: { kind: "external", url: guide }, appearance: "secondary" }],
});

/** Explains how to turn previews on until the site has a preview page. Afterwards it says when that page is out of date. */
function previewPageRow(ctx: PluginContext, settings: Settings): Block {
    const guide = previewGuideUrl(ctx);
    const update = pageUpdate(ctx, settings);
    let task: Block | null = null;
    if (!settings.previewPath) {
        task = siteTask(
            "Set it up with an AI assistant",
            "Copy this into Claude Code, Codex or another assistant that can open your site's project.",
            `Set up the email preview page for the Resend Broadcasts plugin in this EmDash site, following ${guide}`,
            "Set it up yourself",
            guide,
        );
    } else if (update) {
        task = siteTask(
            update.title,
            `${update.text} Copy this into an AI assistant that can open your site's project. This message goes away once you open the updated page.`,
            update.prompt,
            "Update it yourself",
            update.guide,
        );
    }
    return row(
        "Email preview page",
        settings.previewPath
            ? "The page on this site that shows emails before they are sent. Clear it to turn previews off."
            : "Lets editors see an entry as an email in one click, on desktop and mobile, in light and dark mode. Your site needs one extra page first, which you can add yourself or with an AI assistant.",
        form("preview_page", "save_preview_page", "Save preview page", [
            {
                type: "text_input",
                action_id: "preview_path",
                label: "Path of the page",
                placeholder: "/email-preview",
                initial_value: settings.previewPath,
            },
        ]),
        task ? [task] : [],
    );
}

function appearanceRows(ctx: PluginContext, settings: Settings, userEmail: string | undefined, brandPreview: Link[]): Block[] {
    const siteName = ctx.site.name || "this site";
    return [
        row(
            "Branding",
            `Your logo sits at the top of every email, on the left. Without one, your site name is shown. On phones, your icon takes its place in the centre. ${brandPreview.length > 0 ? "To choose both from your media library, open Preview your brand." : "Once the email preview page below is set up, you can choose both from your media library there."} The base colour is for backgrounds, text and borders. The accent colour is for buttons and the lines under links. The corner radius goes from square to very round, with pill-shaped buttons. Every choice stays readable in light and dark mode.`,
            form(brandingFormId(settings), "save_branding", "Save branding", [
                {
                    type: "text_input",
                    action_id: "logo_url",
                    label: "Logo address (optional, PNG or JPG)",
                    placeholder: "https://example.com/logo.png or /_emdash/api/media/file/…",
                    initial_value: settings.logoUrl,
                },
                {
                    type: "text_input",
                    action_id: "icon_url",
                    label: "Icon address (optional, square PNG or JPG)",
                    placeholder: "https://example.com/icon.png or /_emdash/api/media/file/…",
                    initial_value: settings.iconUrl,
                },
                { type: "select", action_id: "base_color", label: "Base colour", options: BASE_OPTIONS, initial_value: settings.baseColor },
                { type: "select", action_id: "accent_color", label: "Accent colour", options: ACCENT_OPTIONS, initial_value: settings.accentColor },
                { type: "select", action_id: "font", label: "Font", options: FONT_OPTIONS, initial_value: settings.font },
                { type: "select", action_id: "radius", label: "Corner radius", options: RADIUS_OPTIONS, initial_value: settings.radius },
            ]),
            [...(brandPreview.length > 0 ? [{ type: "actions" as const, elements: brandPreview }] : []), colourGuide()],
        ),
        row(
            "Footer",
            "Many countries require a postal address in every marketing email. Your message replaces the line saying why someone received it.",
            form("footer", "save_footer", "Save footer", [
                {
                    type: "text_input",
                    action_id: "sender_address",
                    label: "Postal address",
                    placeholder: "Company name\nStreet, City, Postcode, Country",
                    multiline: true,
                    initial_value: settings.senderAddress,
                },
                {
                    type: "text_input",
                    action_id: "footer_text",
                    label: "Message (optional)",
                    placeholder: `You are receiving this email because you subscribed to ${siteName}.`,
                    multiline: true,
                    initial_value: settings.footerText,
                },
            ]),
        ),
        row(
            "Preview",
            "Sends a sample post using the branding and footer you have saved.",
            form("preview", "send_preview", "Send preview email", [
                { type: "text_input", action_id: "preview_to", label: "Send to", placeholder: userEmail ?? "name@example.com" },
            ]),
        ),
        previewPageRow(ctx, settings),
    ];
}

// ---------------------------------------------------------------------------
// Advanced
// ---------------------------------------------------------------------------

/** Something that cannot be undone. The help says what goes and what stays, and the button asks first. */
const danger = (actionId: string, label: string, help: string, question: string, warning: string): Block[] => [
    {
        type: "section",
        text: label,
        accessory: {
            type: "button",
            action_id: actionId,
            label,
            style: "danger",
            confirm: { title: question, text: warning, confirm: label, deny: "Cancel", style: "danger" },
        },
    },
    { type: "context", text: help },
];

const RESETS: Block[] = divided([
    danger(
        "clear_broadcasts",
        "Clear broadcasts",
        "Unlinks every entry from its broadcast and empties the Overview tab. The choices saved on each entry go too. Your settings stay: the API key, sender, audience, collections and appearance.",
        "Clear all broadcasts?",
        "Scheduled broadcasts are cancelled. The plugin forgets which entries were already emailed, so they could be sent again. Your settings stay, and nothing changes in Resend.",
    ),
    danger(
        "reset_settings",
        "Reset settings",
        "Removes the API key and puts everything in Sending, Collections and Appearance back to how it was when you installed the plugin. Your broadcasts stay. To remove those as well, clear them first.",
        "Reset all settings?",
        "This removes your API key, sender, audience, collections and appearance. Nothing can be sent until you set the plugin up again, and that includes scheduled broadcasts. The list of broadcasts stays, and nothing changes in Resend.",
    ),
]);

// ---------------------------------------------------------------------------

/** Shown on its own until Resend accepts an API key. */
export const connectBlocks = (): Block[] => [
    { type: "context", text: "Connect your Resend account to get started. Everything else appears once the key works." },
    { type: "divider" },
    accountRow(false),
];

interface TabOptions {
    forceReload: boolean;
    userEmail: string | undefined;
    /** Link to the sample email on the site's preview page, if it has one. */
    brandPreview: Link[];
    /** The most values the tabs may use between them, as EmDash refuses to show a page with too many. */
    maxValues: number;
}

export async function settingsTabs(
    ctx: PluginContext,
    settings: Settings,
    client: ResendClient,
    { forceReload, userEmail, brandPreview, maxValues }: TabOptions,
): Promise<{ panels: TabPanel[]; problem: Block | null }> {
    const collections = (await schema(ctx).listCollections()).filter((c) => !c.hidden);
    let lists: AudienceLists | null = null;
    let problem: Block | null = null;
    try {
        lists = await loadAudience(ctx, client, forceReload);
    } catch (error) {
        problem = banner(describeResendError(error), "error", "Could not load segments and topics");
    }

    const panel = (label: string, rows: Block[]): TabPanel => ({ label, blocks: divided(rows.map((item) => [item])) });
    const sending = panel("Sending", [accountRow(true), senderRow(settings), audienceRow(settings, lists)]);
    const appearance = panel("Appearance", appearanceRows(ctx, settings, userEmail, brandPreview));
    const advanced: TabPanel = { label: "Advanced", blocks: RESETS };

    const collectionRows = [collectionsRow(collections, settings)];
    const noRoom: string[] = [];
    let room = maxValues - countValues([sending, appearance, advanced, collectionRows]);
    for (const slug of settings.enabledCollections) {
        const collection = collections.find((c) => c.slug === slug);
        if (!collection) continue;
        const mapping = mappingRow(collection, resolveFieldMap(collection, settings.fieldMaps[slug]), hasWebPage(settings, collection));
        const size = countValues([mapping, { type: "divider" }]);
        if (size > room) {
            noRoom.push(collection.label);
            continue;
        }
        room -= size;
        collectionRows.push(mapping);
    }
    if (noRoom.length > 0) {
        collectionRows.push({
            type: "context",
            text: `There is no room to show the settings of: ${noRoom.join(", ")}. They still work with the settings they have. To change those, turn off some other collections first.`,
        });
    }

    return { problem, panels: [sending, panel("Collections", collectionRows), appearance, advanced] };
}
