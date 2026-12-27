# Set up the email preview page

This adds one page to your own EmDash site. On it, editors see an entry as an email before it is sent, on desktop and mobile, in light and dark mode. Administrators can also try out brand colours and fonts there.

The page is optional. It needs version 0.8.0 or later of the Resend Broadcasts plugin. There is no package to install, and no account or key to add. Nothing is hosted anywhere else.

## Steps

1. Copy [`email-preview.astro`](./email-preview.astro) into your site's `src/pages/` folder. Leave the file as it is.
2. Deploy your site.
3. In the EmDash admin, open **Broadcasts → Appearance**, enter `/email-preview` under **Email preview page** and save.

**Preview email** now shows in the **Send as broadcast** panel of every entry, and **Preview your brand** in **Appearance**.

To use another address, rename the file and enter that address instead. To turn previews off, clear the setting.

## For AI assistants

If you were asked to set this page up, follow these rules:

1. Check that the project is an EmDash site: `emdash` is a dependency in `package.json`, and the Astro config uses it. Stop if it is not.
2. Find the pages folder. It is `src/pages/`, unless the Astro config sets another `srcDir`.
3. If `email-preview.astro`, or another page with the address `/email-preview`, is already there, stop and ask.
4. Copy [`email-preview.astro`](./email-preview.astro) from the same version as this guide. Copy it exactly. Do not restyle it, rewrite it, or wrap it in the site's layout. To fetch it as plain text, replace `github.com` with `raw.githubusercontent.com` in the address and remove `/blob`.
5. Do not change anything else. Do not install packages or edit the Astro config.
6. Run the project's usual type check or build.
7. Do not deploy unless you are asked to.
8. Finish by telling the site owner to deploy, and then to enter `/email-preview` in **Broadcasts → Appearance**. You cannot do that part for them.

## Who can see it

The page itself holds no content. It asks the plugin for the email, using the reader's own EmDash login:

- Someone who is not signed in sees only a message asking them to sign in.
- Editors and administrators can preview entries. Only administrators can preview the brand.
- The email never leaves your site.

## If something is wrong

- **Page not found.** The site has not been deployed since the file was added, or the address in **Appearance** does not match the name of the file. If your site adds a language to every address, enter the path with the language.
- **"Sign in to EmDash", although you are signed in.** The page has to be on the same address as the admin. If your admin has an address of its own, the page must be available there too.
- **The email has no styling, or no email appears.** Your site may send a strict content security policy. The preview needs inline styles, and pictures from the addresses your emails use. Relax the policy for this page only.
