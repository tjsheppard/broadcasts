import type { Block } from "@emdash-cms/blocks";
import type { SandboxedRouteContext } from "emdash/plugin";
import type { BroadcastRecord } from "./types.js";

export const NONE_VALUE = "__none__";

export const NO_API_KEY = "Sending is not set up yet. An administrator can add an API key in Broadcasts.";
export const NO_FROM_ADDRESS = "There is no From address. An administrator can add one in the Sending tab of Broadcasts.";

/** `Role.ADMIN` from @emdash-cms/auth. */
const ADMIN_ROLE = 50;
/** `Role.EDITOR`, the first that can publish any entry. */
const EDITOR_ROLE = 40;

export const isAdmin = (user: SandboxedRouteContext["user"]): boolean => (user?.role ?? 0) >= ADMIN_ROLE;

export const ADMINS_ONLY = { problem: "Only administrators can change the appearance." };

export const isEditor = (user: SandboxedRouteContext["user"]): boolean => (user?.role ?? 0) >= EDITOR_ROLE;

/** The plugin's one admin page, as declared in emdash-plugin.jsonc. */
const BROADCASTS_PAGE = "/overview";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });

export const fmtDate = (iso: string) => DATE.format(new Date(iso));

const NUMBER = new Intl.NumberFormat("en-GB");
export const fmtNumber = (value: number) => NUMBER.format(value);

/** Emails do not hold their pictures. */
export const KEEP_PICTURES =
    "Keep the pictures of this entry in your media library, also after it is sent. Emails load them each time they are opened, so deleting one breaks it in emails you have already sent.";

export function fmtTime(iso: string | null | undefined): string {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return `${DATE.format(date)} at ${TIME.format(date)} UTC`;
}

export function audienceLabel(record: Pick<BroadcastRecord, "segmentName" | "topicName">): string {
    return record.topicName
        ? `${record.segmentName} (topic: ${record.topicName})`
        : record.segmentName;
}

export const entryLink = (collection: string, id: string) => ({
    type: "link" as const,
    // A non-breaking space keeps the link on one line in a narrow column.
    label: "View\u00a0entry",
    target: { kind: "content" as const, collection, id },
});

type Elements = Extract<Block, { type: "actions" }>["elements"];
type Button = Extract<Elements[number], { type: "button" }>;
type Link = Extract<Elements[number], { type: "link" }>;

// The blocks that the screens are made of. EmDash takes a plugin of 128 KB at most, and writing these out each time adds up.
export const context = (text: string) => ({ type: "context" as const, text });
export const section = (text: string) => ({ type: "section" as const, text });
export const actions = (...elements: Elements) => ({ type: "actions" as const, elements });
export const button = (action_id: string, label: string, more: Partial<Button> = {}): Button => ({ type: "button", action_id, label, style: "secondary", ...more });
export const external = (label: string, url: string, appearance: Link["appearance"] = "secondary"): Link => ({ type: "link", label, target: { kind: "external", url }, appearance });

type Field = Extract<Block, { type: "form" }>["fields"][number];
type TextInput = Extract<Field, { type: "text_input" }>;
export const textInput = (action_id: string, label: string, initial_value: string, more: Partial<TextInput> = {}): TextInput => ({ type: "text_input", action_id, label, initial_value, ...more });
export const toggle = (action_id: string, label: string, initial_value: boolean) => ({ type: "toggle" as const, action_id, label, initial_value });

/** A segment or topic to choose. The first option stands for none, and is also there for one that no longer exists. */
export const chooseFrom = (action_id: string, label: string, none: string, items: Array<{ id: string; name: string }>, saved?: string, standard?: string) => ({
    type: "select" as const,
    action_id,
    label,
    options: [{ label: none, value: NONE_VALUE }, ...items.map(({ id, name }) => ({ label: id === standard ? `${name} (default)` : name, value: id }))],
    initial_value: saved && items.some(({ id }) => id === saved) ? saved : NONE_VALUE,
});

/** The columns of a table, by the key they have in its rows. */
export const columns = (labels: Record<string, string>) => Object.entries(labels).map(([key, label]) => ({ key, label }));

export function banner(
    description: string,
    variant: "default" | "alert" | "error" = "default",
    title?: string,
): Block {
    return { type: "banner", description, variant, ...(title ? { title } : {}) };
}

/** Counts the way EmDash does for its limit of 2,000 values in a page. */
export const countValues = (value: unknown): number =>
    value && typeof value === "object" ? Object.values(value).reduce<number>((sum, item) => sum + countValues(item), 1) : 1;

/** Joins groups of blocks with a line between each. */
export const divided = (groups: Block[][]): Block[] =>
    groups.flatMap((group, index): Block[] => (index === 0 ? group : [{ type: "divider" }, ...group]));

export function broadcastsLink(): Block {
    return {
        type: "actions",
        elements: [
            {
                type: "link",
                label: "Open Broadcasts",
                target: { kind: "plugin-page", path: BROADCASTS_PAGE },
                appearance: "secondary",
            },
        ],
    };
}
