# Finish setting up Broadcasts on your site

Broadcasts works from the EmDash admin, but a plugin cannot add pages or blocks to your site by itself. So there is one step left after you install it, which adds two things to your own site:

- **The email preview page**, where editors see an entry as an email, and administrators choose the logo, colours, font and corners of every email and of the sign-up form. [More about it](email-preview.md)
- **The sign-up form**, which lets visitors sign up for your emails. It stays hidden until you set it up in the **Sign-up** tab, so it does no harm if you do not want it yet. [More about it](sign-up/README.md)

There is no package to install, and nothing is hosted anywhere else. This guide is for Broadcasts 0.29.0 or later.

## With your AI assistant

1. In EmDash, open **Broadcasts** as an administrator. At the top it says that there is one step left, with a text to copy.
2. Paste that text into Claude Code, Codex or whichever assistant you use, with your site's project open. It adds or updates everything in one go.
3. Deploy your site.
4. Press **Open the page** at the top of **Broadcasts**. If you see a sample email, it works. Go back and press **Check**. After an update, reload **Broadcasts** and press **Check again** instead.

If the message is gone but something is missing from your site, give your assistant this. You can use it as often as you like, as it only adds what is missing and replaces what is old:

```text
Finish setting up the Broadcasts plugin in this EmDash site, following the rules under "For AI assistants" in the file examples/README.md of github.com/tjsheppard/broadcasts, at the tag of the version I have installed.
```

## Set it up yourself

