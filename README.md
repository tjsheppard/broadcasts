# resend-broadcasts

A sandboxed plugin for [EmDash CMS](https://emdashcms.com). It emails an entry to a
[Resend](https://resend.com) segment when the entry publishes, but only after an editor has
reviewed and approved the exact email. Unofficial; not affiliated with Resend.

## Setup

1. Create a Resend API key (Full access, or one that can read segments and topics and send
   broadcasts). A sending-only key will be rejected with a clear message.
2. Open **Broadcasts** in the admin and connect with the key. It is checked with Resend before it is saved,
   and the tabs appear once it works. Only administrators see the settings tabs. Each section has its own save
   button, and switching tabs drops anything you have not saved.
   - **Sending**: the API key, a verified From address, an optional reply-to address, and the default segment
     and topic.
   - **Collections**: which collections may send, and for each one which fields fill the Subject, Preview text
     (the grey snippet shown after the subject in an inbox) and Body. Fields are detected automatically and can
     be changed.
   - **Appearance**: an optional logo (a PNG or JPG; without one the header shows the site name), a base colour
     for backgrounds, text and borders (Tailwind Neutral, Stone, Zinc, Mauve, Olive, Mist or Taupe; default
     Zinc), an accent colour for links and the button (Tailwind Red through Slate; default Blue), the sender's
     postal address (shown in every email footer; many countries require it), a footer message that replaces the
     default "you subscribed" line, and a toggle for the "Read this on the web" link. Save, then use **Send
     preview email** to receive a sample post containing one of every supported block, so you can check them all
     in an inbox at once. Its placeholder pictures load from placehold.co.
   - **Advanced**: resets the plugin's data.

   Links, images and the footer's site name use the site name and URL from EmDash's general settings. Emails
   include dark-mode styles and an Outlook-safe button.
3. Open an entry of an enabled collection: the **Send as broadcast** panel appears in the editor sidebar.

## Workflow

- Choose segment, optional topic, subject and preview text (leave either empty to use the default shown
  in grey) and press **Save subject and preview text**. They appear in the inbox list only; switch on
  **Show subject and preview text at the top of the email** (saves immediately) to also put them at
  the top of the body (the subject as a heading, the preview text beneath it). The full entry is
  always sent; at the first block that cannot be rendered in email (raw HTML, custom components) the
  email stops and shows a **Continue reading on the web** button.
- Step 1: **Send test email** (uses your saved choices) to see the real email in your inbox. Its unsubscribe
  link is replaced with a note, because Resend only creates those links for broadcasts.
- Step 2, scheduled entry: **Schedule broadcast**. The email sends when the scheduler publishes the entry.
- Step 2, published entry: **Send broadcast now** (with a confirmation) sends in one step.
- The **Overview** tab of **Broadcasts** lists what needs attention, what is scheduled and what was sent.

### Safety rules

| Situation                                           | Result                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Entry published without an approval                 | Nothing is sent.                                                                                                          |
| Entry edited after approval                         | Approval `lapsed`; nothing is sent until re-approved.                                                                     |
| Unschedule, unpublish, delete                       | Approval becomes `inactive` (deleted entries lose their approval). Re-scheduling an unchanged entry revives it.           |
| Publish fires twice, or the button is clicked twice | One broadcast: the approval is claimed with compare-and-set first.                                                        |
| Resend returns an error                             | The broadcast is `failed`; nothing retries automatically. A manual **Retry** is offered.                                  |
| Ambiguous failure (5xx or network)                  | The plugin looks the broadcast up by its unique name before declaring failure, and warns to check Resend if still unsure. |
| Sent                                                | The stored snapshot is what was sent, never the live fields. An entry is never sent twice.                                |

Every broadcast contains Resend's `{{{RESEND_UNSUBSCRIBE_URL}}}` placeholder, so the unsubscribe link
is generated per recipient.

### Resetting plugin data

The plugin keeps its own storage (sent history, approvals, saved choices, cached lists), separate
from your entries. Deleting an entry does not remove its sent record. If something goes wrong, an
admin can use **Reset data** in the **Advanced** tab of **Broadcasts** to start fresh.
Settings are kept. Because sent history is forgotten, entries that were already emailed could be
sent again if re-published.

## Limits

- The email supports every block in EmDash's editor except raw HTML, plus the blocks that WordPress
  imports create. Left- and right-aligned images wrap the text beside them on desktop and stack on mobile.
- Some blocks are simplified, and the panel says so before approval: videos and embeds become links,
  columns are stacked, and cover text sits below its image.
- Raw HTML and custom blocks end the email with the **Continue reading on the web** button, or are left
  out when the entry has no public URL.
- Classic Outlook for Windows, which draws email with Word, gets its own simpler markup: the same content
  and layout with square corners, Arial, and no dark-mode colours of our own. This has not been checked in
  the real app yet, so the panel still tells editors it is not supported.
- Classic Outlook may leave WebP, AVIF and SVG images blank. The panel warns when an entry uses them.
- Resend's API is limited to 2 requests/second; segments and topics are cached for 10 minutes.
- The panel is a Block Kit form, so it cannot render the HTML email; send a test email to see it.
- Only users with publish rights can use the panel; only admins can change settings.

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
in the site. Then `import resendBroadcasts from "resend-broadcasts"` and pass
it into `emdash({ sandboxed: [resendBroadcasts] })`.

`pnpm run test` builds the plugin and runs its tests through Worker Loader using
EmDash's production sandbox wrapper and host bridge.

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

Always bump it when `capabilities`, `allowedHosts` or `storage` change in the manifest, because people who
installed the plugin agreed to the old ones.
