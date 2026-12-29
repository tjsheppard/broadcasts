import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import { frugal, http, schema } from "./ctx.js";
import { sha256 } from "./fields.js";
import { isEmail, str } from "./forms.js";
import { formLook, resolveTheme } from "./palette.js";
import { describeError } from "./providers/provider.js";
import { renderOwn } from "./sample.js";
import { clientFor, effectiveSiteUrl, isSitePath, loadAudience, loadSettings, senderFor } from "./settings.js";
import type { Settings } from "./types.js";

/**
 * Lets visitors of the site sign up for the emails of a collection. The form is examples/sign-up/SignUp.astro, which site
 * owners copy into their site. Everything that has to be trusted is here, as anyone can call these routes:
 *
 * - Cloudflare Turnstile keeps out bots, and there is a limit for each network and address.
 * - Nobody joins before they press a button behind a link in an email, so nobody can sign up someone else.
 * - That link holds all there is to know, signed with a key of the plugin. Until it is used, no address is kept anywhere.
 * - No answer says whether an address was already subscribed.
 */

/** What went wrong. The form has the words, so that a site can translate them. */
type Problem = "email" | "lists" | "robot" | "busy" | "sent" | "closed" | "expired" | "failed";
type Answer = { problem?: Problem };

/** The collections people can sign up for. Without a topic nobody could leave one of them, and without a segment they would get nothing. */
export const canOffer = ({ audiences }: Settings, slug: string): boolean => Boolean(audiences[slug]?.segmentId && audiences[slug]?.topicId);
const offered = (settings: Settings) => settings.signUpCollections.filter((slug) => settings.enabledCollections.includes(slug) && canOffer(settings, slug));

/** What is still needed before the form shows, or nothing when it does. */
export function missingForSignUp(ctx: PluginContext, settings: Settings, secret: unknown): string[] {
    return [
        // Only a collection that is ready can be ticked, so the first step is in another tab.
        ...(offered(settings).length > 0 ? [] : [settings.enabledCollections.some((slug) => canOffer(settings, slug)) ? "a tick beside a collection below" : "a default segment and topic in the Collections tab"]),
        ...(settings.turnstileSiteKey && secret ? [] : ["both Turnstile keys"]),
        ...(settings.fromAddress ? [] : ["a From email in the Sending tab"]),
        ...(effectiveSiteUrl(ctx) ? [] : ["the site URL in EmDash's general settings"]),
    ];
}

const secretOf = (ctx: PluginContext) => ctx.settings.get<string>("turnstileSecret");

/** What the form needs to draw itself, and its block to list the forms. Without `lists` it stays hidden. */
export async function handleSignUpForm(_: SandboxedRouteContext, rawCtx: PluginContext) {
    const ctx = frugal(rawCtx);
    const [settings, secret] = await Promise.all([loadSettings(ctx), secretOf(ctx)]);
    const forms = settings.signUpForms;
    if (!settings.apiKey || missingForSignUp(ctx, settings, secret).length > 0) return { lists: [], forms };
    const lists = await choices(ctx, settings);
    return {
        lists: lists.map(({ value, label }) => ({ value, label })),
        siteKey: settings.turnstileSiteKey,
        privacyUrl: settings.privacyUrl,
        words: settings.signUpWords,
        forms,
        ...formLook(resolveTheme(settings.baseColor, settings.accentColor, settings.font, settings.radius)),
    };
}

/**
 * What people choose from. They see the name of the topic, as that is what they join, and what they see again when they
 * unsubscribe. The name of a collection is for editors. Collections with the same topic are one choice.
 */
async function choices(ctx: PluginContext, settings: Settings): Promise<Array<{ value: string; label: string; slugs: string[] }>> {
    const client = clientFor(ctx, settings);
    const [collections, topics] = await Promise.all([
        schema(ctx).listCollections(),
        // Without an answer the name of the collection is better than no form.
        client ? loadAudience(ctx, client).then((lists) => lists.topics, () => []) : [],
    ]);
    const slugs = offered(settings);
    const topicOf = (slug: string) => settings.audiences[slug].topicId;
    return slugs
        .filter((slug, i) => slugs.findIndex((other) => topicOf(other) === topicOf(slug)) === i)
        .map((value) => ({
            value,
            label: topics.find(({ id }) => id === topicOf(value))?.name ?? collections.find(({ slug }) => slug === value)?.label ?? value,
            slugs: slugs.filter((slug) => topicOf(slug) === topicOf(value)),
        }));
}

