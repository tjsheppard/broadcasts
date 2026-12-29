import type { BlockResponse } from "@emdash-cms/blocks";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { describeError } from "./providers/provider.js";
import { testCopy, type RenderResult } from "./render.js";
import { countTestEmail, noteTestSent } from "./send-limit.js";
import { clientFor, senderFor } from "./settings.js";
import type { Settings } from "./types.js";
import { NO_API_KEY, NO_FROM_ADDRESS } from "./ui.js";

export type Toast = NonNullable<BlockResponse["toast"]>;

export const ok = (message: string): Toast => ({ message, type: "success" });
export const fail = (message: string): Toast => ({ message, type: "error" });

/** What EmDash sends when someone opens a page or panel, presses a button or saves a form. */
interface FormInput {
    type?: string;
    /** The page of the plugin, or its card on the dashboard. */
    page?: string;
    action_id?: string;
    value?: unknown;
    values?: Record<string, unknown>;
}

export const readInput = (input: unknown): FormInput => (input && typeof input === "object" ? (input as FormInput) : {});

export function str(value: unknown, max = 300): string {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export const isEmail = (value: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value);

interface TestEmail {
    kind: "Test" | "Preview";
    /** The address typed into the form. Without one, the email goes to the person who sends it. */
    to?: unknown;
    user: SandboxedRouteContext["user"];
    /** The collection of the entry that is sent, whose sender it goes out as. */
    collection?: string;
    subject: string;
    render: Pick<RenderResult, "html" | "text" | "errors">;
}

/** Sends one copy to one person, for the editor panel's test and the preview page. */
export async function sendTestEmail(ctx: PluginContext, settings: Settings, email: TestEmail): Promise<Toast> {
    const client = clientFor(ctx, settings);
    const { user } = email;
    if (!user) return fail("Sign in to send an email.");
    if (!client) return fail(NO_API_KEY);
    const { from } = senderFor(settings, email.collection);
    if (!from) return fail(NO_FROM_ADDRESS);
    const to = str(email.to, 254) || user.email;
    if (!to) return fail("Your account has no email address. Enter one to send this to.");
    if (!isEmail(to)) return fail("Enter a valid email address.");
    if (email.render.errors.length > 0) return fail(email.render.errors.join(" "));
    // Last, so that an email that cannot be sent anyway does not count.
    const refused = await countTestEmail(ctx, user.id);
    if (refused) return fail(refused);
    try {
        await client.sendEmail({
            from,
            to,
            subject: `[${email.kind}] ${email.subject}`,
            ...testCopy(email.render, settings.provider.unsubscribeUrl),
        });
    } catch (error) {
        return fail(describeError(error));
    }
    await noteTestSent(ctx, user.id);
    return ok(`${email.kind} email sent to ${to}.`);
}
