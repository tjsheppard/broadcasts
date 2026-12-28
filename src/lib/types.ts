import type { AudienceItem, Provider } from "./providers/provider.js";

export type RecordStatus = "approved" | "sending" | "sent" | "failed" | "lapsed" | "inactive";

/** Which content field feeds which part of the email. `null` = explicitly none. */
export interface FieldMap {
    title?: string | null;
    excerpt?: string | null;
    body?: string | null;
}

export type FieldRole = keyof FieldMap;

export interface Settings {
    /** The service that sends the emails. Resend is the only one, so there is nothing to choose or save yet. */
    provider: Provider;
    apiKey: string | null;
    enabledCollections: string[];
    fieldMaps: Record<string, FieldMap>;
    defaultSegmentId: string | null;
    defaultTopicId: string | null;
    fromAddress: string;
    replyTo: string;
    logoUrl: string;
    /** Signs off the email in the footer, or takes the place of a missing logo. */
    iconUrl: string;
    senderAddress: string;
    /** Tailwind colour name (see palette.ts) for backgrounds, text and borders. */
    baseColor: string;
    /** Tailwind colour name (see palette.ts) for buttons and the lines under links. */
    accentColor: string;
    /** Name of the font for the whole email (see palette.ts). */
    font: string;
    /** Name of the corner radius of buttons, boxes and images (see palette.ts). */
    radius: string;
    /** Replaces the default "you are receiving this because" footer line when set. */
    footerText: string;
    /** Whether the entries of a collection have a web page, by collection slug. See `hasWebPage`. */
    webPages: Record<string, boolean>;
    /** The one switch for every collection that came before `webPages`. Still counts where that says nothing. */
    showReadOnline: boolean;
    /** Path of the site's own email preview page; empty when it has none. */
    previewPath: string;
    /** The plugin version that page was from when it was last opened; empty when it has not been yet. */
    previewPageVersion: string;
    /** When the plugin data was last reset (ms); choices saved on entries before then no longer count. */
    choicesResetAt: number;
}

/** Per-entry choices saved from the editor panel (KV, not an approval). */
export interface Selection {
    segmentId?: string;
    topicId?: string;
    subject?: string;
    preheader?: string;
    /** Show the subject and preview text at the top of the email body. */
    showSubject?: boolean;
    /** When it was saved (ms). */
    savedAt?: number;
}

export interface AudienceLists {
    segments: AudienceItem[];
    topics: AudienceItem[];
    fetchedAt: number;
}

/** The approval snapshot, plus send bookkeeping. One per entry. */
export interface BroadcastRecord {
    collection: string;
    entryId: string;
    slug: string | null;
    title: string;
    status: RecordStatus;
    /** Status before the approval was deactivated, so a re-schedule can revive an approval. */
    prevStatus?: RecordStatus;
    segmentId: string;
    segmentName: string;
    topicId?: string;
    topicName?: string;
    subject: string;
    preheader: string;
    html: string;
    text: string;
    contentHash: string;
    approvedBy: string;
    approvedAt: string;
    /** ISO time the entry is scheduled to publish; null when approved for an already-published entry. */
    sendAfter: string | null;
    /** Unique per send attempt; also embedded in the broadcast name for later lookup. */
    attemptId?: string;
    broadcastName?: string;
    broadcastId?: string;
    sentAt?: string;
    error?: string;
    updatedAt: string;
}

/** The fields of an entry the plugin cares about, independent of the hook shape. */
export interface EntryLike {
    id: string;
    slug: string | null;
    status?: string;
    locale?: string | null;
    scheduledAt?: string | null;
    data: Record<string, unknown>;
}
