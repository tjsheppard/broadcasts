# Set up the email preview page

This adds one page to your own EmDash site. On it, editors see an entry as an email before it is sent, on desktop and mobile, in light and dark mode. It is also where administrators set how every email looks: the logo and icon from the media library, colours, font and corners. A button with your own email address on it sends you what is on the page, so you can compare it with your inbox.

Without the page, emails still go out, but there are no previews and the look cannot be changed. This page needs version 0.15.0 or later of the Resend Broadcasts plugin. There is no package to install, and no account or key to add. Nothing is hosted anywhere else.

## Steps

1. Copy [`email-preview.astro`](./email-preview.astro) into your site's `src/pages/` folder. Leave the file as it is.
2. If your site uses `@astrojs/sitemap`, leave the page out of it. See [Keep it private](#keep-it-private).
3. Deploy your site.
4. In the EmDash admin, open **Resend Broadcasts → Appearance**, check that the path is `/email-preview` and select **Turn on**.

**Preview and test** now shows in the **Send as broadcast** panel of every entry, and **Open appearance** in the **Appearance** tab. Both open the page in a new tab, and **Back to EmDash** at the top of the page closes it again. If your browser does not allow that, it opens the entry or the settings instead.

To use another address, rename the file and enter that address instead. To turn the page off, clear its address in **Appearance**. Your emails keep the look you saved.

## Keep it private

The page shows nothing without an EmDash login, so no email can end up in a search engine. It also asks search engines not to list or store it, both in the page and in an `X-Robots-Tag` header. Three things are up to your site:

- **Sitemap.** `@astrojs/sitemap` adds every page on its own. Leave this one out in your Astro config: `sitemap({ filter: (page) => !page.includes("/email-preview") })`. If you already have a filter, add the condition to it. EmDash's own `sitemap.xml` only lists your content, so it needs nothing.
- **Links.** Do not link to the page from a menu, your site or an `llms.txt` file. Editors reach it from EmDash.
- **`robots.txt`.** Do not add the page there. Anyone can read that file, so it would give the address away. A search engine that may not open the page also never sees that it should not be listed.

### Optional: put it behind Cloudflare Access

If your domain is on Cloudflare, Access can ask for a login before the page even loads:

1. In the Cloudflare dashboard, go to **Zero Trust → Access controls → Applications** and select **Create new application**, then **Self-hosted and private**.
2. Select **Add public hostname**. Choose the domain you open the EmDash admin on, and enter `email-preview` as the path.
3. Under **Access policies**, add an **Allow** policy with the email addresses of your editors. Everyone else is refused.
4. Select **Create**, then open the page in a private window. Cloudflare should ask you to log in.

Access only guards the addresses you add. If the site also answers on a `workers.dev` address, add that one too or turn it off. Editors still need to be signed in to EmDash as well.

## Update the page

Most updates of the plugin are done once you install them in EmDash. Some have one step left, which is to replace this page with a new copy. Administrators then see **One step left** in **Resend Broadcasts** and on the page itself. Everything keeps working until you have done it. Only updates that end in .0, such as 0.21.0, can have that step.

There is one version number, the one of the plugin. EmDash shows it on its plugins page, with any newer version. The preview page only says something when an update has a step left: administrators see a message above the sample email.

1. Replace your copy with the new [`email-preview.astro`](./email-preview.astro). Keep the name your file has now.
2. If your site uses `@astrojs/sitemap`, check that the page is left out of it. See [Keep it private](#keep-it-private).
3. Deploy your site.
4. Open the page once from **Preview and test** or **Open appearance**. The plugin then knows that the step is done, and the message is gone.

If you changed something in your copy, make that change again in the new one.

These are the updates that had this step:

| Version | What changed on the page |
| --- | --- |
| [0.8.0](https://github.com/tjsheppard/resend-broadcasts/blob/resend-broadcasts%400.8.0/examples/email-preview.astro) | The page |
| 0.9.0 | A cleaner design, a sample next to every brand choice, and a message when there is a newer version of the page |
| 0.12.0 | Choosing the logo and icon from the media library, and a button that saves the brand choices |
| 0.14.0 | A button that sends the email on the page to your own address |
| 0.15.0 | A field for the footer message, and media folders when you choose a logo or icon. The look of your emails is only set on this page from now on |
| 0.16.0 | The version of the plugin in the corner, with links to its page and GitHub, and for reporting a problem |
| 0.18.0 | The buttons to save and to send yourself the email are at the top, always in sight, and a message says how it went |
| 0.18.1 | The switches for desktop, mobile, light and dark float above the email and stay in view as you scroll. The top of the page has the name of the plugin and says what the page is for |
| 0.20.0 | A way back to EmDash at the top, and a button that discards your changes when there are any. The name of the plugin moved to the corner, which now says whether the plugin and the page are up to date |
| 0.21.0 | One version number in the corner, which also says when an update has a step left |
| 0.22.0 | A new look that matches EmDash, with the plugin's new icon and a lime button for what to do next. A logo or icon can be any size, also as WebP, as emails use a small copy, and you choose whether they load it from your media library or from the plugin. The page also checks whether your site can make the pictures in entries smaller |
| 0.23.0 | The choice of where emails load your logo and icon from is now in the Advanced tab, and copies in your media library go in a Broadcasts folder. The footer message has moved to the Sending tab |
| 0.24.0 | EmDash notices that you have replaced the page without you opening it, and the corner has just the name of the plugin and its version |
| 0.26.0 | After a test email the send button counts down until you can send the next, and shows the time and date of the last one. The name and version are gone from the corner, and the preview of an entry has the picture an inbox puts beside the sender |

Older copies count from 1 instead: no number is 0.8.0, 2 is 0.9.0, 3 is 0.12.0 and 4 is 0.14.0. The plugin understands both, so a copy with a 4 in it does not need to be replaced.

## For AI assistants

If you were asked to update the page, follow these rules:

1. Find the site's copy. It is usually `src/pages/email-preview.astro`, but the site owner may have renamed it. It starts with a comment that names the Resend Broadcasts plugin. If there is no copy, stop and ask.
2. Compare it with the page of the version it came from. `PAGE_VERSION` in the file is that version of the plugin, and can be lower than the installed one. It can also be one of the older numbers explained under the table above. The tag in the repository is `resend-broadcasts@` followed by the plugin version. A difference in `PAGE_VERSION` itself, or in the comments about it, is not a change by the site owner. If you cannot tell which changes are the site owner's own, show them the differences and ask.
3. Replace the whole file with [`email-preview.astro`](./email-preview.astro) from the same version as this guide, and keep the name and place of the site's file. Do not merge the two by hand.
4. If the site owner had made changes of their own, list them and ask whether to make them again in the new file.
5. Follow rules 5 to 8 below.
6. Finish by telling the site owner to deploy, and then to reload **Resend Broadcasts** in EmDash and press **Check again**. If the message is still there, they open the preview page once from the **Appearance** tab.

If you were asked to set this page up, follow these rules:

1. Check that the project is an EmDash site: `emdash` is a dependency in `package.json`, and the Astro config uses it. Stop if it is not.
2. Find the pages folder. It is `src/pages/`, unless the Astro config sets another `srcDir`.
3. If `email-preview.astro`, or another page with the address `/email-preview`, is already there, stop and ask whether to update it.
4. Copy [`email-preview.astro`](./email-preview.astro) from the same version as this guide. Copy it exactly. Do not restyle it, rewrite it, or wrap it in the site's layout. To fetch it as plain text, replace `github.com` with `raw.githubusercontent.com` in the address and remove `/blob`.
5. Keep the page out of search, using its real address if the file has another name:
   - If the Astro config uses `@astrojs/sitemap`, add the page to its `filter` as shown in [Keep it private](#keep-it-private), and keep any filter that is there. If the project makes a sitemap or `llms.txt` in another way, leave the page out of that too.
   - Do not add the page to `robots.txt`, a menu or any other list of links.
   - Leave the `noindex` tag, the headers and `prerender = false` in the page as they are.
6. Do not change anything else. Do not install packages.
7. Run the project's usual type check or build. If it made a sitemap, check that the page is not in it.
8. Do not deploy unless you are asked to, and do not set up Cloudflare Access yourself.
9. Finish by telling the site owner to deploy, and then to turn the page on in **Resend Broadcasts → Appearance**, with the path `/email-preview`. Mention that the page can also go behind Cloudflare Access, with a link to [Keep it private](#keep-it-private). You cannot do those parts for them.

## Who can see it

The page itself holds no content. It asks the plugin for the email, using the reader's own EmDash login:

- Someone who is not signed in sees only a message asking them to sign in.
- Editors and administrators can preview entries. Only administrators can open the appearance and save changes to it. The pictures they choose from come from your media library, with the same login.
- The email only leaves your site when someone presses the send button, which sends it through your Resend account.

That button cannot be used to email other people, or by visitors:

- It needs the same EmDash login and rights as the preview, and other websites cannot press it for you.
- It only sends to the address of the EmDash account that is signed in. The page never says where to send, so changing the page or its requests does not help.
- Each person can send one email a minute, and 20 in 24 hours. The button counts down until the next one can go, and shows when the last one went. Broadcasts do not count.

## Your logo and icon

Choose a PNG, JPG or WebP of any size. The page makes a small PNG copy of it, and your emails load that copy. This has a few effects:

- A very large file does not slow down your emails, and old versions of Outlook, which do not show WebP, get a PNG.
- Deleting or replacing the original in your media library does not change your emails. To use a new version of a file, choose it again on this page.
- Copies stay when you change your logo or icon, as emails you have already sent still load them each time they are opened. **Resend Broadcasts → Appearance** shows the earlier ones, with how many broadcasts went out with each since version 0.22.0. Each copy is usually a few kilobytes, so there is nothing to clean up.
- The page tells you when a picture is too small to look sharp.

### Where emails load them from

An email does not contain its pictures. It loads them from your site each time it is opened, also years later. So a copy has to stay where it was when you sent the email. You choose that place in the **Advanced** tab of **Resend Broadcasts**:

| | Your media library (default) | This plugin |
| --- | --- | --- |
| Where the copy is | A file in the **Broadcasts** folder, with a name that starts with “Email logo” or “Email icon” | The plugin's own storage, not in your media library |
| If you remove the plugin or switch it off | Sent emails keep their logo and icon | Sent emails lose them, until the plugin is back with its data |
| If someone tidies the media library | Deleting that file breaks sent emails | Nothing happens |

- A change is for new emails only. Emails you have sent, and scheduled ones you have approved, keep loading from the place that was chosen then.
- With the media library, the preview page adds the copies when you save. That uses your own EmDash login, so the plugin needs no extra permission.
- If you switch to the media library and a copy is not there yet, emails load it from the plugin until you open the preview page once. **Advanced** says when that is so.
- **Advanced** also says when emails you have sent still need the plugin.

If you chose your logo and icon before version 0.22.0, opening the page once as an administrator makes their copies and adds them to your media library. Copies that version 0.22.0 added are moved into the **Broadcasts** folder then.

Inboxes load a copy without a login, from `/_emdash/api/media/file` or `/_emdash/api/plugins/resend-broadcasts/picture` on your site. EmDash allows that by itself. If you have put all of `/_emdash` behind Cloudflare Access or something similar, leave out both addresses. The pictures in your entries use the first one too.

## Pictures in your entries

Emails load these from your media library, so keep them there after sending. Deleting one breaks it in emails you have already sent.

A photo can be many times larger than an email needs. EmDash can make a smaller version of a picture when it is asked for one, but not on every site. When an administrator opens this page, it asks your site for a tiny version of one picture. If that works, your emails load JPG, PNG and WebP pictures at 1,200 pixels wide, twice the width of the email. WebP pictures become PNG, for old versions of Outlook. If it does not work, emails load the originals. **Appearance** in **Resend Broadcasts** says which of the two applies.

- GIF, SVG and AVIF pictures, and pictures from other sites, are not changed.
- On Cloudflare, EmDash uses Cloudflare Images. It takes files up to 20 MB, and the free plan makes 5,000 different versions a month. Beyond that, EmDash sends the original.
- If you have put your site behind Cloudflare Access or something similar, `/_image` has to be left out for this to work.

## If something is wrong

- **Page not found.** The site has not been deployed since the file was added, or the address in **Appearance** does not match the name of the file. If your site adds a language to every address, enter the path with the language.
- **"Sign in to EmDash", although you are signed in.** The page has to be on the same address as the admin. If your admin has an address of its own, the page must be available there too.
- **The email has no styling, or no email appears.** Your site may send a strict content security policy. The preview needs inline styles, and pictures from the addresses your emails use. Relax the policy for this page only.
