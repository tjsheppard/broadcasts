import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { http } from "./ctx.js";
import { DEFAULT_ACCENT, DEFAULT_BASE, DEFAULT_FONT, DEFAULT_RADIUS, isAccentColor, isBaseColor, isFont, isRadius } from "./palette.js";
import { pageVersion } from "./preview-page.js";
import type { ProviderClient } from "./providers/provider.js";
import { resend } from "./providers/resend.js";
import type {
    AudienceLists,
    FieldMap,
    Selection,
    Settings,
} from "./types.js";

const AUDIENCE_TTL_MS = 10 * 60 * 1000;

export async function loadSettings(ctx: PluginContext): Promise<Settings> {
    // One list() call instead of a get per key keeps a page load well under the sandbox's 30 bridge calls.
    const [apiKey, all] = await Promise.all([ctx.settings.get<string>("apiKey"), ctx.settings.list()]);
    const stored = new Map(all.map((item) => [item.key, item.value]));
    const enabledCollections = stored.get("enabledCollections");
    const fieldMaps = stored.get("fieldMaps") as Record<string, FieldMap> | undefined;
    const audiences = stored.get("audiences") as Settings["audiences"] | undefined;
    const senders = stored.get("senders") as Settings["senders"] | undefined;
    const fromAddress = stored.get("fromAddress") as string | undefined;
    const replyTo = stored.get("replyTo") as string | undefined;
    const logoUrl = stored.get("logoUrl") as string | undefined;
    const iconUrl = stored.get("iconUrl") as string | undefined;
    const pictureCopies = stored.get("pictureCopies") as Settings["pictureCopies"] | undefined;
    const resizer = stored.get("resizer");
    const senderAddress = stored.get("senderAddress") as string | undefined;
    const accentColor = stored.get("accentColor");
    const baseColor = stored.get("baseColor");
    const font = stored.get("font");
    const radius = stored.get("radius");
    const footerText = stored.get("footerText") as string | undefined;
    const footerTexts = stored.get("footerTexts") as Record<string, string> | undefined;
    const webPages = stored.get("webPages") as Record<string, boolean> | undefined;
    const showReadOnline = stored.get("showReadOnline");
    const showTitles = stored.get("showTitles") as Record<string, boolean> | undefined;
    const previewPath = stored.get("previewPath") as string | undefined;
    const previewPageVersion = stored.get("previewPageVersion");
    const choicesResetAt = stored.get("choicesResetAt");
    return {
        provider: resend,
        apiKey: typeof apiKey === "string" && apiKey !== "" ? apiKey : null,
        enabledCollections: Array.isArray(enabledCollections) ? enabledCollections : [],
        fieldMaps: fieldMaps && typeof fieldMaps === "object" ? fieldMaps : {},
        audiences: audiences && typeof audiences === "object" ? audiences : {},
        senders: senders && typeof senders === "object" ? senders : {},
        fromAddress: fromAddress ?? "",
        replyTo: replyTo ?? "",
        logoUrl: logoUrl ?? "",
        iconUrl: iconUrl ?? "",
        pictureCopies: pictureCopies && typeof pictureCopies === "object" ? pictureCopies : {},
        pictureHome: stored.get("pictureHome") === "plugin" ? "plugin" : "library",
        resizer: typeof resizer === "boolean" ? resizer : null,
        senderAddress: senderAddress ?? "",
        accentColor: isAccentColor(accentColor) ? accentColor : DEFAULT_ACCENT,
        baseColor: isBaseColor(baseColor) ? baseColor : DEFAULT_BASE,
        font: isFont(font) ? font : DEFAULT_FONT,
        radius: isRadius(radius) ? radius : DEFAULT_RADIUS,
        footerText: footerText ?? "",
        footerTexts: footerTexts && typeof footerTexts === "object" ? footerTexts : {},
        webPages: webPages && typeof webPages === "object" ? webPages : {},
        showTitles: showTitles && typeof showTitles === "object" ? showTitles : {},
        showReadOnline: showReadOnline !== false,
        previewPath: previewPath ?? "",
        previewPageVersion: previewPageVersion ? pageVersion(previewPageVersion) : "",
        choicesResetAt: typeof choicesResetAt === "number" ? choicesResetAt : 0,
    };
}

/** A path on this site, such as that of a file in the media library, and not the address of another one. */
export const isSitePath = (value: string) => /^\/(?![/\\])/.test(value);

/** Who the emails of a collection come from. Without a collection, as for the sample email, who they usually come from. */
export const senderFor = (settings: Settings, slug?: string) => ({
    from: (slug && settings.senders[slug]?.fromAddress) || settings.fromAddress,
    replyTo: (slug && settings.senders[slug]?.replyTo) || settings.replyTo,
});

