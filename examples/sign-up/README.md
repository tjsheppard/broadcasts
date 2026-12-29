# The sign-up form

This is a form on your own EmDash site, so that visitors can sign up for the emails you send with the Broadcasts plugin. Editors add it to an entry like any other block, and you can put it in a page of your own, such as the home page or the footer. There is no package to install, and nothing is hosted anywhere else.

Someone who signs up gets an email with a link first, and only joins once they press **Confirm subscription** on your site. So nobody can sign up someone else, and a typo adds nobody.

## Set it up

First, your site needs the form. [Finish setting up Broadcasts on your site](../README.md) adds it, together with the email preview page. The **Sign-up** tab says whether your site has it.

Then, in the EmDash admin:

1. Open **Broadcasts → Collections**. Choose a default segment and topic for each collection that people can sign up for.
2. Open **Broadcasts → Sign-up**, tick those collections and add a link to your privacy notice.
3. Under **Protection from bots**, press **Create a widget**. In Cloudflare, enter a name and the domain of your site, keep the mode on **Managed**, and copy the two keys into EmDash. This is Cloudflare Turnstile. It is free, also when your site is not on Cloudflare.
4. In an entry, type `/` and choose **Email sign-up**. Publish it, then sign up with your own address to try it.

Visitors do not see the form until steps 1 to 3 are done. The top of the **Sign-up** tab says what is missing, and the preview of a draft shows a note where the form goes. A change there can take a minute to show on your site.

## Put it in a page of your own

```astro
---
import SignUp from "../broadcasts/SignUp.astro";
---
<SignUp layout="card" heading="Get our emails" text="News and events, about once a month." button="Sign up" />
```

All four are optional. `layout` is `inline`, which sits in the text, or `card`, which is a box as wide as what it is in. A wide card has the heading on the left and the form on the right.

## What people can choose

People see the name of the topic, not of the collection. That is what they join, and the name they see again when they unsubscribe. So a collection called Posts can be Blog on the form. To change the name, rename the topic in Resend. It can take ten minutes to show, or press **Reload from Resend** in the **Collections** tab.

With one topic there is only a field for the email address, and the name is in the confirmation email. With more than one, people tick what they want. Collections with the same topic are one choice.

Someone new gets only what they tick. Someone who is already a subscriber keeps what they had. Someone who had unsubscribed from everything gets only what they tick now, as every other topic is turned off for them. A broadcast that you send without a topic goes to everyone in its segment, so choose a topic for each broadcast.

## How it looks

The form has the design you chose in **Appearance**, where you can see it next to your emails, and the fonts of your website:

| | In the text | As a card |
| --- | --- | --- |
| Fonts and text size | Your website | Your website |
| Background, text and border | Your website | Base colour |
| Button | Accent colour | Accent colour |
| Corners | Corner radius | Corner radius |

It is in light or dark mode when the page around it is. The heading is an `h2`, so it has the font your site gives those. If your site only gives headings their font through a class, set `--broadcasts-heading-font`. To make the form look different from your emails, set any of these in the CSS of your site:

| Variable | What it changes |
| --- | --- |
| `--broadcasts-heading-font` | The font of the headings |
| `--broadcasts-button` | The background of the button |
| `--broadcasts-button-text` | The text of the button |
| `--broadcasts-radius` | The corners of the button, the field and the card |
| `--broadcasts-card` | The background of the card. The text then has the colour of the page |
| `--broadcasts-card-text` | The text of the card |

```css
broadcasts-sign-up {
	--broadcasts-button: #0f766e;
	--broadcasts-button-text: #ffffff;
}
```

Check that the text of the button and the card is easy to read on its background, in dark mode too, as Broadcasts only does that for its own colours.

The words of the form are together at the top of `SignUp.astro`, so you can translate them there. The confirmation email is in English.

## What is kept about visitors

- The email address goes to your email service, and only after the person confirms. Until then it is only in the email with the link, which works for 7 days.
- To stop abuse, one address can get 3 links a day, and one network can send 40 sign-ups an hour. For that, Broadcasts keeps a code of the address and of the network's IP address for a day at most, or until the next sign-up after that. Neither can be read back from it.
- Cloudflare Turnstile looks at the visitor's browser and IP address. It only loads once someone starts to use the form.

Say so in your privacy notice. This is not legal advice.

## If something is wrong

- **There is no form.** Check the top of the **Sign-up** tab, and wait a minute. If all is set there, open the page's console in the browser. An error 404 means that `PLUGIN` at the top of `SignUp.astro` is not the ID of your plugin. That is the part after `/plugins/` in the address of the **Broadcasts** page in your admin. It only differs when you did not install the plugin from the registry.
- **"We could not check that you are a person".** The domain of your site has to be in the Turnstile widget. Add `localhost` as well to try the form on your own computer.
- **The browser blocks it.** If your site sends a content security policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`.
- **Your admin is behind Cloudflare Access.** If that covers all of `/_emdash`, visitors cannot sign up. Leave out the path `/_emdash/api/plugins/<id>/sign-up` and everything below it.
- **The block does not show on the site.** The site has to show the entry with EmDash's `<PortableText>`. If it passes its own `components`, that is fine, as long as they do not replace `broadcasts-sign-up`.
- **The limit for a network does nothing.** Outside Cloudflare, EmDash has to know which header holds the visitor's IP address. See `trustedProxyHeaders` in its documentation. The other limits still work.

## Remove it

Take the block out of your entries, then remove the block from your Astro config and the folder `src/broadcasts/`. To only stop sign-ups for now, untick all collections in the **Sign-up** tab.
