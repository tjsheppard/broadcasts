import { pluginResponse, type PluginResponse } from "emdash/plugin";
import type { Block } from "@emdash-cms/blocks";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { domainChecks, domainOf } from "./bimi.js";
import { content, frugal } from "./ctx.js";
import { toEntry } from "./fields.js";
import { sendTestEmail, str } from "./forms.js";
import { ACCENT_OPTIONS, BASE_OPTIONS, FONT_OPTIONS, fontStack, isAccentColor, isBaseColor, isFont, isRadius, RADIUS_OPTIONS, resolveTheme } from "./palette.js";
import { copyUrl, keepEarlier } from "./pictures.js";
import { prepare } from "./prepare.js";
import { answersChecks, about, type About, FIRST_PAGE, isOlder, PAGE_VERSION, pageUpdate, pageVersion, type PageUpdate } from "./preview-page.js";
import { renderSample } from "./sample.js";
import { lastTestAt, testEmailWait } from "./send-limit.js";
import type { RenderResult } from "./render.js";
import { isSitePath, loadSettings, senderFor } from "./settings.js";
import { getCollectionInfo, getRecord } from "./state.js";
import type { BroadcastRecord, EntryLike, Settings } from "./types.js";
import { isAdmin } from "./ui.js";

export type Link = Extract<Extract<Block, { type: "actions" }>["elements"][number], { type: "link" }>;

interface Choice {
    name: string;
    label: string;
    value: string;
    /** What the emails use now. The page offers to save when `value` is something else. */
    saved: string;
    options: Array<{
        label: string;
        value: string;
        /** What the page shows next to the name: a colour in light and in dark mode, the font, or a corner. */
        colors?: [string, string];
        font?: string;
        radius?: string;
    }>;
}

/** A picture the page can choose from the media library, using the reader's own login. */
interface Picture {
    name: string;
    label: string;
    help: string;
    value: string;
    saved: string;
    /** The address of the plugin's small copy, or null when the page still has to make one. */
    copy?: string | null;
    /** The address of that copy in the media library, or null when it is not there. */
    file?: string | null;
}

/** Words the page has a field for. `placeholder` is what the emails say when it is empty. */
interface TextField {
    name: string;
    label: string;
    help: string;
    placeholder: string;
    maxLength: number;
    value: string;
    saved: string;
}

/**
 * What examples/email-preview.astro shows. Site owners keep their own copy of that page, and an old copy has to keep
 * working, so only ever add to this. `problem` is shown in place of the email. The page asks again with the picked value
 * of each of the `choices`, `images` and `texts` in its query string. An `update` is shown above the email, and
 * `about` names the plugin for the browser tab, also when there is a problem.
 */
interface Email {
    title: string;
    description: string;
    note: string;
    from?: string;
    /** The logo inboxes can put beside an email from this sender, when the domain is set up for it. */
    senderLogo?: string;
    html: { light: string; dark: string };
    choices?: Choice[];
    images?: Picture[];
    /** Whether the page has to add the copies to the media library. Only administrators get it. */
    library?: boolean;
    texts?: TextField[];
    /** The site's icon. Pages from before 0.18.1 have it at the top. */
    icon?: string;
    /** The reader's own address, which is the only one the page can send this email to. */
    sendTo?: string;
    /** The reader's last test email, and the seconds until they can send the next. */
    test?: { sentAt: string | null; wait: number };
    /** Whether the site is known to resize pictures, for the page to check. Editors cannot change it, so they do not get this. */
    resizer?: boolean | null;
    update?: PageUpdate;
    about?: About;
}
type Problem = { problem: string; about?: About };
type Preview = Problem | Email;

/** What the page shows, and the same email as it can be sent. */
interface Shown {
    /** The collection of the entry shown; none for the sample email. */
    collection?: string;
    preview: Email;
    subject: string;
    render: Pick<RenderResult, "html" | "text" | "errors">;
}

