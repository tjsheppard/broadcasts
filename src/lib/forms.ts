import type { BlockResponse } from "@emdash-cms/blocks";
import { testCopy, type RenderResult } from "./render.js";
import { describeResendError, type ResendClient } from "./resend.js";
import type { Settings } from "./types.js";
import { NO_API_KEY, NO_FROM_ADDRESS } from "./ui.js";

export type Toast = NonNullable<BlockResponse["toast"]>;

export const ok = (message: string): Toast => ({ message, type: "success" });
export const fail = (message: string): Toast => ({ message, type: "error" });

/** What EmDash sends when someone opens a page or panel, presses a button or saves a form. */
export interface FormInput {
    type?: string;
    action_id?: string;
    block_id?: string;
    value?: unknown;
    values?: Record<string, unknown>;
}

export const readInput = (input: unknown): FormInput => (input && typeof input === "object" ? (input as FormInput) : {});

export function str(value: unknown, max = 300): string {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const RECIPIENT_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

interface TestEmail {
    kind: "Test" | "Preview";
    /** The address typed into the form; `userEmail` is used when it is empty. */
    to: unknown;
    userEmail: string | undefined;
    subject: string;
    render: RenderResult;
}

/** Sends one copy to one person, for the editor panel's test and the Appearance tab's preview. */
export async function sendTestEmail(client: ResendClient | null, settings: Settings, email: TestEmail): Promise<Toast> {
    if (!client) return fail(NO_API_KEY);
    if (!settings.fromAddress) return fail(NO_FROM_ADDRESS);
    const to = str(email.to, 254) || email.userEmail;
    if (!to) return fail("Your account has no email address. Enter one to send this to.");
    if (!RECIPIENT_RE.test(to)) return fail("Enter a valid email address.");
    if (email.render.errors.length > 0) return fail(email.render.errors.join(" "));
    try {
        await client.sendEmail({
            from: settings.fromAddress,
            to,
            subject: `[${email.kind}] ${email.subject}`,
            ...testCopy(email.render),
        });
        return ok(`${email.kind} email sent to ${to}.`);
    } catch (error) {
        return fail(describeResendError(error));
    }
}
