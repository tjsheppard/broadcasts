# Add the sign-up form to your site

This adds a form to your own EmDash site, so that visitors can sign up for the emails you send with the Broadcasts plugin, version 0.29.0 or later. Editors add it to an entry like any other block, and you can put it in a page of your own, such as the home page or the footer. There is no package to install, and nothing is hosted anywhere else.

Someone who signs up gets an email with a link first, and only joins once they press **Confirm subscription** on your site. So nobody can sign up someone else, and a typo adds nobody.

## Steps

1. In the EmDash admin, open **Broadcasts → Collections**. Choose a default segment and topic for each collection that people can sign up for.
2. Open **Broadcasts → Sign-up**, tick those collections and add a link to your privacy notice.
3. Under **Protection from bots**, press **Create a widget**. In Cloudflare, enter a name and the domain of your site, keep the mode on **Managed**, and copy the two keys into EmDash. This is Cloudflare Turnstile. It is free, also when your site is not on Cloudflare.
4. Copy [`SignUp.astro`](./SignUp.astro) and [`sign-up.ts`](./sign-up.ts) into a new folder `src/broadcasts/` of your site. Leave the files as they are.
5. Add the block to your Astro config:

   ```js
   import { fileURLToPath } from "node:url";

   const signUp = fileURLToPath(new URL("./src/broadcasts/sign-up.ts", import.meta.url));

   // In the options of emdash({ ... }), next to any plugins that are there:
   plugins: [{ id: "broadcasts-sign-up", version: "1.0.0", format: "native", entrypoint: signUp, componentsEntry: signUp }],
   ```

6. Deploy your site.
7. In an entry, type `/` and choose **Newsletter sign-up**. Publish it, then sign up with your own address to try it.

The form stays hidden until steps 1 to 3 are done. The first line of the **Sign-up** tab says what is missing. A change there can take a minute to show on your site.

## Put it in a page of your own

```astro
---
import SignUp from "../broadcasts/SignUp.astro";
---
<SignUp layout="card" heading="Get our newsletter" text="News and events, about once a month." button="Sign up" />
```

All four are optional. `layout` is `inline`, which sits in the text, or `card`, which is a box as wide as what it is in. A wide card has the heading on the left and the form on the right.

## What people can choose

With one collection there is only a field for the email address. With more than one, people tick what they want. They see the name of the collection as it is in EmDash.

Someone new gets only what they tick. Someone who is already a subscriber keeps what they had. Someone who had unsubscribed from everything gets only what they tick now, as every other topic is turned off for them. A broadcast that you send without a topic goes to everyone in its segment, so choose a topic for each broadcast.

## How it looks

The form takes the font, text size and colours of the page it is on, in light and dark mode. The button has the accent colour and the corners you chose in **Appearance**. To make it look different from your emails, set any of these in the CSS of your site:

| Variable | What it changes |
| --- | --- |
| `--broadcasts-button` | The background of the button |
| `--broadcasts-button-text` | The text of the button |
| `--broadcasts-radius` | The corners of the button, the field and the card |
| `--broadcasts-card` | The background of the card |

```css
broadcasts-sign-up {
	--broadcasts-button: #0f766e;
	--broadcasts-button-text: #ffffff;
}
```

Check that the text of the button is easy to read on its background, as Broadcasts only does that for its own colours.

The words of the form are together at the top of `SignUp.astro`, so you can translate them there. The confirmation email is in English.

## What is kept about visitors

- The email address goes to your email service, and only after the person confirms. Until then it is only in the email with the link, which works for 7 days.
- To stop abuse, one address can get 3 links a day, and one network can send 40 sign-ups an hour. For that, Broadcasts keeps a code of the address and of the network's IP address for a day at most, or until the next sign-up after that. Neither can be read back from it.
- Cloudflare Turnstile looks at the visitor's browser and IP address. It only loads once someone starts to use the form.

Say so in your privacy notice. This is not legal advice.

## If something is wrong

- **There is no form.** Check the first line of the **Sign-up** tab, and wait a minute. If all is set there, open the page's console in the browser. An error 404 means that `PLUGIN` at the top of `SignUp.astro` is not the ID of your plugin. That is the part after `/plugins/` in the address of the **Broadcasts** page in your admin. It only differs when you did not install the plugin from the registry.
- **"We could not check that you are a person".** The domain of your site has to be in the Turnstile widget. Add `localhost` as well to try the form on your own computer.
- **The browser blocks it.** If your site sends a content security policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`.
- **Your admin is behind Cloudflare Access.** If that covers all of `/_emdash`, visitors cannot sign up. Leave out the path `/_emdash/api/plugins/<id>/sign-up` and everything below it.
- **The block does not show on the site.** The site has to show the entry with EmDash's `<PortableText>`. If it passes its own `components`, that is fine, as long as they do not replace `broadcasts-sign-up`.
- **The limit for a network does nothing.** Outside Cloudflare, EmDash has to know which header holds the visitor's IP address. See `trustedProxyHeaders` in its documentation. The other limits still work.

## Remove it

Take the block out of your entries, then remove the line from your Astro config and the folder `src/broadcasts/`. To only stop sign-ups for now, untick all collections in the **Sign-up** tab.

## For AI assistants

If you were asked to add the form, follow these rules:

1. Check that the project is an EmDash site: `emdash` is a dependency in `package.json`, and the Astro config uses it. Stop if it is not.
2. If `src/broadcasts/`, or a plugin with the ID `broadcasts-sign-up`, is already there, stop and ask whether to update it. If the Astro config sets another `srcDir`, use that folder instead of `src/`.
3. Copy [`SignUp.astro`](./SignUp.astro) and [`sign-up.ts`](./sign-up.ts) from the same version as this guide into `src/broadcasts/`. Copy them exactly. Do not restyle or rewrite them. To fetch them as plain text, replace `github.com` with `raw.githubusercontent.com` in the address and remove `/blob`.
4. Add the lines of step 5 above to the Astro config. Keep any plugins that are in `plugins`, and do not add this one to `sandboxed`.
5. Find where the site shows its entries. If it draws portable text without EmDash's `<PortableText>`, add `SignUp` there for the block type `broadcasts-sign-up`, and pass the block as `node`.
6. If the project sets a content security policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`. Do not loosen anything else.
7. Do not add the form to a page or a footer unless you are asked to. Do not install packages, and do not ask for the Turnstile keys, as the site owner enters them in EmDash.
8. Run the project's usual type check or build.
9. Do not deploy unless you are asked to.
10. Finish by telling the site owner to deploy, to do steps 1 to 3 above if they have not, and to try the form with their own address. Offer to put the form in a page as well, and mention that their privacy notice should cover [what is kept about visitors](#what-is-kept-about-visitors).

If you were asked to update the form, replace both files with the ones from the same version as this guide. If the site owner had changed the words, or `PLUGIN`, make those changes again and tell them. Then follow rules 8 and 9.
