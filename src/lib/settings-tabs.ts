import type { Block } from "@emdash-cms/blocks";
import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { schema } from "./ctx.js";
import { FIELD_ROLES, resolveFieldMap, ROLE_LABELS, typesForRole, OPTIONAL_ROLES } from "./fields.js";
import { ACCENT_OPTIONS, BASE_OPTIONS, FONT_OPTIONS, RADIUS_OPTIONS, resolveTheme } from "./palette.js";
import { copyUrl, notInLibrary, pictureHistory, type PictureHistory } from "./pictures.js";
import { describeCheck, domainChecks, senderDomains, type DomainCheck } from "./bimi.js";
import { PAGE_PATH, pageUpdate, readmeUrl, setupGuideUrl, setupPrompt, signUpGuideUrl } from "./preview-page.js";
import type { Link } from "./preview.js";
import { describeError, type Provider, type ProviderClient } from "./providers/provider.js";
import { FOOTER_ICON_HEIGHT, LOGO_HEIGHT } from "./render.js";
import { hasWebPage, isSitePath, loadAudience, showsTitle } from "./settings.js";
import { canOffer, missingForSignUp } from "./sign-up.js";
import type { AudienceLists, FieldMap, Settings } from "./types.js";
import { actions, banner, button, chooseFrom, context, countValues, divided, external, fmtDate, fmtTime, NONE_VALUE, section, textInput, toggle } from "./ui.js";

export const MAPPING_ACTION = "save_mapping:";
export const DELIVERY_ACTION = "save_delivery:";
export const PICTURE_HOME_ACTION = "save_picture_home";

type TabPanel = Extract<Block, { type: "tab" }>["panels"][number];
type FormBlock = Extract<Block, { type: "form" }>;
type LinkAppearance = "inline" | "secondary";

function form(id: string, actionId: string, label: string, fields: FormBlock["fields"]): Block {
    return { type: "form", block_id: id, fields, submit: { label, action_id: actionId } };
}

