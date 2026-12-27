# Releasing resend-broadcasts

The code is at https://github.com/tjsheppard/resend-broadcasts. This is the order to do things in.

## 1. Install on your live site

- To try it now, run `pnpm add file:/Users/tom/Documents/GitHub/resend-broadcasts` in the site. Import it and add it to `emdash({ sandboxed: [resendBroadcasts] })`.
- A `file:` install only works on your machine, so it won't deploy from CI. For production, use the registry (step 3) or a git or tarball dependency.
- On the live site, open **Broadcasts** and connect with a Resend API key. Set the From address (the domain must be verified in Resend) and the postal address. Enable your collections, then send a test email.

## 2. Check it

- Run `pnpm run validate`, `pnpm run typecheck`, `pnpm run test` and `pnpm run build`. Nothing runs these on GitHub yet.
- Work on branches and open pull requests. The repo has to stay public for automated releases.

## 3. Publish to the EmDash registry

- `package.json` is `"private": true`, which is fine because publishing goes through the EmDash CLI, not npm.
- Run `pnpm run login -- shepp.dev` once. The manifest publisher is the DID that `shepp.dev` resolves to, so use that handle or the DID.
- Run `pnpm run publish`. It builds and uploads to your PDS. Check the listing with the `emdash-plugin info <handle> <slug> --version <version> --watch` command it prints.
- The manifest is MIT-licensed and labelled "Unofficial; not affiliated with Resend", which suits a public listing.

## 4. Versioning and automated releases

- `package.json` is the only version source. Bump patch for fixes and minor for new features. You must bump it whenever capabilities, `allowedHosts` or storage change.
- `.github/workflows/emdash-release.yml` publishes when you push a tag. `pnpm run release:setup` wrote it, and can write it again.
- Before the first release, open https://releases.emdashcms.com/publisher, sign in as `shepp.dev` and select **Authorize publishing**. Without it the workflow fails with `DELEGATION_REQUIRED`.
- Bump the version in a PR, merge it, then push a tag named `resend-broadcasts@<version>`. The workflow ignores tags like `v1.0.0`. The first automated release connects the repo to your publisher profile.
