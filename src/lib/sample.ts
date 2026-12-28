import type { PluginContext } from "emdash/plugin";
import type { EntryFields } from "./fields.js";
import { emailPictures } from "./pictures.js";
import { renderEmail, safeUrl, type RenderResult } from "./render.js";
import { effectiveSiteUrl } from "./settings.js";
import type { Settings } from "./types.js";

type Json = Record<string, unknown>;

const LINK = "https://example.com";
const LINK_DEF = [{ _key: "link", _type: "link", href: LINK }];

const span = (text: string, ...marks: string[]) => ({ _type: "span", text, marks });
const rich = (children: unknown[], extra: Json = {}): Json => ({
    _type: "block",
    style: "normal",
    markDefs: LINK_DEF,
    children,
    ...extra,
});
const text = (value: string, extra: Json = {}) => rich([span(value)], extra);
const heading = (value: string, style = "h2") => text(value, { style });
const bullet = (value: string, level = 1) => text(value, { listItem: "bullet", level });
const number = (value: string, level = 1, listStart = 1) =>
    text(value, { listItem: "number", level, listStart, listId: `n${level}-${listStart}` });

/** PNGs, because every email client shows them. Their labels say what the reader should see. */
const picture = (label: string, width: number, height: number) => ({
    asset: { url: `https://placehold.co/${width}x${height}/94a3b8/ffffff/png?text=${encodeURIComponent(label)}` },
    alt: label,
    width,
    height,
});
const image = (label: string, width: number, height: number, extra: Json = {}): Json => ({
    _type: "image",
    ...picture(label, width, height),
    ...extra,
});

const cell = (value: string, extra: Json = {}) => ({ _type: "tableCell", content: [span(value)], ...extra });
const row = (...cells: unknown[]) => ({ _type: "tableRow", cells });

const WRAPPED =
    "This text sits beside the image on a computer and below it on most phones. It is long enough to run past the bottom of the picture, so you can check that the lines carry on underneath it at the full width of the email, with a clear gap between the words and the image all the way round. If the lines never return to the full width, or run into the picture, the email app is not handling it well.";

/**
 * One of everything the editor offers, so a single preview shows how each part looks in an inbox. It opens like a real
 * newsletter with whatever the branding changes, so that each choice shows on the first screen.
 */