/** Whether emails link to the entry on the site. EmDash gives entries of a collection that is not routable no address. */
export function hasWebPage(settings: Settings, collection: CollectionSchemaInfo): boolean {
    return collection.routable && (settings.webPages[collection.slug] ?? settings.showReadOnline);
}

/** Whether the entry's title and subtitle are at the top of its email, as they are unless an administrator turns that off. */
export const showsTitle = (settings: Settings, collection: CollectionSchemaInfo): boolean => settings.showTitles[collection.slug] ?? true;

/** The base URL used for links and images: the site URL from EmDash's general settings. */
export function effectiveSiteUrl(ctx: PluginContext): string {
    return (ctx.site.url || "").replace(/\/+$/, "");
}

export function clientFor(ctx: PluginContext, settings: Settings): ProviderClient | null {
    return settings.apiKey ? settings.provider.connect(http(ctx), settings.apiKey) : null;
}

/** Segments and topics, cached briefly so the panel does not run into the provider's rate limit. */
export async function loadAudience(
    ctx: PluginContext,
    client: ProviderClient,
    force = false,
): Promise<AudienceLists> {
    if (!force) {
        const cached = await ctx.kv.get<AudienceLists>("cache:audience");
        if (cached && Date.now() - cached.fetchedAt < AUDIENCE_TTL_MS) return cached;
    }
    const segments = await client.listSegments();
    const topics = await client.listTopics();
    const lists: AudienceLists = { segments, topics, fetchedAt: Date.now() };
    await ctx.kv.set("cache:audience", lists);
    return lists;
}

const selectionKey = (collection: string, id: string) => `state:selection:${collection}:${id}`;

export async function getSelection(
    ctx: PluginContext,
    settings: Settings,
    collection: string,
    id: string,
): Promise<Selection> {
    const { savedAt = 0, ...selection } = (await ctx.kv.get<Selection>(selectionKey(collection, id))) ?? {};
    return settings.choicesResetAt > 0 && savedAt <= settings.choicesResetAt ? {} : selection;
}

export async function saveSelection(
    ctx: PluginContext,
    settings: Settings,
    collection: string,
    id: string,
    selection: Selection,
): Promise<void> {
    // The clock can be behind the one that timed the last clear, and what is saved after it must count.
    const savedAt = Math.max(Date.now(), settings.choicesResetAt + 1);
    await ctx.kv.set(selectionKey(collection, id), { ...selection, savedAt });
}

export async function deleteSelection(ctx: PluginContext, collection: string, id: string): Promise<void> {
    await ctx.kv.delete(selectionKey(collection, id));
}

const DISMISSED = "state:dismissed";

/** Scheduled entries that were cleared from "Needs attention", by record id, with the time they were scheduled for. */
export async function getDismissed(ctx: PluginContext): Promise<Record<string, string>> {
    return (await ctx.kv.get<Record<string, string>>(DISMISSED)) ?? {};
}

/** Lasts until the entry publishes or is given another time. */
export async function dismiss(ctx: PluginContext, id: string, scheduledAt: string): Promise<void> {
    const pending = Object.entries(await getDismissed(ctx)).filter(([, at]) => Date.parse(at) > Date.now());
    await ctx.kv.set(DISMISSED, { ...Object.fromEntries(pending), [id]: scheduledAt });
}

/**
 * Forgets the choices saved on every entry, and the cached segments and topics. Deleting the choices one by
 * one would pass the sandbox's call limit on a busy site, so they are outdated with a single write instead.
 */
export async function resetChoices(ctx: PluginContext): Promise<void> {
    await ctx.settings.set("choicesResetAt", Date.now());
    await ctx.kv.delete("cache:audience");
    await ctx.kv.delete(DISMISSED);
}

/** Puts every setting back to how it was on the first day. Broadcasts and the choices saved on entries stay. */
export async function resetSettings(ctx: PluginContext): Promise<void> {
    // Read first, as a secret may be missing from the list and `frugal` skips what it believes is not there.
    await ctx.settings.get("apiKey");
    for (const { key } of await ctx.settings.list()) {
        // Without the time of the last clear, the choices forgotten then would come back.
        if (key !== "apiKey" && key !== "choicesResetAt") await ctx.settings.delete(key);
    }
    await ctx.kv.delete("cache:audience");
    // What was looked up about the sender's domains, in bimi.ts.
    await ctx.kv.delete("state:domains");
    // Last, so that the page still offers the reset if something above fails.
    await ctx.settings.delete("apiKey");
}