/** One setting group: what it is for on the left, its form on the right. */
function row(title: string, help: string, right: Block | Block[], below: Block[] = []): Block {
    return {
        type: "columns",
        columns: [[section(title), context(help), ...below], [right].flat()],
    };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

function accountRow({ name, apiKeysUrl, apiKeyPlaceholder }: Provider, connected: boolean): Block {
    const link = (label: string, appearance: LinkAppearance): Block => (actions(external(label, apiKeysUrl, appearance)));
    return row(
        `${name} account`,
        connected
            ? "The API key this site uses to send. It needs full access. It is encrypted and never shown again."
            : `Create a key with full access in ${name}, then paste it here. It is encrypted and never shown again.`,
        form("account", "save_key", connected ? "Save key" : "Connect", [
            { type: "secret_input", action_id: "api_key", label: "API key", placeholder: apiKeyPlaceholder, has_value: connected },
        ]),
        [connected ? link("Manage API keys", "inline") : link("Create an API key", "secondary")],
    );
}

function senderRow(settings: Settings): Block {
    return row(
        "Sender",
        `Who your emails come from, unless a collection has its own sender. An empty name or tagline is the one in EmDash's general settings. Both are in the footer, and inboxes show the name. The domain of the From email must be verified in ${settings.provider.name}. The footer text is for something like a disclaimer, a charity number, or your registered company name if it is different. Many countries require the postal address in marketing email.`,
        form("sender", "save_sender", "Save sender", [
            textInput("sender_name", "Name (optional)", settings.name, { placeholder: settings.siteName }),
            textInput("tagline", "Tagline (optional)", settings.tagline, { placeholder: settings.siteTagline }),
            textInput("from_address", "From email", settings.fromAddress, { placeholder: "news@example.com" }),
            textInput("reply_to", "Reply-to email (optional)", settings.replyTo, { placeholder: settings.fromAddress }),
            textInput("footer_text", "Footer text (optional)", settings.footerText, { multiline: true }),
            textInput("sender_address", "Postal address", settings.senderAddress, { placeholder: "Street, City, Postcode, Country", multiline: true }),
        ]),
    );
}

/** Whether each domain emails come from is set up to show a logo in inboxes. */
function logoRow(ctx: PluginContext, domains: string[], checks: DomainCheck[]): Block {
    return row(
        "Sender logo (BIMI)",
        "Some inboxes show a sender's logo beside their emails. That is set up on the domain you send from, not in this plugin. Check what your domain has.",
        domains.flatMap((domain): Block[] => {
            const check = checks.find((item) => item.domain === domain);
            return [
                context(check ? `${domain}: ${describeCheck(check)} Checked ${fmtTime(check.at)}.` : `${domain}: not checked yet.`),
                actions(button("check_domain", check ? `Check ${domain} again` : `Check ${domain}`, { value: domain })),
            ];
        }),
        [actions(external("How to set it up", readmeUrl(ctx, "sender-logo-bimi"), "inline"))],
    );
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

/** Who the emails of a collection come from and go to. */
function deliveryRow(collection: CollectionSchemaInfo, settings: Settings, lists: AudienceLists | null): Block {
    const sender = settings.senders[collection.slug];
    const audience = settings.audiences[collection.slug];
    return row(
        "Who it is from and to",
        "Leave a field empty to use what it shows in grey, which comes from the Sending tab. Editors can change the segment and topic for each entry, unless you lock them.",
        form(`delivery:${collection.slug}`, `${DELIVERY_ACTION}${collection.slug}`, `Save ${collection.label} sender and audience`, [
            textInput("collection_name", "Name (optional)", sender?.name ?? "", { placeholder: settings.name || settings.siteName }),
            textInput("collection_tagline", "Tagline (optional)", sender?.tagline ?? "", { placeholder: settings.tagline || settings.siteTagline }),
            textInput("collection_from", "From email (optional)", sender?.fromAddress ?? "", { placeholder: settings.fromAddress }),
            textInput("collection_reply_to", "Reply-to email (optional)", sender?.replyTo ?? "", { placeholder: settings.replyTo || sender?.fromAddress || settings.fromAddress }),
            ...(lists
                ? [
                      chooseFrom("segment", "Default segment (optional)", "Editor chooses each time", lists.segments, audience?.segmentId),
                      toggle("lock_segment", "Lock this segment", audience?.lockSegment === true),
                      // Locked like this, the emails of the collection never have a topic.
                      chooseFrom("topic", "Default topic (optional)", "No topic", lists.topics, audience?.topicId),
                      toggle("lock_topic", "Lock this topic", audience?.lockTopic === true),
                  ]
                : []),
        ]),
        lists ? [] : [context(`The default segment and topic appear here once they load from ${settings.provider.name}.`)],
    );
}

function collectionsRow(collections: CollectionSchemaInfo[], settings: Settings): Block {
    if (collections.length === 0) {
        return context("This site has no collections yet. Create one in EmDash, then come back to enable it.");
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
        // For the segments and topics that each collection below can pick from.
        [actions(button("reload", `Reload from ${settings.provider.name}`))],
    );
}

function contentRow(collection: CollectionSchemaInfo, map: FieldMap, webPage: boolean, title: boolean, footer: string): Block {
    const selects = FIELD_ROLES.map((role) => {
        const allowed = typesForRole(role);
        const options = collection.fields
            .filter((f) => allowed.has(f.type) || f.slug === map[role])
            .map((f) => ({ label: `${f.label} (${f.slug})`, value: f.slug }));
        return {
            type: "select" as const,
            action_id: role,
            label: OPTIONAL_ROLES.has(role) ? `${ROLE_LABELS[role]} (optional)` : ROLE_LABELS[role],
            // A field that has to be set only offers to be empty while it is.
            options: [
                ...(OPTIONAL_ROLES.has(role) ? [{ label: "None", value: NONE_VALUE }] : map[role] ? [] : [{ label: "Choose a field", value: NONE_VALUE }]),
                ...options,
            ],
            initial_value: map[role] ?? NONE_VALUE,
        };
    });
    return row(
        "What goes in it",
        `Which field fills each part of the email. The subtitle is the preview text field. ${
            collection.routable
                ? "With a web page, the email links to the entry on your site, at the top and the end."
                : "It has no link to the entry, because this collection is not routable in EmDash."
        } The footer text is only for these emails, above the text for every email.`,
        form(`mapping:${collection.slug}`, `${MAPPING_ACTION}${collection.slug}`, `Save ${collection.label} content`, [
            ...selects,
            toggle("show_title", "Show title and subtitle at the top", title),
            ...(collection.routable
                ? [toggle("web_page", "Entries have a web page", webPage)]
                : []),
            textInput("collection_footer", `Footer text for ${collection.label} (optional)`, footer, { multiline: true }),
        ]),
    );
}

// ---------------------------------------------------------------------------
// What is left to do in the site itself
// ---------------------------------------------------------------------------

/**
 * Above the tabs, whichever one is open, until the site has the newest copy of everything Broadcasts adds to it. There is one
 * thing to copy, for a new site and for an update. `setup` opens the preview page for the first time, which turns it on.
 */
export function siteStep(ctx: PluginContext, settings: Settings, setup: Link, pageOff: boolean): Block[] {
    const update = pageUpdate(ctx, settings);
    // Someone who does not offer sign-ups may have left the form out.
    const noForm = settings.previewPath && settings.signUpForm === false && settings.signUpCollections.length > 0;
    if (!update && !noForm && (settings.previewPath || pageOff)) return [];
    const { title, text, guide } = update ?? {
        title: noForm ? "One step left: add the sign-up form to your site" : "One step left: finish setting up your site",
        text: `${noForm ? "Your site does not have the form yet, so nobody can sign up." : "This adds a page where you preview emails and choose their design, and a sign-up form for your visitors."} EmDash does not let a plugin add this by itself.`,
        guide: `${setupGuideUrl(ctx)}#set-it-up-yourself`,
    };
    const added = update || noForm;
    return [
        banner(text, "alert", title),
        {
            type: "empty",
            size: "sm",
            title: "Finish it with your AI assistant",
            description: `Copy this into Claude Code, Codex or whichever assistant you use, with your site's project open. It does everything in one go. Deploy your site when it is done, then ${added ? "reload this page and press Check again" : "press Open the page. If you see a sample email, it works, and you can come back here and press Check"}.`,
            command_line: setupPrompt(ctx),
            actions: [
                ...(added ? [button("refresh", "Check again", { style: "primary" })] : [{ ...setup, appearance: "primary" as const }, button("check_page", "Check")]),
                external("Finish it yourself", guide),
            ],
        },
    ];
}

// ---------------------------------------------------------------------------
// Appearance
// ---------------------------------------------------------------------------

const pathForm = (path: string, label: string): Block =>
    form("preview_page", "save_preview_page", label, [
        textInput("preview_path", "Path of the page", path, { placeholder: PAGE_PATH }),
    ]);

/** A picture that the preview page draws, as a plugin cannot. */
function drawn({ previewPath, previewPageVersion }: Settings, alt: string, query: Record<string, string>): Block[] {
    return previewPageVersion ? [{ type: "image", url: `${previewPath}?${new URLSearchParams(query)}`, alt }] : [];
}

/** The logo or icon. EmDash refuses to show a page with a picture of another site, so only one of this site is shown. */
const picture = (settings: Settings, role: "logo" | "icon", url: string, copy: string | null): Block[] => {
    const label = role === "logo" ? "Logo" : "Icon";
    return [
        context(label),
        ...(isSitePath(url)
            ? [{ type: "image" as const, url: copy ?? url, alt: `Your ${role}` }]
            : [...drawn(settings, `No ${role} chosen`, { draw: "empty", role }), context(`No ${role} chosen`)]),
    ];
};

/** What is saved, to look at without opening the page. */
function design(ctx: PluginContext, settings: Settings): Block[] {
    // Each choice by name, with a picture of it.
    const choice = (label: string, options: Array<{ label: string; value: string }>, value: string, query: Record<string, string>): Block[] => {
        const text = `${label}: ${options.find((option) => option.value === value)?.label ?? value}`;
        return [context(text), ...drawn(settings, text, query)];
    };
    const { baseColor, accentColor, font, radius } = settings;
    const { muted, accent, dark, radius: corners } = resolveTheme(baseColor, accentColor, font, radius);
    return [
        // EmDash shows a picture as large as its file, so these are copies of the size they have in the email. Two columns, as
        // below, so that the icon lines up with what is under it. It has half of one, which keeps an original small until the
        // preview page has made its copy.
        {
            type: "columns",
            columns: [
                picture(settings, "logo", settings.logoUrl, copyUrl(ctx, settings, settings.logoUrl, LOGO_HEIGHT)),
                [{ type: "columns", columns: [picture(settings, "icon", settings.iconUrl, copyUrl(ctx, settings, settings.iconUrl, settings.logoUrl ? FOOTER_ICON_HEIGHT : LOGO_HEIGHT)), []] }],
            ],
        },
        { type: "columns", columns: [choice("Base colour", BASE_OPTIONS, baseColor, { draw: "color", light: muted, dark: dark.muted }), choice("Accent colour", ACCENT_OPTIONS, accentColor, { draw: "color", light: accent, dark: dark.accent })] },
        { type: "columns", columns: [choice("Font", FONT_OPTIONS, font, { draw: "font", font }), choice("Corner radius", RADIUS_OPTIONS, radius, { draw: "corner", radius: String(parseInt(corners.button, 10)) })] },
    ];
}

type Earlier = PictureHistory["earlier"];
const MOST_EARLIER = 10;

/** What emails still load, so that nobody has to wonder where an old logo went. */
function earlierRow(pictures: Earlier): Block {
    const use = ({ sent, at, homes }: Earlier[number]) => {
        if (sent === 0) return "Not sent in a broadcast.";
        const from = homes.length > 1 ? "your media library and this plugin" : homes[0] === "library" ? "your media library" : "this plugin";
        return `${sent === 1 ? `Sent in 1 broadcast, on ${fmtDate(at)}.` : `Sent in ${sent} broadcasts, last on ${fmtDate(at)}.`} Loads from ${from}.`;
    };
    return row(
        "Earlier logos and icons",
        "You no longer use these, but emails you sent with them load a small copy each time they are opened. Copies in your media library are in the Broadcasts folder. Keep those. You can delete the original.",
        [
            ...pictures.slice(0, MOST_EARLIER).map((item): Block => {
                const label = item.role === "logo" ? "Logo" : "Icon";
                return {
                    type: "columns",
                    columns: [[{ type: "image", url: item.url, alt: `Earlier ${item.role}` }], [section(label), context(use(item))]],
                };
            }),
            ...(pictures.length > MOST_EARLIER ? [context(`These are the latest ${MOST_EARLIER} of ${pictures.length}.`)] : []),
        ],
    );
}

/**
 * How emails look is set on a page of the site itself, as EmDash has no block that can show one. `siteStep` adds that page.
 * Afterwards this tab shows what is saved, and opens the page.
 */
function appearanceRows(ctx: PluginContext, settings: Settings, links: Link[], pageOff: boolean, { earlier }: PictureHistory): Block[] {
    if (!settings.previewPath) {
        const about = "You choose your logo, icon, colours, font and corners on a page of your own site, next to a live preview. Editors also use it to see an entry as an email.";
        return [
            pageOff
                ? row("Your email design", `${about} You turned that page off. Your emails keep the look you saved.`, pathForm(PAGE_PATH, "Turn it on"), [actions(external("Set-up guide", setupGuideUrl(ctx)))])
                : row("Your email design", `${about} The step at the top of this page adds it. Until then, your emails keep the look they have.`, {
                      type: "accordion",
                      label: "My page has another address",
                      blocks: [pathForm(PAGE_PATH, "Save address")],
                  }),
        ];
    }
    return [
        row(
            "Your email design",
            "This is what your emails use now. You change it next to a live preview, which opens in a new tab. Refresh this once you have saved there.",
            design(ctx, settings),
            [
                actions(
                        ...links.map((link) => ({ ...link, appearance: "primary" as const })),
                        // Any action draws the page again.
                        button("refresh", "Refresh"),
),
            ],
        ),
        ...(earlier.length > 0 ? [earlierRow(earlier)] : []),
        row(
            "Page address",
            "Where the page is on this site. Clear it to turn the page and the previews of entries off. Your emails keep the look you saved.",
            pathForm(settings.previewPath, "Save address"),
        ),
    ];
}

// ---------------------------------------------------------------------------
// Sign-up
// ---------------------------------------------------------------------------

function signUpRows(ctx: PluginContext, settings: Settings, collections: CollectionSchemaInfo[], secret: boolean, lists: AudienceLists | null): Block[] {
    const enabled = collections.filter(({ slug }) => settings.enabledCollections.includes(slug));
    const ready = enabled.filter(({ slug }) => canOffer(settings, slug));
    const missing = missingForSignUp(ctx, settings, secret);
    /** The collection, and what visitors see instead. */
    const named = ({ slug, label }: CollectionSchemaInfo) => {
        const topic = lists?.topics.find(({ id }) => id === settings.audiences[slug].topicId)?.name;
        return topic && topic !== label ? `${label}, shown as "${topic}"` : label;
    };
    return [
        missing.length > 0
            ? banner(`Visitors do not see the form until you have added ${new Intl.ListFormat("en-GB").format(missing)}.`, "alert")
            : context("Visitors can sign up wherever the form is on your site. They get an email first, and only join when they confirm."),
        row(
            "What people can sign up for",
            `Someone who signs up for a collection joins its default segment and topic. Set both under Collections to see it here. Visitors see the name of the topic, which you can change in ${settings.provider.name}. With more than one topic, they choose.`,
            form(`sign_up:${Date.now()}`, "save_sign_up", "Save sign-up", [
                ...(ready.length > 0
                    ? [
                          {
                              type: "checkbox" as const,
                              action_id: "sign_up_collections",
                              label: "Collections",
                              options: ready.map((item) => ({ label: named(item), value: item.slug })),
                              initial_value: settings.signUpCollections.filter((slug) => ready.some((item) => item.slug === slug)),
                          },
                      ]
                    : []),
                textInput("privacy_url", "Privacy notice (optional)", settings.privacyUrl, { placeholder: "/privacy" }),
            ]),
            ready.length < enabled.length || ready.length === 0 ? [context(ready.length === 0 ? "No collection has a default segment and topic yet." : `Not ready: ${enabled.filter((item) => !ready.includes(item)).map(({ label }) => label).join(", ")}.`)] : [],
        ),
        row(
            "Protection from bots",
            "Cloudflare Turnstile checks that a visitor is a person, usually without asking them anything. It is free, also when your site is not on Cloudflare. Create a widget for your domain and copy its two keys. The secret one is encrypted and never shown again.",
            form("turnstile", "save_turnstile", "Save keys", [
                textInput("site_key", "Site key", settings.turnstileSiteKey, { placeholder: "0x4..." }),
                { type: "secret_input", action_id: "turnstile_secret", label: "Secret key", has_value: secret },
            ]),
            [actions(external("Create a widget", "https://dash.cloudflare.com/?to=/:account/turnstile"))],
        ),
        row(
            "Where the form goes",
            "In an entry, type / and choose Email sign-up. It takes the font and colours of the page it is on. The button has the accent colour and corners from Appearance. It is left out of emails.",
            context(
                settings.signUpForm
                    ? "Your site has the form. The guide shows how to put it in a page of your own, such as the home page."
                    : settings.signUpForm === false
                      ? "Your site does not have the form yet. Once you have saved what people can sign up for, the step at the top of this page adds it."
                      : "If you do not see it in the / menu, your site does not have the form yet. The guide has what to do.",
            ),
            [actions(external("Open the guide", signUpGuideUrl(ctx)))],
        ),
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
    context(help),
];

/** Where the copies of the logo and icon are loaded from, which decides what can break emails that were sent. */
function pictureHomeRow(settings: Settings, links: Link[], { needsPlugin }: PictureHistory): Block {
    const missing = notInLibrary(settings);
    const notes: Block[] = [
        ...(missing.length > 0
            ? [
                context(`Your ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not in your media library yet, so emails load ${missing.length > 1 ? "them" : "it"} from this plugin.`),
                // Opening the preview page is what adds them.
                ...(links.length > 0
                    ? [actions(...links.map((link) => ({ ...link, label: `Add ${missing.length > 1 ? "them" : "it"} now` })))]
                    : []),
            ]
            : []),
        ...(needsPlugin
            ? [context("Before you remove this plugin: some emails you have already sent load their logo or icon from it, and would lose it. The same goes for switching it off.")]
            : []),
    ];
    return row(
        "Logo and icon in emails",
        "Emails load small copies each time they are opened. In your media library, they are in the Broadcasts folder and do not need this plugin, but deleting them breaks emails you have sent. In this plugin, nobody can delete them by mistake, but emails lose them if you remove it or switch it off.",
        [
            form("picture_home", PICTURE_HOME_ACTION, "Save", [
                {
                    type: "select",
                    action_id: "picture_home",
                    label: "Load them from",
                    options: [
                        { label: "Your media library", value: "library" },
                        { label: "This plugin", value: "plugin" },
                    ],
                    initial_value: settings.pictureHome,
                },
            ]),
            ...notes,
        ],
    );
}

const resets = (provider: string): Block[] => divided([
    danger(
        "clear_broadcasts",
        "Clear broadcasts",
        "Deletes every sent, scheduled and failed broadcast from this plugin, and the segment, topic, subject and preview text saved on each entry. Entries that are still scheduled then show under Needs attention. Your settings stay.",
        "Clear all broadcasts?",
        `Scheduled broadcasts are cancelled. The plugin forgets which entries were already emailed, so they could be sent again. Nothing changes in ${provider}.`,
    ),
    danger(
        "reset_settings",
        "Reset settings",
        "Removes the API key and puts every setting, in all the tabs, back to how it was when you installed the plugin. Your broadcasts stay. To remove those as well, clear them first.",
        "Reset all settings?",
        `This removes your API key, sender, footer texts, collection settings, appearance, sign-up settings and Turnstile keys, the address of the preview page and where emails load your logo from. Nothing can be sent, and entries cannot be previewed, until you set the plugin up again. That includes scheduled broadcasts. The list of broadcasts and the choices saved on entries stay, and nothing changes in ${provider}.`,
    ),
]);

// ---------------------------------------------------------------------------

/** Shown on its own until the provider accepts an API key. */
export const connectBlocks = (provider: Provider): Block[] => [
    context(`Connect your ${provider.name} account to get started. Everything else appears once the key works.`),
    { type: "divider" },
    accountRow(provider, false),
];

interface TabOptions {
    forceReload: boolean;
    /** Link to the page of the site where the look is set, if it has one. */
    appearance: Link[];
    /** Whether an administrator does not want that page. */
    pageOff: boolean;
    /** The most values the tabs may use between them, as EmDash refuses to show a page with too many. */
    maxValues: number;
}

export async function settingsTabs(
    ctx: PluginContext,
    settings: Settings,
    client: ProviderClient,
    { forceReload, appearance: links, pageOff, maxValues }: TabOptions,
): Promise<{ panels: TabPanel[]; problem: Block | null }> {
    const collections = (await schema(ctx).listCollections()).filter((c) => !c.hidden);
    let lists: AudienceLists | null = null;
    let problem: Block | null = null;
    try {
        lists = await loadAudience(ctx, client, forceReload);
    } catch (error) {
        problem = banner(describeError(error), "error", "Could not load segments and topics");
    }

    const panel = (label: string, rows: Block[]): TabPanel => ({ label, blocks: divided(rows.map((item) => [item])) });
    const domains = senderDomains(settings);
    const logo = domains.length > 0 ? [logoRow(ctx, domains, await domainChecks(ctx))] : [];
    const sending = panel("Sending", [accountRow(settings.provider, true), senderRow(settings), ...logo]);
    const history = await pictureHistory(ctx, settings);
    const appearance = panel("Appearance", appearanceRows(ctx, settings, links, pageOff, history));
    const signUp = panel("Sign-up", signUpRows(ctx, settings, collections, Boolean(await ctx.settings.get("turnstileSecret")), lists));
    const advanced: TabPanel = { label: "Advanced", blocks: [pictureHomeRow(settings, links, history), { type: "divider" }, ...resets(settings.provider.name)] };

    const enabledRow = collectionsRow(collections, settings);
    const groups: Block[][] = [[enabledRow]];
    const noRoom: string[] = [];
    let room = maxValues - countValues([sending, appearance, signUp, advanced, enabledRow]);
    for (const slug of settings.enabledCollections) {
        const collection = collections.find((c) => c.slug === slug);
        if (!collection) continue;
        const group: Block[] = [
            { type: "header", text: collection.label },
            deliveryRow(collection, settings, lists),
            contentRow(collection, resolveFieldMap(collection, settings.fieldMaps[slug]), hasWebPage(settings, collection), showsTitle(settings, collection), settings.footerTexts[slug] ?? ""),
        ];
        const size = countValues([group, { type: "divider" }]);
        if (size > room) {
            noRoom.push(collection.label);
            continue;
        }
        room -= size;
        groups.push(group);
    }
    if (noRoom.length > 0) {
        groups.push([context(`There is no room to show the settings of: ${noRoom.join(", ")}. They still work with the settings they have. To change those, turn off some other collections first.`)]);
    }

    return { problem, panels: [sending, { label: "Collections", blocks: divided(groups) }, appearance, signUp, advanced] };
}
