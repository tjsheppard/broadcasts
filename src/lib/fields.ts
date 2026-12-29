import type { CollectionSchemaInfo } from "emdash";
import type { PluginContext } from "emdash/plugin";
import { content } from "./ctx.js";
import { isRecord, mediaUrl, str } from "./email/html.js";
import type { EntryLike, FieldMap, FieldRole } from "./types.js";

export const FIELD_ROLES: FieldRole[] = ["title", "excerpt", "image", "body"];

/** The parts of an email that a collection can do without. Each of the others needs a field. */
export const OPTIONAL_ROLES: ReadonlySet<FieldRole> = new Set(["image"]);

/** As the Collections tab calls them. */
export const ROLE_LABELS: Record<FieldRole, string> = {
    title: "Subject",
    excerpt: "Preview text",
    image: "Featured image",
    body: "Body",
};

type FieldInfo = CollectionSchemaInfo["fields"][number];

const TEXT_TYPES = new Set(["string", "text"]);

function firstMatch(fields: FieldInfo[], names: string[], types: Set<string>): string | null {
    for (const name of names) {
        const found = fields.find((f) => f.slug === name && types.has(f.type));
        if (found) return found.slug;
    }
    return null;
}

/** Field types that can fill each role. */
export function typesForRole(role: FieldRole): Set<string> {
    if (role === "body") return new Set(["portableText"]);
    if (role === "image") return new Set(["image"]);
    return TEXT_TYPES;
}

/** Best-guess mapping from the collection's schema. Administrators can override it in the Collections tab. */
function detectFieldMap(collection: CollectionSchemaInfo): FieldMap {
    const fields = collection.fields;
    const titleField =
        collection.titleField && fields.some((f) => f.slug === collection.titleField)
            ? collection.titleField
            : firstMatch(fields, ["subject", "title", "name", "headline"], TEXT_TYPES);
    const body =
        firstMatch(fields, ["content", "body"], typesForRole("body")) ??
        fields.find((f) => f.type === "portableText")?.slug ??
        null;
    return {
        title: titleField,
        excerpt: firstMatch(
            fields,
            ["preview", "preview_text", "preheader", "excerpt", "summary", "description", "subtitle", "standfirst", "deck"],
            TEXT_TYPES,
        ),
        // By name only, as another picture field can be anything, such as a photo of the author.
        image: firstMatch(fields, ["featured_image", "hero_image", "cover_image", "header_image", "featured", "hero", "cover", "image"], typesForRole("image")),
        body,
    };
}

/** Stored overrides win; a stored `null` means "none". */
export function resolveFieldMap(collection: CollectionSchemaInfo, stored?: FieldMap): FieldMap {
    const detected = detectFieldMap(collection);
    const result: FieldMap = { ...detected };
    for (const role of FIELD_ROLES) {
        if (stored && role in stored && stored[role] !== undefined) result[role] = stored[role];
    }
    return result;
}

export interface EntryFields {
    title: string;
    excerpt: string;
    /** The value of an image field, as EmDash stores it. */
    image?: unknown;
    body: unknown;
}

export function readEntry(entry: EntryLike, map: FieldMap): EntryFields {
    const get = (role: FieldRole) => (map[role] ? entry.data[map[role] as string] : undefined);
    return {
        title: str(get("title")),
        excerpt: str(get("excerpt")),
        image: get("image") ?? null,
        body: get("body") ?? null,
    };
}

function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        return `{${Object.keys(record)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
            .join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
}

/** SHA-256 of everything that ends up in the email (except the editor's panel choices). */
export async function contentHash(entry: EntryLike, map: FieldMap): Promise<string> {
    const fields = readEntry(entry, map);
    const { image, ...words } = fields;
    // Only which picture it is, as EmDash can fill in more about the same one later.
    const url = mediaUrl(image, "https://site.invalid");
    const source = stable({ slug: entry.slug, ...words, ...(url ? { image: { url, alt: isRecord(image) ? str(image.alt) : "" } } : {}) });
    return sha256(source);
}

export async function sha256(source: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Accepts either `{id, slug, data: {...}}` or a flat hook payload. */
export function toEntry(content: unknown): EntryLike | null {
    if (!content || typeof content !== "object") return null;
    const record = content as Record<string, unknown>;
    if (typeof record.id !== "string") return null;
    const data =
        record.data && typeof record.data === "object" && !Array.isArray(record.data)
            ? (record.data as Record<string, unknown>)
            : record;
    const scheduled = record.scheduledAt ?? record.scheduled_at;
    return {
        id: record.id,
        slug: typeof record.slug === "string" ? record.slug : null,
        status: typeof record.status === "string" ? record.status : undefined,
        locale: typeof record.locale === "string" ? record.locale : null,
        scheduledAt: typeof scheduled === "string" ? scheduled : null,
        data,
    };
}

/**
 * An entry as it is published, or as it will be. In a collection with revisions, EmDash keeps what was saved since the entry
 * was made or published in a draft of its own, and the entry itself still has the older version.
 */
export async function loadEntry(ctx: PluginContext, collection: string, id: string): Promise<EntryLike | null> {
    const item = await content(ctx).get(collection, id);
    const entry = toEntry(item);
    if (!entry || !item?.draftRevisionId || entry.status === "published") return entry;
    const draft = await content(ctx).getRevision?.(collection, entry.id, item.draftRevisionId);
    // Gone when the entry was published or saved in the meantime. The email is checked again before it is sent.
    return draft ? withDraft(entry, draft.data) : entry;
}

/** EmDash keeps its own values in a draft, such as the new slug, under names that start with an underscore. */
function withDraft(entry: EntryLike, draft: Record<string, unknown>): EntryLike {
    const fields = Object.entries(draft).filter(([key]) => !key.startsWith("_"));
    return { ...entry, slug: str(draft._slug) || entry.slug, data: { ...entry.data, ...Object.fromEntries(fields) } };
}
