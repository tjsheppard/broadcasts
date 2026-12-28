import type { PluginContext } from "emdash/plugin";
import { http } from "./ctx.js";
import type { HttpLike } from "./providers/provider.js";
import type { Settings } from "./types.js";

/**
 * Some inboxes show a sender's logo beside their emails. The domain says which one with a BIMI record, and only counts when
 * its DMARC policy is enforced. Both are public DNS records, so the plugin can say whether a domain is set up, but not do it.
 */

/** Cloudflare's DNS over HTTPS. */
const DNS = "https://cloudflare-dns.com/dns-query";
const CHECKS = "state:domains";

export interface DomainCheck {
    domain: string;
    at: string;
    /** The DMARC policy that applies, or null without a DMARC record. */
    policy: string | null;
    /** Whether that policy is quarantine or reject for all email. */
    enforced: boolean;
    /** The address of the logo in the BIMI record. */
    logo?: string;
    /** Whether the record names a certificate, which Gmail asks for. */
    certificate?: boolean;
}

/** The domain of `news@example.com` or `Name <news@example.com>`, or null. */
export function domainOf(address: string): string | null {
    const domain = /@([a-z0-9-]+(?:\.[a-z0-9-]+)+)\s*>?\s*$/i.exec(address)?.[1];
    return domain ? domain.toLowerCase() : null;
}

/** The domains emails come from: the usual one, then those of collections with a sender of their own. */
export function senderDomains(settings: Settings): string[] {
    const addresses = [settings.fromAddress, ...settings.enabledCollections.map((slug) => settings.senders[slug]?.fromAddress ?? "")];
    return [...new Set(addresses.map(domainOf).filter((domain): domain is string => domain !== null))];
}

/** The domain someone registered, such as example.co.uk for news.example.co.uk. Its records cover the domains under it. */
export function registeredDomain(domain: string): string {
    const labels = domain.split(".");
    const [second, last] = labels.slice(-2);
    const shared = last.length === 2 && ["ac", "co", "com", "edu", "gov", "ltd", "me", "net", "nhs", "org", "plc", "sch"].includes(second);
    return labels.slice(shared ? -3 : -2).join(".");
}

/** The tags of the first record of a name that says it is of this kind. */
async function record(client: HttpLike, name: string, version: string): Promise<Record<string, string> | null> {
    const response = await client.fetch(`${DNS}?name=${encodeURIComponent(name)}&type=TXT`, { headers: { accept: "application/dns-json" } });
    const body = response.ok ? ((await response.json()) as { Status?: number; Answer?: Array<{ type: number; data: string }> }) : null;
    // 3 is a name that does not exist, which is an answer too.
    if (!body || (body.Status !== 0 && body.Status !== 3)) throw new Error("The domain could not be looked up.");
    for (const answer of body.Answer ?? []) {
        if (answer.type !== 16) continue;
        // A long record arrives in several quoted parts.
        const text = answer.data.replace(/"\s+"/g, "").replace(/^"|"$/g, "");
        const tags = Object.fromEntries(
            text.split(";").flatMap((tag) => {
                const at = tag.indexOf("=");
                return at > 0 ? [[tag.slice(0, at).trim().toLowerCase(), tag.slice(at + 1).trim()]] : [];
            }),
        );
        if (tags.v?.toUpperCase() === version) return tags;
    }
    return null;
}

export async function lookUp(client: HttpLike, domain: string): Promise<DomainCheck> {
    const parent = registeredDomain(domain);
    const own = await record(client, `_dmarc.${domain}`, "DMARC1");
    const dmarc = own ?? (parent === domain ? null : await record(client, `_dmarc.${parent}`, "DMARC1"));
    // A domain under another one follows its `sp` when it has no record of its own.
    const policy = ((own ? undefined : dmarc?.sp) ?? dmarc?.p)?.toLowerCase() ?? null;
    const enforced = (policy === "quarantine" || policy === "reject") && (dmarc?.pct ?? "100") === "100";
    const bimi =
        (await record(client, `default._bimi.${domain}`, "BIMI1")) ??
        (parent === domain ? null : await record(client, `default._bimi.${parent}`, "BIMI1"));
    const logo = bimi?.l && bimi.l.length <= 500 && /^https:\/\/[^\s"'<>]+$/i.test(bimi.l) ? bimi.l : undefined;
    return { domain, at: new Date().toISOString(), policy, enforced, ...(logo ? { logo, certificate: Boolean(bimi?.a) } : {}) };
}

export const domainChecks = async (ctx: PluginContext): Promise<DomainCheck[]> => (await ctx.kv.get<DomainCheck[]>(CHECKS)) ?? [];

export const forgetDomainChecks = (ctx: PluginContext) => ctx.kv.delete(CHECKS);

/** Looks a domain up and keeps the answer, so that showing it later asks nothing. */
export async function checkDomain(ctx: PluginContext, settings: Settings, domain: string): Promise<DomainCheck> {
    const check = await lookUp(http(ctx), domain);
    const others = (await domainChecks(ctx)).filter((item) => item.domain !== domain && senderDomains(settings).includes(item.domain));
    await ctx.kv.set(CHECKS, [...others, check]);
    return check;
}

/** What a check means for the person who reads it. */
export function describeCheck({ policy, enforced, logo, certificate }: DomainCheck): string {
    if (!enforced) {
        const found = policy === null ? "It has no DMARC record" : policy === "none" ? "Its DMARC policy is none" : "Its DMARC policy does not cover all email";
        return `Not ready. ${found}, and it has to be quarantine or reject for all email.`;
    }
    if (!logo) return "DMARC is ready. There is no BIMI record yet, so inboxes show no logo.";
    if (!certificate) return "Set up without a certificate. Some inboxes may show your logo, but Gmail needs a certificate.";
    return "Ready. Inboxes that support BIMI can show your logo, though each decides for itself.";
}
