/**
 * What the plugin needs from the service that keeps the subscribers and sends the emails. Everything outside this
 * folder works with these types only, through `settings.provider`.
 */
export interface Provider {
    /** As people know it. Used in the words on screen. */
    name: string;
    /** Where people create and manage their API keys. */
    apiKeysUrl: string;
    /** How a key starts, shown in the empty field. */
    apiKeyPlaceholder: string;
    /** Goes into every broadcast as the address of the unsubscribe link. The provider replaces it for each recipient. */
    unsubscribeUrl: string;
    /** The longest name it accepts for a broadcast. */
    maxNameLength: number;
    /** Where people see a broadcast that was sent. */
    broadcastUrl(id: string): string;
    /** How to have opens and clicks counted. */
    trackingUrl: string;
    connect(http: HttpLike, apiKey: string): ProviderClient;
}

/** Every method throws a `ProviderError` when it fails. */
export interface ProviderClient {
    /** The lists of people a broadcast can go to. */
    listSegments(): Promise<AudienceItem[]>;
    /** Subjects that people can unsubscribe from separately. Empty when the provider has nothing like it. */
    listTopics(): Promise<AudienceItem[]>;
    /** Keeps the broadcast as a draft. Nothing is sent. */
    createBroadcast(broadcast: OutgoingBroadcast): Promise<{ id: string }>;
    /** Sends a draft to everyone in its segment. The same one must never go out twice. */
    sendBroadcast(id: string): Promise<void>;
    /** What became of a broadcast, or null when it no longer exists. */
    getBroadcast(id: string): Promise<FoundBroadcast | null>;
    /** Deletes a draft. */
    deleteBroadcast(id: string): Promise<void>;
    /** Sends a test to one person. */
    sendEmail(email: OutgoingEmail): Promise<void>;
    /**
     * Adds someone who asked for it to these lists and subjects, whether or not they are known already. Someone who is
     * new, or had unsubscribed from everything, gets only what they ask for now. Other people keep what they had.
     */
    subscribe(email: string, segmentIds: string[], topicIds: string[]): Promise<void>;
    /** What became of the emails of up to 100 broadcasts, by broadcast id. `since` is a day before the first of them went out. */
    getResults(ids: string[], since: string): Promise<Map<string, BroadcastResults>>;
    /** The links people clicked in a broadcast, most clicked first. */
    listClickedLinks(id: string): Promise<ClickedLink[]>;
    /** How many people on one page of a segment can get emails. `next` leads to the page after it, if there is one. */
    countSubscribers(segmentId: string, after?: string): Promise<{ count: number; next?: string }>;
}

/** Counts emails, and each of them once. */
export interface BroadcastResults {
    sent: number;
    delivered: number;
    opened: number;
    clicked: number;
    unsubscribed: number;
    bounced: number;
    complained: number;
}

export interface ClickedLink {
    url: string;
    clicks: number;
    people: number;
}

export interface HttpLike {
    fetch(url: string, init?: RequestInit): Promise<Response>;
}

export interface AudienceItem {
    id: string;
    name: string;
}

interface Email {
    from: string;
    subject: string;
    html: string;
    text: string;
}

export interface OutgoingEmail extends Email {
    to: string;
}

export interface OutgoingBroadcast extends Email {
    segmentId: string;
    topicId?: string;
    replyTo?: string;
    /** What the provider lists it as. Subscribers do not see it. */
    name: string;
}

export interface FoundBroadcast {
    /** Created but never sent. */
    isDraft: boolean;
    sentAt?: string;
}

/**
 * The message is shown to people as it is, so it must say what to do and never include the API key or
 * the name of the provider, as editors read it too.
 */
export class ProviderError extends Error {
    /** True when the request may have arrived and worked, so the email may have gone out. */
    readonly uncertain: boolean;
    /** True when what the request was about does not exist. */
    readonly missing: boolean;

    constructor(message: string, uncertain = false, missing = false) {
        super(message);
        this.name = "ProviderError";
        this.uncertain = uncertain;
        this.missing = missing;
    }
}

export const describeError = (error: unknown): string => (error instanceof Error ? error.message : "Unknown error");