/** The path of the preview page as it is saved, or null when it is not a path on this site. */
export function previewPath(value: string): string | null {
    const path = value === "" || value.startsWith("/") ? value : `/${value}`;
    return /^(\/(?!\/|_emdash(\/|$))[^\s?#\\:]*)?$/.test(path) ? path : null;
}

/** The secret that lets the answer of the page in, as the route that takes it needs no login. */
const CHECK_KEY = "state:page-check";

/** One transparent pixel. */
const PIXEL = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

/**
 * A plugin cannot see the pages of its site, so while the page is out of date the settings show it as a picture. A page
 * from 0.24.0 on sends the browser on to `handlePageCheck` with its version, and nobody has to open it for that. An older
 * page would show as a broken picture, so only a copy known to answer is asked.
 */
export async function pageCheck(ctx: PluginContext, settings: Settings, latest = PAGE_VERSION): Promise<Block[]> {
    const version = settings.previewPageVersion;
    if (!settings.previewPath || !answersChecks(version) || !isOlder(version, latest)) return [];
    let secret = await ctx.kv.get<string>(CHECK_KEY);
    if (!secret) {
        secret = crypto.randomUUID();
        await ctx.kv.set(CHECK_KEY, secret);
    }
    // The time makes the browser ask again each time.
    const query = new URLSearchParams({ plugin: ctx.plugin.id, check: secret, at: String(Date.now()) });
    return [{ type: "image", url: `${settings.previewPath}?${query}`, alt: "" }];
}

/** Takes the answer of the page to `pageCheck`. A browser gets here by loading a picture, which cannot send a login header. */
export async function handlePageCheck(routeCtx: SandboxedRouteContext, ctx: PluginContext): Promise<PluginResponse> {
    const { check, page } = (routeCtx.input ?? {}) as Record<string, unknown>;
    const secret = await ctx.kv.get<string>(CHECK_KEY);
    if (!secret || check !== secret) return pluginResponse({ status: 404 });
    const version = pageVersion(page);
    if (version !== (await ctx.settings.get("previewPageVersion"))) await ctx.settings.set("previewPageVersion", version);
    return pluginResponse({ headers: { "content-type": "image/png" }, body: { kind: "bytes", value: PIXEL } });
}

/**
 * A link to the site's own preview page, or nothing when it has none. The page needs the reader's EmDash login, so it has
 * to open on the address the admin is on. Behind a proxy only the browser's Origin header has that address.
 */
export function previewLink(
    routeCtx: SandboxedRouteContext,
    ctx: PluginContext,
    settings: Settings,
    label: string,
    entry?: { collection: string; id: string },
): Link[] {
    if (!settings.previewPath) return [];
    const { headers, url } = routeCtx.request;
    const target = new URL(settings.previewPath, /^https?:\/\//.test(headers.origin ?? "") ? headers.origin : url);
    target.search = new URLSearchParams({
        plugin: ctx.plugin.id,
        ...(entry ? { collection: entry.collection, entry: entry.id } : {}),
    }).toString();
    return [{ type: "link", label, target: { kind: "external", url: target.href }, appearance: "secondary" }];
}

export async function handlePreview(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<Preview> {
    const ctx = frugal(rawCtx);
    const query = (routeCtx.input ?? {}) as Record<string, unknown>;
    const settings = await loadSettings(ctx);
    const version = pageVersion(query.page);
    if (version !== settings.previewPageVersion) {
        // Kept for the Appearance tab, which cannot see the page itself.
        await ctx.settings.set("previewPageVersion", version);
        settings.previewPageVersion = version;
    }
    const admin = isAdmin(routeCtx.user);
    const shown = await show(ctx, settings, query, admin, version);
    if ("problem" in shown) return { ...shown, about: about(ctx, version, admin) };
    const { preview } = shown;
    preview.about = about(ctx, version, admin);
    preview.icon ??= settings.iconUrl;
    preview.sendTo = routeCtx.user?.email;
    if (routeCtx.user) {
        const [sentAt, wait] = await Promise.all([lastTestAt(ctx, routeCtx.user.id), testEmailWait(ctx, routeCtx.user.id)]);
        preview.test = { sentAt, wait };
    }
    if (admin) preview.resizer = settings.resizer;
    const domain = shown.collection ? domainOf(preview.from ?? "") : null;
    if (domain) {
        const check = (await domainChecks(ctx)).find((item) => item.domain === domain);
        // Inboxes pay no attention to the record of a domain whose DMARC policy is not enforced.
        if (check?.enforced && check.logo) preview.senderLogo = check.logo;
    }

    // Editors cannot change the site, so they are not told. Nor is anyone looking at an entry, which is about that email only.
    const update = admin && !shown.collection ? pageUpdate(ctx, settings) : null;
    if (!update) return preview;
    // The first version of the page only knows how to show a note.
    if (version === FIRST_PAGE) return { ...preview, note: `${update.title}. See the Appearance tab of Resend Broadcasts. ${preview.note}` };
    return { ...preview, update };
}

/**
 * Emails what the page shows to the person who presses the button. The address comes from their login and never from the
 * request, so nobody can use this to email someone else.
 */
export async function handleSendToMe(
    routeCtx: SandboxedRouteContext,
    rawCtx: PluginContext,
): Promise<{ problem?: string; sentTo?: string; sentAt?: string; wait?: number }> {
    const { user } = routeCtx;
    if (!user?.email) return { problem: "Your EmDash account has no email address." };
    const ctx = frugal(rawCtx);
    const settings = await loadSettings(ctx);
    const shown = await show(ctx, settings, (routeCtx.input ?? {}) as Record<string, unknown>, isAdmin(user), PAGE_VERSION);
    if ("problem" in shown) return shown;
    const { message, type } = await sendTestEmail(ctx, settings, {
        kind: "Preview",
        user,
        collection: shown.collection,
        subject: shown.subject,
        render: shown.render,
    });
    const wait = await testEmailWait(ctx, user.id);
    if (type !== "success") return { problem: message, wait };
    return { sentTo: user.email, sentAt: (await lastTestAt(ctx, user.id)) ?? undefined, wait };
}

/** The entry that is asked for, or the brand when none is. */
async function show(ctx: PluginContext, settings: Settings, query: Record<string, unknown>, admin: boolean, version: string): Promise<Problem | Shown> {
    const collection = str(query.collection, 100);
    const id = str(query.entry, 100);
    if (collection && id) return showEntry(ctx, settings, collection, id);
    return admin ? showBrand(ctx, settings, query, version) : { problem: "Only administrators can preview the brand." };
}

async function showEntry(ctx: PluginContext, settings: Settings, slug: string, id: string): Promise<Problem | Shown> {
    if (!settings.enabledCollections.includes(slug)) return { problem: "Broadcasts are not enabled for this collection." };
    const [collection, item] = await Promise.all([getCollectionInfo(ctx, slug), content(ctx).get(slug, id)]);
    const entry = toEntry(item);
    if (!collection || !entry) return { problem: "This entry no longer exists." };

    const record = await getRecord(ctx, slug, entry.id);
    // The plugin does not keep a copy, and the entry may have changed since.
    if (record?.status === "sent") return { problem: `This broadcast has been sent. Open it in ${settings.provider.name} to see the email that went out.` };
    const approved = record && approvedNote(record, entry);
    if (approved) {
        return {
            preview: { title: record.subject, description: record.preheader, note: approved, from: senderFor(settings, slug).from, html: bothModes(record.html) },
            collection: slug,
            subject: record.subject,
            render: { html: record.html, text: record.text, errors: [] },
        };
    }
    const { subject, preheader, render } = await prepare(ctx, settings, collection, entry, null);
    return {
        preview: {
            title: subject || "No subject",
            description: preheader,
            note: "This is the last saved version. Email apps can differ, so send a test before the broadcast goes out. Links do not open here.",
            from: senderFor(settings, slug).from,
            html: bothModes(render.html),
        },
        collection: slug,
        subject,
        render,
    };
}

/** Says why the approved email is shown instead of the entry as it is now, or null when it should not be. */
function approvedNote(record: BroadcastRecord, entry: EntryLike): string | null {
    if (record.status === "approved" || record.status === "sending") {
        return "This is the email as it was approved, and as it will be sent. Links do not open here.";
    }
    if (record.status === "failed" && entry.status === "published") {
        return "This is the email as it was approved. Retrying the broadcast sends this version. Links do not open here.";
    }
    return null;
}

const CHOICES: Array<Omit<Choice, "value" | "saved">> = [
    {
        name: "base",
        label: "Base colour",
        // The backgrounds are too close to black and white to tell apart, so these are the greys of small text.
        options: BASE_OPTIONS.map((option) => {
            const { muted, dark } = resolveTheme(option.value);
            return { ...option, colors: [muted, dark.muted] };
        }),
    },
    {
        name: "accent",
        label: "Accent colour",
        options: ACCENT_OPTIONS.map((option) => {
            const { accent, dark } = resolveTheme(undefined, option.value);
            return { ...option, colors: [accent, dark.accent] };
        }),
    },
    { name: "font", label: "Font", options: FONT_OPTIONS.map((option) => ({ ...option, font: fontStack(option.value) })) },
    {
        name: "radius",
        label: "Corner radius",
        options: RADIUS_OPTIONS.map((option) => ({ ...option, radius: resolveTheme(undefined, undefined, undefined, option.value).radius.button })),
    },
];

/** Only files of this site can be tried out, so that a link to the page cannot bring a picture of its own. */
const pickedImage = (value: unknown, saved: string): string =>
    typeof value === "string" && value.length <= 500 && (value === "" || isSitePath(value)) ? value : saved;

/** The first version of the page with a save button. */
const SAVING_PAGE = "0.12.0";

/** The sample email with the pictures, colours, font and corners that are being tried out. Nothing is saved. */
function showBrand(ctx: PluginContext, settings: Settings, query: Record<string, unknown>, version: string): Shown {
    const baseColor = isBaseColor(query.base) ? query.base : settings.baseColor;
    const accentColor = isAccentColor(query.accent) ? query.accent : settings.accentColor;
    const font = isFont(query.font) ? query.font : settings.font;
    const radius = isRadius(query.radius) ? query.radius : settings.radius;
    const logoUrl = pickedImage(query.logo, settings.logoUrl);
    const iconUrl = pickedImage(query.icon, settings.iconUrl);
    const values: Record<string, string> = { base: baseColor, accent: accentColor, font, radius };
    const saved: Record<string, string> = { base: settings.baseColor, accent: settings.accentColor, font: settings.font, radius: settings.radius };
    const render = renderSample(ctx, { ...settings, logoUrl, iconUrl, baseColor, accentColor, font, radius });
    const copies = (url: string) => ({ copy: copyUrl(ctx, settings, url), file: settings.pictureCopies[url]?.file ?? null });
    const preview: Email = {
        title: ctx.site.name || "Your brand",
        description: "A sample email",
        note:
            !isOlder(version, SAVING_PAGE)
                ? "Links do not open here."
                : "Your choices here are not saved. To save them, replace this page with its newer version first. Links do not open here.",
        html: bothModes(render.html),
        icon: iconUrl,
        images: [
            { name: "logo", label: "Logo", help: "At the top left of your emails. Without one, your icon is shown, or your site name if you have neither.", value: logoUrl, saved: settings.logoUrl, ...copies(logoUrl) },
            { name: "icon", label: "Icon", help: "In the footer of your emails, as a small sign-off. Without a logo, it is at the top instead. A square picture works best.", value: iconUrl, saved: settings.iconUrl, ...copies(iconUrl) },
        ],
        library: settings.pictureHome === "library",
        choices: CHOICES.map((choice) => ({ ...choice, value: values[choice.name], saved: saved[choice.name] })),
    };
    return { preview, subject: "A sample email", render };
}

/** Saves what an administrator picked on the preview page. It sends every choice, by the names in `showBrand`. */
export async function handleSaveBrand(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<{ problem?: string }> {
    if (!isAdmin(routeCtx.user)) return { problem: "Only administrators can change the appearance." };
    const { base, accent, font, radius, logo, icon } = (routeCtx.input ?? {}) as Record<string, unknown>;
    if (!isBaseColor(base) || !isAccentColor(accent) || !isFont(font) || !isRadius(radius)) {
        return { problem: "One of these choices is no longer on the list. Reload the page and choose again." };
    }
    const ctx = frugal(rawCtx);
    const { settings } = ctx;
    const saved = await loadSettings(ctx);
    const logoUrl = pickedImage(logo, saved.logoUrl);
    const iconUrl = pickedImage(icon, saved.iconUrl);
    await settings.set("logoUrl", logoUrl);
    await settings.set("iconUrl", iconUrl);
    await settings.set("baseColor", base);
    await settings.set("accentColor", accent);
    await settings.set("font", font);
    await settings.set("radius", radius);
    await keepEarlier(ctx, saved, { ...saved, logoUrl, iconUrl });
    return {};
}

/** An email follows the reader's device. The preview needs it fixed to one mode, whatever device it is opened on. */
function bothModes(html: string): { light: string; dark: string } {
    const headEnd = Math.max(html.indexOf("</head>"), 0);
    const fix = (mode: "light" | "dark") =>
        html
            .slice(0, headEnd)
            .replace("(prefers-color-scheme:dark)", mode === "dark" ? "all" : "not all")
            .replace(/(color-schemes?(?::|" content="))light dark/g, `$1${mode}`) +
        // The page's frame may not open windows, so this stops every link from going anywhere.
        `<base target="_blank">${html.slice(headEnd)}`;
    return { light: fix("light"), dark: fix("dark") };
}
