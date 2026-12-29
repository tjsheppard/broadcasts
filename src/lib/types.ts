import type { AudienceItem, Provider } from "./providers/provider.js";

export type RecordStatus = "approved" | "sending" | "sent" | "failed" | "lapsed" | "inactive";

/** Which content field feeds which part of the email. `null` = explicitly none. */
export interface FieldMap {
    title?: string | null;
    excerpt?: string | null;
    /** The picture at the top of the email. */
    image?: string | null;
    body?: string | null;
}

export type FieldRole = keyof FieldMap;

/** The media library, where a copy outlives the plugin, or the plugin, where nobody can delete it. */
export type PictureHome = "library" | "plugin";

/** The plugin always has a copy, to show in EmDash. `file` is the address of the one in the media library. */
export interface PictureCopy {
    id: string;
    file?: string;
}

export interface Audience {
    segmentId?: string;
    topicId?: string;
    /** Editors cannot choose another segment for an entry of the collection. */
    lockSegment?: boolean;
    /** The same for the topic. Without a `topicId`, its emails have none. */
    lockTopic?: boolean;
}

/** Something empty means the one for every collection. */
export interface Sender {
    name: string;
    tagline: string;
    fromAddress: string;
    replyTo: string;
}

export interface Settings {
    /** The service that sends the emails. Resend is the only one, so there is nothing to choose or save yet. */
    provider: Provider;
    apiKey: string | null;
    enabledCollections: string[];
    fieldMaps: Record<string, FieldMap>;
    /** Who the emails of a collection go to unless an editor picks others, by collection slug. */
    audiences: Record<string, Audience>;
    /** The name and tagline in EmDash's general settings. EmDash only tells plugins the name, so the preview page passes on the tagline. */
    siteName: string;
    siteTagline: string;
    /** Who emails come from, for every collection without its own in `senders`. An empty name or tagline means the site's. */
    name: string;
    tagline: string;
    fromAddress: string;
    replyTo: string;
    /** Collections whose emails come from someone else, by collection slug. See `senderFor`. */
    senders: Record<string, Sender>;
    logoUrl: string;
    /** Signs off the email in the footer, or takes the place of a missing logo. */
    iconUrl: string;
    /** The small copies that emails use, by the address of the picture. See pictures.ts. */
    pictureCopies: Record<string, PictureCopy>;
    /** Where emails load those copies from. */
    pictureHome: PictureHome;
    /** Whether EmDash can resize pictures on this site, as the preview page found out. Null until that page has looked. */
    resizer: boolean | null;
    senderAddress: string;
    /** Tailwind colour name (see palette.ts) for backgrounds, text and borders. */
    baseColor: string;
    /** Tailwind colour name (see palette.ts) for buttons and the lines under links. */
    accentColor: string;
    /** Name of the font for the whole email (see palette.ts). */
    font: string;
    /** Name of the corner radius of buttons, boxes and images (see palette.ts). */
    radius: string;
    /** Words at the bottom of every email, above the address and the line that says why someone gets it. */
    footerText: string;
    /** Words of their own for the emails of a collection, by collection slug. */
    footerTexts: Record<string, string>;
    /** Whether the entries of a collection have a web page, by collection slug. See `hasWebPage`. */
    webPages: Record<string, boolean>;
    /** Whether emails of a collection show the title and subtitle above the body, by collection slug. See `showsTitle`. */
    showTitles: Record<string, boolean>;
    /** Collections that visitors of the site can sign up for. See sign-up.ts. */
    signUpCollections: string[];
    /** Cloudflare's public key for the sign-up form. The secret one is only read where it is needed. */
    turnstileSiteKey: string;
    /** Whether the site has the sign-up form, as the preview page found out. Null until that page has looked. */
    signUpForm: boolean | null;
    /** The privacy notice that the sign-up form links to; empty for no link. */
    privacyUrl: string;
    /** The words of every sign-up form, by the names in `readWords`. Without one, the form uses its own. */
    signUpWords: Record<string, string>;
    /** The sign-up forms that editors choose from. */
    signUpForms: SignUpForm[];
    /** Path of the site's own email preview page; empty when it has none. */
    previewPath: string;
    /** The plugin version that page was from when it was last opened; empty when it has not been yet. */
    previewPageVersion: string;
    /** When all broadcasts were last cleared (ms); choices saved on entries before then no longer count. */
    choicesResetAt: number;
}

/**
 * A sign-up form that an administrator made in Appearance. Blocks keep its `id`, and use the one called `default` when it
 * is gone. The names of `layout` are those in SignUp.astro. `topics` are slugs of collections, and without any it is all of them.
 */
export interface SignUpForm {
    id: string;
    name: string;
    layout: string;
    topics: string[];
}

/** Per-entry choices saved from the editor panel (KV, not an approval). */
export interface Selection {
    segmentId?: string;
    topicId?: string;
    subject?: string;
    preheader?: string;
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
    title: string;
    status: RecordStatus;
    /** Status before the approval was deactivated, so a re-schedule can revive an approval. */
    prevStatus?: RecordStatus;
    segmentId: string;
    segmentName: string;
    topicId?: string;
    topicName?: string;
    from: string;
    /** Empty when replies go to `from`. */
    replyTo: string;
    subject: string;
    preheader: string;
    html: string;
    text: string;
    /** The ids of the copies of the logo and icon in the email. See pictures.ts. */
    pictures?: { home: PictureHome; logo?: string; icon?: string };
    /** Whether the entry has pictures from the media library, which then have to stay there. */
    usesLibrary?: boolean;
    contentHash: string;
    approvedBy: string;
    /** ISO time the entry is scheduled to publish; null when approved for an already-published entry. */
    sendAfter: string | null;
    /** Unique per send attempt, so that a slow one cannot write over what came after it. */
    attemptId?: string;
    /** Kept before the broadcast is sent, so a record that failed can have one too. */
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
