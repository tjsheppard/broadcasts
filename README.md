# Broadcasts

Email marketing for your entries: review each email, then send it on publish. Works with Resend. Not made by Resend.

This is a sandboxed plugin for [EmDash CMS](https://emdashcms.com). It emails an entry to a
[Resend](https://resend.com) segment when the entry publishes, but only after an editor has
reviewed and approved the exact email.

## Install

Needs EmDash 1.5.0 or later. Earlier versions allow a plugin too few calls per request to send a broadcast.

1. Your site has to be able to run sandboxed plugins. See EmDash's guide to the
   [plugin sandbox](https://docs.emdashcms.com/deployment/plugin-sandbox/). On Cloudflare, that needs the Workers Paid plan.
2. Set `EMDASH_ENCRYPTION_KEY` for your site, if it has none yet. EmDash encrypts your Resend API key with it, and cannot save
   the key without it. `npx emdash secrets generate` makes one, and EmDash's guide to
   [secrets](https://docs.emdashcms.com/deployment/secrets/) says where it goes.
3. In the EmDash admin, open **Registry**, search for **Broadcasts** and select **Install**. EmDash shows what the plugin may
   do before you agree:
   - read your entries, and the changes to them that are not published yet, to make the email from the version that goes live
   - read which collections and fields you have
   - reach `api.resend.com` to send and to read the results, and `cloudflare-dns.com` to look up your domain for the [sender logo](#sender-logo-bimi)
   - reach `challenges.cloudflare.com` to keep bots out of the [sign-up form](#sign-up-form). It is only used once you set that up
4. If your site runs on Cloudflare, deploy it once more, without changing anything. **Broadcasts** then shows in the menu.

Updates are under **Plugins → Check for updates**.

### Why Cloudflare needs another deploy

Cloudflare runs several copies of your site at once. When you install a plugin, EmDash only tells the copy you happened to
reach, and the others go on without it until they are replaced. **Broadcasts** can then be missing from the menu, or come and
go, and a scheduled broadcast can be missed when its entry publishes. A deploy replaces every copy.

The same goes for updating, turning off and removing any plugin, so deploy after those as well. This is
[a known problem in EmDash](https://github.com/emdash-cms/emdash/issues/4821), and this step goes once it is fixed there.

## Setup

1. Create a segment in Resend, and an API key with **Full access**. A key with Sending access is rejected.
2. Open **Broadcasts** in the admin and connect with the key. It is checked with Resend before it is saved,
   and the tabs appear once it works. Editors see **Overview** and **Reports**, and only administrators see the settings tabs. Each section, and each
   collection, has its own save button, and switching tabs drops anything you have not saved.
   - **Sending**: the API key, the name, tagline, From email and reply-to email of the sender, and footer text and a postal
     address for the bottom of every email (many countries require the address). Only the From email is needed, on a domain
     that is verified in Resend. See [name and tagline](#name-and-tagline).
   - **Collections**: which collections may send. For each one, **Who it is from and to** sets the default segment and
     topic, whether editors can change them, and a name, tagline, From email or reply-to email of its own if it should not use the ones in **Sending**. **What goes in it**
     sets which fields fill the Subject, Preview text (the grey
     snippet shown after the subject in an inbox), Featured image and Body. Fields are detected automatically and can be
     changed. The subject, preview text and body each need a field, and the featured image is optional. The featured image is the picture at the top of the email, under your logo. It comes from an image field
     such as `featured_image`, and an entry without one goes out without one. **Show title and subtitle at the top** puts
     the entry's title and preview text field above the body, and is on unless you turn it off. **Entries have a web
     page** adds a link to the entry at the top and the end of its email. Turn it off for a collection whose entries
     only go out as email. A collection that is not **Routable** in EmDash never links to its entries, so it has no such
     switch. Each collection can also have footer text of its own, which goes above the text for every email.
   - **Appearance**: shows how your emails and sign-up form look now, with your logo, icon, colours, font and corners, and opens the [page of your own site](#appearance-and-email-preview)
     where you change it.
   - **Sign-up**: what visitors can sign up for on your site, and the keys that keep bots out of the [sign-up form](#sign-up-form).
   - **Advanced**: sets where emails load your logo and icon from, and [clears the broadcasts or resets the settings](#starting-again).

   Links and images use the site URL from EmDash's general settings. Emails
   include dark-mode styles and an Outlook-safe button.
3. Open an entry of an enabled collection: the **Send as broadcast** panel appears in the editor sidebar.

### Name and tagline

Inboxes show the name as the sender. It is also at the top of an email without a logo, and in the footer with the tagline
under it. Without a tagline, the footer has the name in its last line only. For each of the two, an email uses the first of
these that is filled in:

1. what you enter for the collection, under **Collections**
2. what you enter for every email, under **Sending**
3. the site title and tagline in EmDash's general settings

Each empty field shows in grey what it uses. The From and reply-to email work the same way, from the collection to **Sending**.
Without a reply-to email, replies go to the From email.

EmDash tells plugins the title of the site, but not its tagline. The [preview page](#appearance-and-email-preview) passes that
on whenever an administrator opens **Broadcasts**. So after you change the tagline of your site, open **Broadcasts** once
before you send. Scheduled broadcasts keep the name and tagline they were approved with.

### Finish setting up your site

A plugin cannot add pages or blocks to your site by itself, so there is one step left: adding the
[email preview page](#appearance-and-email-preview) and the [sign-up form](#sign-up-form). **Broadcasts** shows it above its tabs
until it is done. Copy the text there into your AI assistant, with your site's project open, and it adds both in one go. Then
deploy your site and press **Open the page**. To do it by hand instead, follow the [guide](examples/README.md#set-it-up-yourself).

Most plugin updates do not change these files. Some have one step left, which is to replace them. Administrators then see a
message such as **Version 1.1.0: one step left** in the same place, with the same text to copy. Until then your emails go out as
usual, but previews may not work. Only updates that end in .0, such as 1.1.0, can have that step.

## Appearance and email preview

How your emails look is set on [a page of your own site](examples/email-preview.md), because EmDash does not let a plugin
show an HTML page. The [last step of the setup](#finish-setting-up-your-site) adds it. Without the page, emails still go out,
in the default look.

Administrators open the page with **Open appearance**. They switch between a sample email with one of every supported block, and
the [sign-up form](#sign-up-form) in all six designs, with the fonts and colours of your website. Each
design can be seen as on a desktop, tablet or phone, or dragged to any width. Next to it they set:

- a logo and an icon from the media library (PNG, JPG or WebP, in any size). Emails load a small copy, so
  deleting the original does not break them. The logo is at the top of the email and the icon in the footer. Without a
  logo the icon is at the top instead, and without either the site name is.
- a base colour for backgrounds, text and borders, also those of the cards (Tailwind Neutral, Stone, Zinc, Mauve, Olive, Mist or
  Taupe; default Zinc)
- an accent colour for buttons, also that of the form, and the lines under links (Tailwind Red through Slate; default Blue)
- a sans-serif or serif font for emails (default sans-serif). The form has the fonts of your website
- a corner radius for buttons, boxes, images, tables and the form (None, Small, Medium, or Large with pill-shaped buttons; default Small)
- the sign-up forms that editors can choose from, each with a name, a design and topics
- the heading, text, button and details that all of those share

Where emails load those copies from is set in the **Advanced** tab: your media library (the default), where they are
in a **Broadcasts** folder, or this plugin. See [before you remove the plugin](#before-you-remove-the-plugin).

Editors use the same page to see an entry as an email in one click, and see only that. Both can switch between desktop and mobile, and light
and dark mode. A button sends what is on the page to the address of your own EmDash account, and to no other. The sample's
placeholder pictures load from placehold.co.

The page is kept out of search engines, and the guide shows how to put it behind Cloudflare Access as well. **Back to
EmDash** at the top closes the page, and warns you when you have changes that are not saved.

## Sign-up form

Visitors can sign up for your emails on your site. The [last step of the setup](#finish-setting-up-your-site) adds the form,
which stays hidden until you want it. In the **Sign-up** tab, choose what people can sign up for, and add two free keys of
[Cloudflare Turnstile](https://www.cloudflare.com/application-services/products/turnstile/), which keeps bots out. The
[guide](examples/sign-up/README.md) has the details.

Administrators make the forms in **Appearance**, each with a name, one of six designs and the topics people can sign up for.
Editors add an **Email sign-up** block to an entry and only choose a form by its name. A change to a form also changes the
entries that have it. You can also put a form in any page of your site.

The forms have the fonts of your website, and the colours and corners from **Appearance**. The two simple designs have the
background of the page, and the others are a box of their own. All forms share the same words. Emails leave the block out,
and the panel says so.

- Someone who signs up gets an email with a link that works for 7 days. They join the default segment and topic of the
  collection only when they press **Confirm subscription** on your site, so nobody can sign up someone else.
- People only get what they ask for. They see the name of the topic, so give it one that makes sense to them, such as Blog
  instead of Posts. When a form has more than one, they have to tick at least one.
- The form never says whether an address is already subscribed.
- An address can get 3 links a day, and one network can send 40 sign-ups an hour. Each link is an email that counts
  towards your Resend plan.

## Workflow

The **Send as broadcast** panel has two views. It opens on **Review** once the entry has a segment and a topic, either its
own or the defaults of the collection, and on **Edit** otherwise.

- **Edit**: choose the segment, the topic, the subject and the preview text (leave either text empty to
  use the default shown in grey), then press **Save and review**. The subject and preview text are for the inbox.
  The heading inside the email is the entry's own title, which an administrator sets for each collection.
  - The collection's default segment and topic are marked **(default)**. An entry keeps what you save here that differs
    from the defaults. Choose a default again, or empty the subject or preview text, and it follows the default again.
  - An administrator can lock the segment, the topic or both for a collection. Editors then see what is set instead of
    choosing it.
  - Every broadcast needs a topic once your Resend account has one. Resend does not count someone who turns off every topic
    as unsubscribed from everything, so a broadcast without a topic could still reach them.
  - A broadcast is not the way to reach everyone, such as after a security breach: Resend skips people who unsubscribed
    from everything. Send that as a transactional email, outside of this plugin.
- **Review** shows the subject, preview text and audience as they will go out, and anything to know about the
  email.
  - **Preview and test** opens the last saved version on the site's [preview page](#appearance-and-email-preview), where
    a button sends it to your own address. For a scheduled broadcast, it shows the email as it was reviewed. A sent one
    shows its [results](#reports) instead. In a test, the unsubscribe link is replaced with a note, because Resend only creates those
    links for broadcasts.
  - **Send test** is only there on a site without the preview page, and sends the email to one address.
  - **Schedule broadcast**, on a scheduled entry, sends the email when the entry publishes. **Unschedule** takes
    it off again.
  - **Send broadcast now**, on a published entry, sends it straight away.
- The full entry is always sent. At the first block that cannot be rendered in email (another plugin's
  custom block) the email stops and shows a **Continue reading on the web** button. If the collection's entries have
  no web page, such a block is left out instead and the rest is sent. The panel says so either way.
- The **Overview** tab of **Broadcasts** lists what needs attention and what is scheduled. What was sent is in **Reports**.
  **Clear** takes an entry off the first list without sending anything, and forgets the broadcast choices saved for it.

### Safety rules

| Situation | Result |
| --- | --- |
| Entry published without a scheduled broadcast | Nothing is sent. |
| Entry edited after its broadcast was scheduled | The broadcast is `lapsed`. Nothing is sent until someone reviews and schedules it again. |
| Entry, choices or sender changed while a review is open | The button refuses, and shows the new version to review. |
| Entry unscheduled or unpublished | The broadcast is `inactive`, and publishing the entry later sends nothing. Scheduling the unchanged entry again brings it back. |
| Entry moved to the trash or deleted | The broadcast is cancelled. |
| Entry published while its collection is turned off | The broadcast is `failed`, and nothing is sent. **Retry** works once the collection is on again. |
| Publish fires twice, or the button is clicked twice | One broadcast. The first to claim it sends it. |
| Resend returns an error | The broadcast is `failed`. Nothing retries by itself, and there is a **Retry** button. |
| Retry | The broadcast is made as a draft in Resend first, and its id is kept before it is sent. **Retry** checks that same broadcast. If it went out it is marked as sent, and otherwise that one is sent. |
| Sending an edited broadcast after a failure | The draft of the first attempt is deleted first. If that one did go out, nothing is sent. |
| Sending is interrupted | After five minutes it shows under **Needs attention**, where **Retry** checks it first. |
| Sent | What was reviewed is what was sent, from the sender it was reviewed with. An entry is not sent twice, unless an administrator presses **Unlink** in the details of a broadcast in **Reports**, or clears the broadcasts. |

Every broadcast contains Resend's `{{{RESEND_UNSUBSCRIBE_URL}}}` placeholder, so the unsubscribe link
is generated per recipient.

### Reports

Editors do not need a Resend account to see how a broadcast did:

- The **Reports** tab of **Broadcasts** adds up everything sent in a period: delivered, opened, clicked, unsubscribed,
  bounced and marked as spam. Choose a period from the menu or your own two dates, such as a financial year. Below it is each
  broadcast with its own numbers, and **Details** adds its most clicked links.
- The **Send as broadcast** panel of a sent entry shows its numbers.
- A **Broadcasts** card on the EmDash dashboard shows the last broadcast and its numbers, the next one, and whether anything
  needs attention. EmDash shows the card to everyone who can log in. Anyone below editor only sees a line that says who it is for.

Things to know about the numbers:

- **Opens and clicks need tracking**, which is off in Resend until you
  [turn it on for your domain](https://resend.com/docs/dashboard/domains/tracking). Only emails sent after that are counted. Check
  that your privacy notice covers it.
- Opens are an estimate. Some email apps load every picture without anyone reading the email, and others load none.
- They come from Resend each time and can be 15 minutes behind. The plugin does not keep them, so a broadcast that is
  deleted in Resend has none.
- A report covers up to 200 broadcasts, the newest first.

**Count subscribers**, at the end of **Reports**, counts the people in each segment who have not unsubscribed. Resend has no
total to ask for yet, so the plugin goes through the list 100 people at a time. It counts up to 1,800 per press, and **Keep counting** goes
on from there. Only the totals are kept, not who is on the list.

### Starting again

The **Advanced** tab of **Broadcasts** also has two separate options for administrators. Neither one changes your
entries or anything in Resend.

- **Clear broadcasts** deletes every sent, scheduled and failed broadcast from the plugin, and the segment, topic, subject and
  preview text saved on each entry. Your settings stay. Because the sent history is forgotten, entries that were already
  emailed could be sent again.
- **Reset settings** removes the API key, sender, footer texts, collection settings, appearance, the address of the preview
  page, where emails load your logo from, the sign-up settings and both Turnstile keys. The broadcasts and the choices saved on entries stay, but scheduled ones cannot
  send until you set the plugin up again.

To remove everything, clear the broadcasts first, because the tabs are hidden until an API key is connected again.

### Before you remove the plugin

Emails you have already sent load their logo and icon from your site each time they are opened. If you kept the copies in
your media library, which is the default, those emails do not need the plugin. If you chose the plugin, they lose the logo
and icon once it is removed or switched off. **Advanced** says when emails you have sent need the plugin, and changing the
choice there only helps new emails. Scheduled broadcasts are sent by the plugin, so they do not go out without it.

The [sign-up form](#sign-up-form) disappears from your site by itself. The guide says
[how to take out its files](examples/sign-up/README.md#remove-it). People who signed up stay in Resend.

## Sender logo (BIMI)

Some inboxes show a sender's logo beside their emails. The plugin cannot put it there: an inbox looks it up from the
domain you send from, using a standard called [BIMI](https://bimigroup.org). **Sending** shows what your domain has, and
the preview of an entry shows the logo once it is set up. To look up those two public DNS records, the plugin asks to
reach `cloudflare-dns.com`.

To set it up, with whoever looks after your domain:

1. **Enforce DMARC.** The policy has to be `p=quarantine` or `p=reject`, for all email. This affects every email from the
   domain, so start with `p=none` and its reports, and tighten it once all your services pass.
2. **Make the logo.** A square SVG in the [SVG Tiny PS](https://bimigroup.org/creating-bimi-svg-logo-files/) format, at
   an `https` address.
3. **Get a certificate**, if you want Gmail to show it: a
   [VMC or CMC](https://knowledge.workspace.google.com/admin/security/set-up-bimi), which is paid. A VMC needs a
   trademarked logo. A CMC needs a logo you have used for a year.
4. **Add the DNS record**, a `TXT` record named `default._bimi`:
   `v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/certificate.pem`. Leave out `a=` without a certificate.
5. **Check it** in **Sending**. An inbox can take a few days to show the logo, and each decides for itself.

Two inboxes have their own way too. Apple Mail can show a logo you
[register with Apple](https://support.apple.com/en-gb/guide/business/abcb761b19d2/web), and Proton Mail
[uses the icon of the sender's website](https://proton.me/support/sender-images).

## Limits

- The email supports every block in EmDash's editor, the blocks that WordPress imports create, and those of
  EmDash's own Embeds plugin. Left- and right-aligned images wrap the text beside them on desktop and stack on mobile.
- An image's dark version replaces it in email apps that support dark-mode styles. Others show the light one.
- Some blocks are simplified, and the panel says so before you send: videos and embeds become links,
  columns are stacked, cover text sits below its image, and a cover's background video is left out.
- HTML blocks keep their text, links, lists, tables and images, but take on the email's own styles. An isolated
  HTML block runs its own styles and scripts, which no email app allows, so it becomes a link to the entry.
- Custom blocks from other plugins end the email with the **Continue reading on the web** button, or are left
  out when the entry has no web page.
- Classic Outlook for Windows, which draws email with Word, gets its own simpler markup: the same content
  and layout with square corners, Arial or Georgia, and no dark-mode colours of our own.
- Pictures in entries load from your media library each time an email is opened, so keep them there after sending. On sites where
  EmDash can resize pictures, emails load JPG, PNG and WebP at 1,200 pixels wide instead of the original.
- Classic Outlook may leave WebP, AVIF and SVG images blank. The panel warns when an entry uses them. A resized WebP is
  sent as PNG, so it does show.
- Each person can send one test email a minute, and 20 in 24 hours. The button on the preview page and
  **Send test** share that limit. Broadcasts do not count.
- The button on the preview page counts down until the next test can go, and shows the date and time of the last one.
- Segments and topics are cached for 10 minutes, to stay within Resend's rate limit.
- The preview shows the email as a modern app would. Email apps differ, so send a test before a broadcast goes out.
- Only editors and administrators can use the panel and see reports, and only administrators can change settings.

## Develop

```sh
pnpm install
pnpm run validate
pnpm run typecheck
pnpm run test
pnpm run build
```

To test against a running EmDash site, run `pnpm run dev` in this
directory (rebuilds on save) and `pnpm add file:../path/to/this`
in the site. Then `import broadcasts from "broadcasts"` and pass
it into `emdash({ sandboxed: [broadcasts] })`.

`pnpm run test` builds the plugin and runs its tests through Worker Loader using
EmDash's production sandbox wrapper and host bridge.

`pnpm run test:a11y` checks accessibility. It lints the files that site owners copy with the rules of `eslint-plugin-astro` and
`eslint-plugin-jsx-a11y`, which many sites use too. Then it opens the sign-up form, the preview page and an email in Chromium, in
light and dark mode, and has axe check them against WCAG 2.2 A and AA. Run `pnpm exec playwright install chromium` once before.
Neither replaces trying it with a keyboard and a screen reader.

EmDash takes a plugin of 128 KB at most. `pnpm run build` fails when it is larger, as a release would. What people only
see once the preview page is set up, such as the sample email, is in that page to save room, and the sign-up form is in its
own files. The plugin keeps what has to
be trusted or has to work by itself: settings, keys, and making and sending emails.

## Publish

```sh
pnpm run login -- alice.example.com
pnpm run publish          # builds and uploads artifacts to your PDS
```

To publish from GitHub Actions, run `pnpm run release:setup`. The command
creates one shared workflow at the Git repository root.

## Version bumps

`version` in `package.json` is the only one; the build copies it into the plugin. Bump major for
breaking changes, minor for new features and patch for fixes.

People only see this version. A change to a file that site owners copy, which are the [preview page](examples/email-preview.astro)
and the two of the [sign-up form](examples/sign-up), gives an update one step left. So it always goes in a version that ends
in .0. When you change one, set `PAGE_VERSION` to the version you will release it in, in the page and in
`src/lib/preview-page.ts`, add a row to the [guide](examples/README.md), and update `FILES_HASH` in
`tests/preview-page.test.ts`. Leave it alone otherwise, as site owners are asked to replace their copies when it goes up.

Always bump the plugin version when `capabilities`, `allowedHosts` or `storage` change in the manifest, because people who
installed the plugin agreed to the old ones.
