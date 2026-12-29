import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { forgetDomainChecks } from "./bimi.js";
import { http } from "./ctx.js";
import { DEFAULT_ACCENT, DEFAULT_BASE, DEFAULT_FONT, DEFAULT_RADIUS, isAccentColor, isBaseColor, isFont, isRadius } from "./palette.js";
import { pageVersion } from "./preview-page.js";
import type { ProviderClient } from "./providers/provider.js";
import { resend } from "./providers/resend.js";
import { forgetSubscribers } from "./subscribers.js";
import type {
    AudienceLists,
    Selection,
    Settings,
} from "./types.js";

const AUDIENCE_TTL_MS = 10 * 60 * 1000;

export async function loadSettings(ctx: PluginContext): Promise<Settings> {
    // One list() call instead of a get per key keeps a page load well under the sandbox's 30 bridge calls.
    const [apiKey, all] = await Promise.all([ctx.settings.get<string>("apiKey"), ctx.settings.list()]);
    const stored = new Map(all.map((item) => [item.key, item.value]));
    const text = (key: string) => (stored.get(key) as string | undefined) ?? "";
    /** Something for each collection or picture. */
    const each = <T>(key: string) => {
        const value = stored.get(key);
        return (value && typeof value === "object" ? value : {}) as Record<string, T>;
    };
    const oneOf = (key: string, known: (value: unknown) => value is string, usual: string) => {
        const value = stored.get(key);
        return known(value) ? value : usual;
    };
    const slugs = (key: string): string[] => {
        const value = stored.get(key);
        return Array.isArray(value) ? value : [];
    };
    const resizer = stored.get("resizer");
    const choicesResetAt = stored.get("choicesResetAt");
    return {
        provider: resend,
        apiKey: typeof apiKey === "string" && apiKey !== "" ? apiKey : null,
        enabledCollections: slugs("enabledCollections"),
        fieldMaps: each("fieldMaps"),
        audiences: each("audiences"),
        senders: each("senders"),
        fromAddress: text("fromAddress"),
        replyTo: text("replyTo"),
        logoUrl: text("logoUrl"),
        iconUrl: text("iconUrl"),
        pictureCopies: each("pictureCopies"),
        pictureHome: stored.get("pictureHome") === "plugin" ? "plugin" : "library",
        resizer: typeof resizer === "boolean" ? resizer : null,
        senderAddress: text("senderAddress"),
        accentColor: oneOf("accentColor", isAccentColor, DEFAULT_ACCENT),
        baseColor: oneOf("baseColor", isBaseColor, DEFAULT_BASE),
        font: oneOf("font", isFont, DEFAULT_FONT),
        radius: oneOf("radius", isRadius, DEFAULT_RADIUS),
        footerText: text("footerText"),
        footerTexts: each("footerTexts"),
        webPages: each("webPages"),
        showTitles: each("showTitles"),
        signUpCollections: slugs("signUpCollections"),
        turnstileSiteKey: text("turnstileSiteKey"),
        privacyUrl: text("privacyUrl"),
        previewPath: text("previewPath"),
        previewPageVersion: pageVersion(stored.get("previewPageVersion")),
        choicesResetAt: typeof choicesResetAt === "number" ? choicesResetAt : 0,
    };
}

/** A path on this site, such as that of a file in the media library, and not the address of another one. */
export const isSitePath = (value: string) => /^\/(?![/\\])[^\s\\]*$/.test(value);

/** Who the emails of a collection come from. Without a collection, as for the sample email, who they usually come from. */
export const senderFor = (settings: Settings, slug?: string) => ({
    from: (slug && settings.senders[slug]?.fromAddress) || settings.fromAddress,
    replyTo: (slug && settings.senders[slug]?.replyTo) || settings.replyTo,
});

/** Whether emails link to the entry on the site. EmDash gives entries of a collection that is not routable no address. */
export function hasWebPage(settings: Settings, collection: CollectionSchemaInfo): boolean {
    return collection.routable && (settings.webPages[collection.slug] ?? true);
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
    await Promise.all(["apiKey", "turnstileSecret"].map((key) => ctx.settings.get(key)));
    await ctx.settings.delete("turnstileSecret");
    for (const { key } of await ctx.settings.list()) {
        // Without the time of the last clear, the choices forgotten then would come back.
        if (key !== "apiKey" && key !== "choicesResetAt") await ctx.settings.delete(key);
    }
    await ctx.kv.delete("cache:audience");
    await forgetSubscribers(ctx);
    await forgetDomainChecks(ctx);
    // Last, so that the page still offers the reset if something above fails.
    await ctx.settings.delete("apiKey");
}
