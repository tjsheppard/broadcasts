import type { Block } from "@emdash-cms/blocks";
import type { SandboxedRouteContext } from "emdash/plugin";
import type { BroadcastRecord, Settings } from "./types.js";

export const NONE_VALUE = "__none__";

export const noApiKey = ({ provider }: Settings) =>
    `${provider.name} is not connected. An administrator can add an API key in Resend Broadcasts.`;
export const NO_FROM_ADDRESS = "There is no From address. An administrator can add one in the Sending tab of Resend Broadcasts.";

/** `Role.ADMIN` from @emdash-cms/auth. */
const ADMIN_ROLE = 50;

export const isAdmin = (user: SandboxedRouteContext["user"]): boolean => (user?.role ?? 0) >= ADMIN_ROLE;

/** The plugin's one admin page, as declared in emdash-plugin.jsonc. */
const BROADCASTS_PAGE = "/overview";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });

export const fmtDate = (iso: string) => DATE.format(new Date(iso));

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
                label: "Open Resend Broadcasts",
                target: { kind: "plugin-page", path: BROADCASTS_PAGE },
                appearance: "secondary",
            },
        ],
    };
}