/** Sends the email with the link. */
export async function handleSignUp(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<Answer> {
    const ctx = frugal(rawCtx);
    const input = (routeCtx.input ?? {}) as Record<string, unknown>;
    // A field that people do not see, so only a bot fills it in. It is told that all went well.
    if (input.website) return {};
    const email = str(input.email, 255);
    if (!isEmail(email) || email.length > 254) return { problem: "email" };

    const [settings, secret] = await Promise.all([loadSettings(ctx), secretOf(ctx)]);
    const client = clientFor(ctx, settings);
    if (!client || !secret || missingForSignUp(ctx, settings, secret).length > 0) return { problem: "closed" };
    const all = await choices(ctx, settings);
    const chosen = all.filter(({ value }) => all.length === 1 || (Array.isArray(input.lists) && input.lists.includes(value)));
    if (chosen.length === 0) return { problem: "lists" };
    const lists = chosen.flatMap(({ slugs }) => slugs);

    const ip = str((routeCtx.requestMeta as { ip?: unknown } | undefined)?.ip);
    if (!(await isHuman(ctx, secret, str(input.token, 2048), ip)).success) return { problem: "robot" };
    const refused = await countSignUp(ctx, ip, email);
    if (refused) return { problem: refused };

    const collection = lists.length === 1 ? lists[0] : undefined;
    const { name: siteName, from } = senderFor(settings, collection);
    const page = str(input.page, 500);
    const link = new URL(isSitePath(page) ? page : "/", effectiveSiteUrl(ctx));
    // After a #, so that it does not end up in the logs of the site.
    link.hash = `broadcasts=${await sign(ctx, { email, lists, until: Date.now() + LINK_DAYS * DAY_MS })}`;
    const names = new Intl.ListFormat("en-GB").format(chosen.map(({ label }) => label));
    const paragraph = (text: string) => ({ _type: "block", style: "normal", children: [{ _type: "span", text }] });
    const { html, text } = renderOwn(ctx, settings, {
        collection,
        title: `Confirm your subscription to ${siteName}`,
        excerpt: "One more step, and you are on the list.",
        body: [
            { ...paragraph("Confirm your subscription"), style: "h2" },
            paragraph(`You asked ${siteName} to email you: ${names}. Open the page below and press the button there to confirm.`),
            { _type: "button", text: "Confirm subscription", url: link.href },
            paragraph(`The link works for ${LINK_DAYS} days. If this was not you, ignore this email and you will not get another.`),
        ],
        reason: `You are receiving this email because someone entered your address on ${siteName}.`,
    });
    try {
        await client.sendEmail({ from, to: email, subject: `Confirm your subscription to ${siteName}`, html, text });
    } catch (error) {
        ctx.log.error("Could not send a sign-up confirmation", { message: describeError(error) });
        return { problem: "failed" };
    }
    return {};
}

/** Adds the person, once they press the button on the page that the link opens. Opening a link is not enough, as some inboxes do that. */
export async function handleConfirm(routeCtx: SandboxedRouteContext, rawCtx: PluginContext): Promise<Answer> {
    const ctx = frugal(rawCtx);
    const claim = await read(ctx, str((routeCtx.input as Record<string, unknown> | null)?.token, 4000));
    if (!claim) return { problem: "expired" };
    const settings = await loadSettings(ctx);
    const client = clientFor(ctx, settings);
    const audiences = offered(settings).filter((slug) => claim.lists.includes(slug)).map((slug) => settings.audiences[slug]);
    if (!client || audiences.length === 0) return { problem: "closed" };
    const ids = (key: "segmentId" | "topicId") => [...new Set(audiences.map((audience) => String(audience[key])))];
    try {
        await client.subscribe(claim.email, ids("segmentId"), ids("topicId"));
    } catch (error) {
        ctx.log.error("Could not add a subscriber", { message: describeError(error) });
        return { problem: "failed" };
    }
    return {};
}

// ---------------------------------------------------------------------------
// Turnstile
// ---------------------------------------------------------------------------

async function isHuman(ctx: PluginContext, secret: string, response: string, ip?: string): Promise<{ success?: boolean; "error-codes"?: string[] }> {
    try {
        const answer = await http(ctx).fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ secret, response, ...(ip ? { remoteip: ip } : {}) }),
        });
        return await answer.json();
    } catch (error) {
        ctx.log.error("Turnstile could not be reached", { message: describeError(error) });
        return {};
    }
}

