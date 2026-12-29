import type { PluginContext } from "emdash/plugin";
import type { EntryFields } from "./fields.js";
import { emailPictures } from "./pictures.js";
import { renderEmail, safeUrl, type RenderResult } from "./render.js";
import { effectiveSiteUrl, senderFor } from "./settings.js";
import type { Settings } from "./types.js";

/** In characters of JSON. The sample on the page is about 10,000. */
const MAX_SAMPLE = 40_000;

/**
 * Renders the sample email of the preview page with these settings. The page brings the text, as the plugin has little room.
 * That is only for administrators, who can put anything in an entry too, and it is only shown or sent to the person who asks.
 */
export const renderSample = (ctx: PluginContext, settings: Settings, sample: unknown): RenderResult =>
    renderOwn(ctx, settings, {
        title: "A sample email",
        excerpt: "A preview of your email design.",
        body: Array.isArray(sample) && JSON.stringify(sample).length <= MAX_SAMPLE ? sample : [],
    });

/** An email that is not about an entry, with the site's design. It comes from the sender of `collection`, if there is one. */
export function renderOwn(ctx: PluginContext, settings: Settings, { reason, collection, ...fields }: EntryFields & { reason?: string; collection?: string }): RenderResult {
    const { name, tagline } = senderFor(settings, collection);
    const siteUrl = effectiveSiteUrl(ctx);
    return renderEmail({
        subject: fields.title,
        preheader: fields.excerpt,
        fields,
        reason,
        entryUrl: siteUrl && !reason ? safeUrl("/", siteUrl) : null,
        hasWebPage: !reason,
        siteUrl,
        siteName: name,
        tagline,
        // Written in English whatever the site's language.
        locale: "en",
        // Nothing is lost when such an email outlives the plugin, so this can show a copy that is not in the media library yet.
        ...emailPictures(ctx, settings, siteUrl),
        senderAddress: settings.senderAddress,
        accentColor: settings.accentColor,
        font: settings.font,
        radius: settings.radius,
        baseColor: settings.baseColor,
        footerText: settings.footerText,
        unsubscribeUrl: settings.provider.unsubscribeUrl,
    });
}
