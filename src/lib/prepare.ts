import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { contentHash, readEntry, resolveFieldMap, type EntryFields } from "./fields.js";
import { emailPictures } from "./pictures.js";
import { firstSentence, renderEmail, safeUrl, type RenderResult } from "./render.js";
import { effectiveSiteUrl, getSelection, hasWebPage, senderFor, showsTitle } from "./settings.js";
import type {
    Audience,
    AudienceLists,
    EntryLike,
    Selection,
    Settings,
} from "./types.js";

export interface ResolvedAudience {
    segmentId: string;
    segmentName: string;
    topicId?: string;
    topicName?: string;
}

export interface Prepared {
    collection: CollectionSchemaInfo;
    fields: EntryFields;
    hash: string;
    selection: Selection;
    subject: string;
    preheader: string;
    /** What is used when the editor leaves the field empty. */
    defaultSubject: string;
    defaultPreheader: string;
    audience: ResolvedAudience | null;
    sender: ReturnType<typeof senderFor>;
    render: RenderResult;
}

export async function resolveEntryUrl(
    ctx: PluginContext,
    collection: CollectionSchemaInfo,
    entry: EntryLike,
    siteUrl: string,
): Promise<string | null> {
    if (!siteUrl) return null;
    // EmDash knows how the site is set up, but only gives the address of what is published.
    if (entry.status === "published") {
        const url = await ctx.content?.getPublicUrl?.(collection.slug, entry.id);
        if (url) {
            const { pathname, search } = new URL(url, siteUrl);
            return safeUrl(`${pathname}${search}`, siteUrl);
        }
    }
    if (!collection.routable || !entry.slug) return null;
    // EmDash uses this pattern when the collection has none.
    const pattern = collection.urlPattern || `/${encodeURIComponent(collection.slug)}/{slug}`;
    // Astro puts every language but the default one under its own name.
    const language = entry.locale && entry.locale !== ctx.site.locale && !pattern.includes("{locale}") ? `/${encodeURIComponent(entry.locale)}` : "";
    const path = `${language}${pattern}`
        .replace(/\{slug\}/g, encodeURIComponent(entry.slug))
        .replace(/\{id\}/g, encodeURIComponent(entry.id))
        .replace(/\{locale\}/g, encodeURIComponent(entry.locale ?? ""));
    // Other parts, such as the date, are only known once the entry is published.
    return path.includes("{") ? null : safeUrl(path, siteUrl);
}

export function resolveAudience(
    defaults: Audience = {},
    selection: Selection,
    lists: AudienceLists | null,
): ResolvedAudience | null {
    // What an administrator has locked wins over what was chosen for the entry before.
    const segmentId = defaults.lockSegment ? defaults.segmentId : (selection.segmentId ?? defaults.segmentId);
    if (!segmentId) return null;
    // Before 0.33.1 an entry could be saved with an empty topic, for none.
    const topicId = defaults.lockTopic ? defaults.topicId : selection.topicId || defaults.topicId;
    return {
        segmentId,
        segmentName: lists?.segments.find((s) => s.id === segmentId)?.name ?? segmentId,
        ...(topicId
            ? { topicId, topicName: lists?.topics.find((t) => t.id === topicId)?.name ?? topicId }
            : {}),
    };
}

/**
 * Whether a broadcast has no topic while the provider has some. It would also go to people who turned off every topic, as
 * that does not unsubscribe them from everything. Without any topics, unsubscribing is from everything.
 */
export const lacksTopic = (topicId: string | undefined, lists: AudienceLists | null): boolean => !topicId && Boolean(lists?.topics.length);

/** Everything needed to preview, approve or send an entry, derived from its saved fields. */
export async function prepare(
    ctx: PluginContext,
    settings: Settings,
    collection: CollectionSchemaInfo,
    entry: EntryLike,
    lists: AudienceLists | null,
): Promise<Prepared> {
    const fieldMap = resolveFieldMap(collection, settings.fieldMaps[collection.slug]);
    const fields = readEntry(entry, fieldMap);
    const hash = await contentHash(entry, fieldMap);
    const siteUrl = effectiveSiteUrl(ctx);
    const webPage = hasWebPage(settings, collection);
    const entryUrl = webPage ? await resolveEntryUrl(ctx, collection, entry, siteUrl) : null;
    const selection = await getSelection(ctx, settings, collection.slug, entry.id);

    const defaultSubject = fields.title.trim();
    const defaultPreheader = firstSentence(fields.excerpt, 150).trim();
    const subject = selection.subject?.trim() || defaultSubject;
    const preheader = selection.preheader?.trim() || defaultPreheader;

    const sender = senderFor(settings, collection.slug);
    const render = renderEmail({
        subject,
        preheader,
        fields,
        entryUrl,
        siteUrl,
        siteName: sender.name,
        tagline: sender.tagline,
        locale: entry.locale || ctx.site.locale,
        ...emailPictures(ctx, settings, siteUrl),
        senderAddress: settings.senderAddress,
        accentColor: settings.accentColor,
        font: settings.font,
        radius: settings.radius,
        baseColor: settings.baseColor,
        footerText: settings.footerText,
        collectionFooterText: settings.footerTexts[collection.slug],
        hasWebPage: webPage,
        unsubscribeUrl: settings.provider.unsubscribeUrl,
        showTitle: showsTitle(settings, collection),
        resizeImages: settings.resizer === true,
    });

    return {
        collection,
        fields,
        hash,
        selection,
        subject,
        preheader,
        defaultSubject,
        defaultPreheader,
        audience: resolveAudience(settings.audiences[collection.slug], selection, lists),
        sender,
        render,
    };
}
