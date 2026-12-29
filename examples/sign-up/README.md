# The sign-up form

This is a form on your own EmDash site, so that visitors can sign up for the emails you send with the Broadcasts plugin. Editors add it to an entry like any other block, and you can put it in a page of your own, such as the home page or the footer. There is no package to install, and nothing is hosted anywhere else.

Someone who signs up gets an email with a link first, and only joins once they press **Confirm subscription** on your site. So nobody can sign up someone else, and a typo adds nobody.

## Set it up

First, your site needs the form. [Finish setting up Broadcasts on your site](../README.md) adds it, together with the email preview page. The **Sign-up** tab says whether your site has it.

Then, in the EmDash admin:

1. Open **Broadcasts → Collections**. Choose a default segment and topic for each collection that people can sign up for.
2. Open **Broadcasts → Sign-up**, tick those collections and add a link to your privacy notice.
3. Under **Protection from bots**, press **Create a widget**. In Cloudflare, enter a name and the domain of your site, keep the mode on **Managed**, and copy the two keys into EmDash. This is Cloudflare Turnstile. It is free, also when your site is not on Cloudflare.
4. Open **Broadcasts → Appearance → Open appearance** and switch to **Sign-up form**. There is one form to begin with, called Default. Choose its design and topics, and [add others](#the-forms) if you need them.
5. In an entry, type `/`, choose **Email sign-up**, then a form. Publish the entry, then sign up with your own address to try it.

Visitors do not see the form until steps 1 to 3 are done. The top of the **Sign-up** tab says what is missing, and the preview of a draft shows a note where the form goes. A change there can take a minute to show on your site.

## The forms

An administrator makes the forms, and editors choose one by its name in the block. Editors cannot change the design or the topics.

In **Open appearance**, under **Sign-up form**, each form has:

- **A name**, which only editors see. You can change it at any time.
- **A design**, one of [six](#how-it-looks). Press **Use** above a preview, or choose it in the list.
- **Topics**, which are [what people can choose](#what-people-can-choose) on that form.

Entries only keep which form they have. So when you change a form, it also changes in every entry that has it, without publishing those again. The default form cannot be deleted. If you delete another one, its entries show the default form instead.

Entries from before version 0.32.0 keep the design they had, and offer every topic. To give one of them a form, edit its block and choose one.

## Put it in a page of your own

```astro
---
import SignUp from "../broadcasts/SignUp.astro";
---
<SignUp />
```

This is the default form. For another one, add `form` with the name you first saved it with, in lower case and with hyphens: `<SignUp form="summer-events" />` for Summer events. That stays the same when you rename the form.

To give it another design here, add `layout` with one of the [designs](#how-it-looks), such as `<SignUp form="summer-events" layout="side" />`. With only a `layout`, it offers every topic. The words are those from **Appearance**. For other words in this one place, such as in another language, add `heading`, `text` or `button`.

## The words

An administrator writes the heading, text and button once, in **Broadcasts → Appearance → Open appearance**, under **Sign-up form**. Every form on your site then has them, so there is nothing to write in the block. An empty heading or text is left out. The two details are only in **Side by side with details**.

Blocks from before version 0.32.0 had words of their own. Those are not used any more.

## What people can choose

People see the name of the topic, not of the collection. That is what they join, and the name they see again when they unsubscribe. So a collection called Posts can be Blog on the form. To change the name, rename the topic in Resend. It can take ten minutes to show, or press **Reload from Resend** in the **Collections** tab.

You tick the topics of each form, from those you offer in the **Sign-up** tab:

- **One topic**: the form says which one, such as "You are signing up for Blog.", and there is nothing to tick.
- **More than one**: people tick one or more of these. None is ticked to begin with, and the button is off until they tick one.

The default form has every topic until you change its topics, also those you offer later. Any other form keeps the ones you ticked. Collections with the same topic are one choice.

You can only tick topics once the top of the **Sign-up** tab says that nothing is missing. If you stop offering a topic there, it disappears from the forms. A form with no other topic is hidden, and the preview of a draft says so.

Someone new gets only what they tick. Someone who is already a subscriber keeps what they had. Someone who had unsubscribed from everything gets only what they tick now, as every other topic is turned off for them. Every broadcast needs a topic, so it only goes to people who want that topic.

## How it looks

You choose one of these for each form. **Open appearance** shows all of them at any width, with your colours:

| Design | `layout` | Background |
| --- | --- | --- |
| Simple stacked | `inline` | The page |
| Simple side by side | `side` | The page |
| Side by side on accent colour | `brand` | Accent colour |
| Centred card | `centered` | Dark base colour, with a glow of the accent colour |
| Side by side card | `card` | Dark base colour, with a glow of the accent colour |
| Side by side with details | `details` | Base colour, light on a light page and dark on a dark one |

The fonts and text size are always those of your website, and the corners come from **Appearance**. Where there is not enough room for two columns, such as on a phone or in a narrow article, they are below each other. Blocks from before version 0.32.0 keep working: **Inline** is now **Simple stacked**, and **Card** is **Side by side card**.

It is in light or dark mode when the page around it is. The heading is an `h2`, so it has the font your site gives those. If your site only gives headings their font through a class, set `--broadcasts-heading-font`. To make the form look different from your emails, set any of these in the CSS of your site:

| Variable | What it changes |
| --- | --- |
| `--broadcasts-heading-font` | The font of the headings |
| `--broadcasts-button` | The background of the button, and of the box on the accent colour |
| `--broadcasts-button-text` | The text of the button, and of the box on the accent colour |
| `--broadcasts-radius` | The corners of the button, the field and the box |
| `--broadcasts-card` | The background of the two cards and the design with details. The text then has the colour of the page |
| `--broadcasts-card-text` | The text on that background |

```css
broadcasts-sign-up {
	--broadcasts-button: #0f766e;
	--broadcasts-button-text: #ffffff;
}
```

Check that the text of the button and the card is easy to read on its background, in dark mode too, as Broadcasts only does that for its own colours.

All other words of the form, such as the messages, are together at the top of `SignUp.astro`, so you can translate them there. The confirmation email is in English.

## What is kept about visitors

- The email address goes to your email service, and only after the person confirms. Until then it is only in the email with the link, which works for 7 days.
- To stop abuse, one address can get 3 links a day, and one network can send 40 sign-ups an hour. For that, Broadcasts keeps a code of the address and of the network's IP address for a day at most, or until the next sign-up after that. Neither can be read back from it.
- Someone who unsubscribes stays in Resend as a contact, in the same segment, with what they no longer want. That record is what keeps them from getting emails again, such as after you import a list. If someone asks you to delete their details, delete the contact in Resend. Their address is then not known as unsubscribed any more either.
- Resend does not count someone who turns off every topic as unsubscribed from everything. That is why Broadcasts does not send without a topic once your account has one.
- Cloudflare Turnstile looks at the visitor's browser and IP address. It only loads once someone starts to use the form.

Say so in your privacy notice. This is not legal advice.

## If something is wrong

- **There is no form.** Check the top of the **Sign-up** tab, and wait a minute. If all is set there, open the page's console in the browser. An error 404 means that `PLUGIN` at the top of `SignUp.astro` is not the ID of your plugin. Change it there and in `sign-up.ts`. That is the part after `/plugins/` in the address of the **Broadcasts** page in your admin. It only differs when you did not install the plugin from the registry.
- **"We could not check that you are a person".** The domain of your site has to be in the Turnstile widget. Add `localhost` as well to try the form on your own computer.
- **"Something went wrong" on every try, and the browser's console says 403.** EmDash does not know the address of your site, which can happen on a Node server. Set `EMDASH_SITE_URL` to it, such as `https://example.com`, and restart.
- **The browser blocks it.** If your site sends a content security policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`.
- **Your admin is behind Cloudflare Access.** If that covers all of `/_emdash`, visitors cannot sign up. Leave out the path `/_emdash/api/plugins/<id>/sign-up` and everything below it.
- **The block does not show on the site.** The site has to show the entry with EmDash's `<PortableText>`. If it passes its own `components`, that is fine, as long as they do not replace `broadcasts-sign-up`.
- **The limit for a network does nothing.** Outside Cloudflare, EmDash has to know which header holds the visitor's IP address. See `trustedProxyHeaders` in its documentation. The other limits still work.

## Remove it

Take the block out of your entries, then remove the block from your Astro config and the folder `src/broadcasts/`. To only stop sign-ups for now, untick all collections in the **Sign-up** tab.
