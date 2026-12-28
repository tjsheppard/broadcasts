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
    connect(http: HttpLike, apiKey: string): ProviderClient;
}

/** Every method throws a `ProviderError` when it fails. */
export interface ProviderClient {
    /** The lists of people a broadcast can go to. */
    listSegments(): Promise<AudienceItem[]>;
    /** Subjects that people can unsubscribe from separately. Empty when the provider has nothing like it. */
    listTopics(): Promise<AudienceItem[]>;
    /** Sends to everyone in the segment, also when that takes the provider more than one request. */
    sendBroadcast(broadcast: OutgoingBroadcast): Promise<{ id: string }>;
    /** Looks for a broadcast of an earlier attempt by its unique name, so that nothing is sent twice. */
    findBroadcast(name: string): Promise<FoundBroadcast | null>;
    /** Sends a test to one person. */
    sendEmail(email: OutgoingEmail): Promise<void>;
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
    /** Unique for each attempt. `findBroadcast` looks for it. */
    name: string;
}

export interface FoundBroadcast {
    id: string;
    /** Created but never sent, so it waits at the provider until someone sends or deletes it. */
    isDraft: boolean;
    sentAt?: string;
}

/** The message is shown to people as it is, so it must say what to do and never include the API key. */
export class ProviderError extends Error {
    /** True when the request may have arrived and worked, so the email may have gone out. */
    readonly uncertain: boolean;

    constructor(message: string, uncertain = false) {
        super(message);
        this.name = "ProviderError";
        this.uncertain = uncertain;
    }
}

export const describeError = (error: unknown): string => (error instanceof Error ? error.message : "Unknown error");