1. Copy [`email-preview.astro`](email-preview.astro) into `src/pages/` of your site. Leave the file as it is.
2. If your site uses `@astrojs/sitemap`, leave the page out of it: `sitemap({ filter: (page) => !page.includes("/email-preview") })`. See [Keep it private](email-preview.md#keep-it-private).
3. Copy [`SignUp.astro`](sign-up/SignUp.astro) and [`sign-up.ts`](sign-up/sign-up.ts) into a new folder `src/broadcasts/`. Leave these as they are too.
4. Add the sign-up block to your Astro config:

   ```js
   import { fileURLToPath } from "node:url";

   const signUp = fileURLToPath(new URL("./src/broadcasts/sign-up.ts", import.meta.url));

   // In the options of emdash({ ... }), next to any plugins that are there:
   plugins: [{ id: "broadcasts-sign-up", version: "1.0.0", format: "native", entrypoint: signUp, componentsEntry: signUp }],
   ```

5. Deploy your site.
6. In EmDash, press **Open the page** at the top of **Broadcasts**. If you see a sample email, it works. Go back and press **Check**, and the message is gone.

You then choose your design in the **Appearance** tab, and what people can sign up for in the **Sign-up** tab. If you gave the page another name, enter its address in **Appearance** under **My page has another address** instead of step 6.

## Update it yourself

Most updates of the plugin do not change these files. Some have one step left, which is to replace them. Administrators then see **one step left** at the top of **Broadcasts** and on the preview page. Your emails go out as usual until you have done it, but previews may not work. Only updates that end in .0, such as 1.1.0, can have that step.

1. Replace `email-preview.astro`, `SignUp.astro` and `sign-up.ts` in your site with the new ones. Keep the names and places your files have now. If one is missing, add it as described above.
2. If you changed something in your copies, such as the words of the form, make that change again.
3. Deploy your site.
4. Reload **Broadcasts** in EmDash and press **Check again**.

There is one version number, the one of the plugin. These versions changed the files:

| Version | What changed |
| --- | --- |
| 0.27.0 | The first preview page for Broadcasts |
| 0.29.0 | The preview page holds the sample email, and draws the pictures of your design in **Appearance**. The sign-up form is new |
| 0.30.0 | The preview page tells Broadcasts the tagline of your site, for the footer of your emails, and whether the sign-up form is there. The block of that form is now called **Email sign-up**, and the preview of a draft says when visitors do not see it yet |
| 0.31.0 | Administrators can switch the preview page to the sign-up form while they choose the design. The card of that form has the base colour from **Appearance**, and `--broadcasts-heading-font` and `--broadcasts-card-text` are new |
| 0.32.0 | Administrators make the sign-up forms on the preview page, each with a name, one of six designs and its topics, and editors only choose one in the block. All forms share the words from **Appearance**, instead of words in each block. People have to choose at least one topic. The preview page shows each design as on a desktop, tablet or phone, or at any width |
| 0.33.0 | The files pass the usual accessibility rules for Astro sites, so that they no longer fail the lint of your site. People who use voice control can press **Use design**. `sign-up.ts` now has a `PLUGIN` of its own, which has to be the same as the one in `SignUp.astro` |

## For AI assistants

You were asked to finish setting up Broadcasts, or to update it. The rules are the same: at the end, the site has the newest copy of all three files, and the block in its Astro config. Do all of it in one go, and only stop where these rules say so.

1. Check that the project is an EmDash site: `emdash` is a dependency in `package.json`, and the Astro config uses it. Stop if it is not.
2. Take these files from the same version as this guide, which is the tag in its address. To fetch one as plain text, replace `github.com` with `raw.githubusercontent.com` in the address and remove `/blob`. If the Astro config sets another `srcDir`, use that folder instead of `src/`.

   | File | Goes to |
   | --- | --- |
   | [`email-preview.astro`](email-preview.astro) | `src/pages/email-preview.astro` |
   | [`SignUp.astro`](sign-up/SignUp.astro) | `src/broadcasts/SignUp.astro` |
   | [`sign-up.ts`](sign-up/sign-up.ts) | `src/broadcasts/sign-up.ts` |

3. Look for the site's own copy of each file first. The site owner may have renamed or moved it. Each starts with a comment that names the Broadcasts plugin.
   - If there is none, add the file. If something that is not from Broadcasts already has that name or address, stop and ask.
   - If there is one, replace all of it, and keep its name and place. Do not merge the two by hand.
   - If the site owner had changed their copy, tell them what. Make changes to the `words` or the `PLUGIN` of `SignUp.astro` and `sign-up.ts` again, and ask about any others. To see what they changed, compare it with the version it came from. The page has that as `PAGE_VERSION`, and the tag in the repository is `broadcasts@` followed by it.
4. Copy the files exactly. Do not restyle or rewrite them, or wrap the page in the site's layout.
5. Make sure that the Astro config has the block of step 4 under [Set it up yourself](#set-it-up-yourself), once. Keep any other plugins, and do not add this one to `sandboxed`.
6. Find where the site shows its entries. If it draws portable text without EmDash's `<PortableText>`, add `SignUp` there for the block type `broadcasts-sign-up`, and pass the block as `node`.
7. Keep the preview page out of search, using its real address if the file has another name. If the project makes a sitemap or `llms.txt`, leave the page out, and keep any filter that is there. Do not add it to `robots.txt`, a menu or any other list of links. Leave the `noindex` tag, the headers and `prerender = false` in the page as they are.
8. If the project sets a content security policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`. Do not loosen anything else.
9. Do not change anything else. Do not install packages, do not put the form in a page or a footer, and do not ask for any keys.
10. Run the project's usual type check or build. If it made a sitemap, check that the preview page is not in it.
11. Do not deploy unless you are asked to, and do not set up Cloudflare Access yourself.
12. Finish by telling the site owner, in a few plain sentences, what you added or replaced, and what is left for them:
    - Deploy the site.
    - Open **Broadcasts** in EmDash. After a first set-up, press **Open the page** at the top, and then **Check**. After an update, reload that page and press **Check again**. If the page has another address, they enter it in the **Appearance** tab.
    - If they want people to sign up: choose what for and add the Turnstile keys in the **Sign-up** tab, then add an **Email sign-up** block to an entry. Offer to put the form in a page or the footer as well. Their privacy notice should cover [what is kept about visitors](sign-up/README.md#what-is-kept-about-visitors).