/** Whether Cloudflare knows this key. It checks the key before the answer of a visitor, which is made up here. */
export const isTurnstileSecret = async (ctx: PluginContext, secret: string) =>
    !(await isHuman(ctx, secret, "x"))["error-codes"]?.some((code) => code.endsWith("-input-secret"));

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

const LIMITS = "state:sign-ups";
const DAY_MS = 24 * 60 * 60 * 1000;
/** A whole room on the same Wi-Fi can sign up at an event. */
const PER_NETWORK = 40;
const PER_ADDRESS = 3;
const MOST_KEPT = 2000;

/** Counts a sign-up, or says why there cannot be another: 40 an hour from one network, and 3 a day for one address. */
async function countSignUp(ctx: PluginContext, ip: string, email: string): Promise<"busy" | "sent" | null> {
    const key = await signingKey(ctx);
    // Neither can be read back from what is kept.
    const name = async (value: string) => (await sha256(key + value.toLowerCase())).slice(0, 20);
    const [network, address] = await Promise.all([name(`ip:${ip}`), name(email)]);
    for (let attempt = 0; attempt < 3; attempt++) {
        const now = Date.now();
        const stored = await ctx.kv.getVersioned<Record<string, number[]>>(LIMITS);
        const recent = Object.entries(stored?.value ?? {})
            .map(([id, times]) => [id, times.filter((at) => at > now - DAY_MS)] as const)
            .filter(([, times]) => times.length > 0);
        const { [network]: here = [], [address]: before = [], ...others } = Object.fromEntries(recent);
        if (ip && here.filter((at) => at > now - DAY_MS / 24).length >= PER_NETWORK) return "busy";
        if (before.length >= PER_ADDRESS) return "sent";
        const kept = Object.entries(others).slice(-MOST_KEPT);
        const next = { ...Object.fromEntries(kept), ...(ip ? { [network]: [...here, now].slice(-PER_NETWORK) } : {}), [address]: [...before, now] };
        if ((await ctx.kv.compareAndSet(LIMITS, stored?.revision ?? null, next)).applied) return null;
    }
    return "busy";
}

// ---------------------------------------------------------------------------
// The link
// ---------------------------------------------------------------------------

const KEY = "state:sign-up-key";
const LINK_DAYS = 7;

interface Claim {
    email: string;
    lists: string[];
    until: number;
}

async function signingKey(ctx: PluginContext): Promise<string> {
    const known = await ctx.kv.get<string>(KEY);
    if (known) return known;
    // Of two visitors at the same moment only one makes the key.
    await ctx.kv.compareAndSet(KEY, null, crypto.randomUUID() + crypto.randomUUID());
    return (await ctx.kv.getVersioned<string>(KEY))?.value ?? "";
}

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decode = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);
const hmac = async (ctx: PluginContext) => crypto.subtle.importKey("raw", utf8(await signingKey(ctx)), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

async function sign(ctx: PluginContext, claim: Claim): Promise<string> {
    const body = encode(utf8(JSON.stringify(claim)));
    return `${body}.${encode(new Uint8Array(await crypto.subtle.sign("HMAC", await hmac(ctx), utf8(body))))}`;
}

/** What a link says, or null when it is too old or not one of ours. */
async function read(ctx: PluginContext, token: string): Promise<Claim | null> {
    try {
        const [body, signature] = token.split(".");
        if (!(await crypto.subtle.verify("HMAC", await hmac(ctx), decode(signature), utf8(body)))) return null;
        const claim = JSON.parse(new TextDecoder().decode(decode(body))) as Claim;
        return claim.until > Date.now() ? claim : null;
    } catch {
        return null;
    }
}