export const SAMPLE_BODY: Json[] = [
    heading("Your next email starts here"),
    rich([
        span("This is how your subscribers will see your colours, font and corners. Links look like "),
        span("this one", "link"),
        span(", and buttons come in two styles."),
    ]),
    {
        _type: "buttons",
        buttons: [
            { text: "Main button", url: LINK },
            { text: "Outlined button", url: LINK, style: "outline" },
        ],
    },
    { _type: "file", url: `${LINK}/programme.pdf`, filename: "programme.pdf" },
    image("Full width", 1200, 400, { caption: "A full-width image with a caption" }),
    text("The rest of this email has one of everything you can add to an entry."),
    { _type: "break", style: "lineBreak" },

    rich([
        span("Text can be "),
        span("bold", "strong"),
        span(", "),
        span("italic", "em"),
        span(", "),
        span("underlined", "underline"),
        span(", "),
        span("struck through", "strike-through"),
        span(", "),
        span("code", "code"),
        span(" or "),
        span("a link", "link"),
        span(", with subscript as in H"),
        span("2", "subscript"),
        span("O and superscript as in m"),
        span("2", "superscript"),
        span("."),
    ]),

    heading("The largest heading", "h1"),
    heading("Headings and text"),
    heading("A smaller heading", "h3"),
    heading("Heading four", "h4"),
    heading("Heading five", "h5"),
    heading("Heading six, the smallest", "h6"),
    text("Body copy uses your base colour for text, and your accent colour for buttons and the lines under links."),
    text("This paragraph is centred.", { textAlign: "center" }),
    text("This paragraph is aligned right.", { textAlign: "right" }),

    heading("Lists"),
    bullet("First point"),
    bullet("Second point, with more beneath it"),
    bullet("An indented point", 2),
    bullet("Indented once more", 3),
    bullet("Third point"),
    number("Step one"),
    number("Step two"),
    number("An indented step", 2),
    text("This list starts at five:"),
    number("Step five", 1, 5),
    number("Step six", 1, 5),

    heading("Quotes"),
    text("A quote looks like this.", { style: "blockquote" }),
    text("It can run to a second paragraph.", { style: "blockquote" }),
    { _type: "pullquote", text: "A pull quote stands out from the text around it.", citation: "Someone worth quoting" },

    heading("Images"),
    image("Left", 480, 360, { alignment: "left", displayWidth: 160 }),
    text(WRAPPED),
    image("Right", 480, 360, { alignment: "right", displayWidth: 160 }),
    text(WRAPPED),
    image("Centred, with a link", 600, 300, { alignment: "center", displayWidth: 300, link: { href: LINK } }),
    image("Light mode", 1200, 300, {
        caption: "Reads “Dark mode” in apps that switch images in dark mode",
        darkVariant: picture("Dark mode", 1200, 300),
    }),
    { _type: "gallery", images: [1, 2, 3].map((n) => picture(`Gallery ${n}`, 600, 400)) },

    heading("Dividers"),
    text("A line, then dots, then a space:"),
    { _type: "break", style: "lineBreak" },
    { _type: "break", style: "dots" },
    { _type: "break", style: "space" },

    heading("Table"),
    {
        _type: "table",
        rows: [
            row(...["Event", "Date", "Price"].map((name) => cell(name, { isHeader: true }))),
            row(cell("Workshop", { rowspan: 2 }), cell("3 March"), cell("£20", { textAlign: "right" })),
            row(cell("10 March"), cell("£25", { textAlign: "right" })),
            row(cell("One cell across all three columns", { colspan: 3, textAlign: "center" })),
        ],
    },

    heading("Code"),
    { _type: "code", filename: "hello.js", code: 'function hello(name) {\n    return "Hello, " + name;\n}' },

    heading("Button"),
    { _type: "button", text: "A button on its own", url: LINK },

    heading("HTML"),
    {
        _type: "htmlBlock",
        html: `<p>This came from an <b>HTML block</b> with <a href="${LINK}">a link</a>, and uses the email's own styles.</p><ul><li>Lists</li><li>Tables, images and the rest work too</li></ul>`,
    },

    heading("Videos and embeds"),
    text("Email cannot play these, so each one becomes a link."),
    { _type: "video", asset: { url: `${LINK}/video.mp4` }, caption: "A video" },
    { _type: "embed", url: "https://vimeo.com/76979871", caption: "An embedded video" },
    { _type: "iframe", src: `${LINK}/map`, title: "An embedded page" },
    { _type: "tweet", id: "https://x.com/example/status/1" },

    heading("Columns and covers"),
    {
        _type: "columns",
        columns: [
            { content: [text("The first column comes first.")] },
            { content: [text("The second column sits beneath it.")] },
        ],
    },
    {
        _type: "cover",
        backgroundImage: picture("Cover image", 1200, 400).asset.url,
        content: [text("Text placed over a cover image appears below it.")],
    },
];

const SAMPLE_FIELDS: EntryFields = {
    title: "A sample email",
    excerpt: "A preview of your email design.",
    body: SAMPLE_BODY,
};

/** Renders a fixed sample post with the saved appearance settings. */
export function renderSample(ctx: PluginContext, settings: Settings): RenderResult {
    const siteUrl = effectiveSiteUrl(ctx);
    return renderEmail({
        subject: SAMPLE_FIELDS.title,
        preheader: SAMPLE_FIELDS.excerpt,
        fields: SAMPLE_FIELDS,
        entryUrl: siteUrl ? safeUrl("/", siteUrl) : null,
        siteUrl,
        siteName: ctx.site.name || "this site",
        // The sample is written in English whatever the site's language.
        locale: "en",
        // Nothing is lost when a test email outlives the plugin, so this can show a copy that is not in the media library yet.
        ...emailPictures(ctx, settings, siteUrl, true),
        senderAddress: settings.senderAddress,
        accentColor: settings.accentColor,
        font: settings.font,
        radius: settings.radius,
        baseColor: settings.baseColor,
        footerText: settings.footerText,
        unsubscribeUrl: settings.provider.unsubscribeUrl,
    });
}
