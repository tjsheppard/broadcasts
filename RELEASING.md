# Releasing Broadcasts

The code is at https://github.com/tjsheppard/broadcasts. This is the order to do things in.

## 1. Check it

- Run `pnpm run validate`, `pnpm run typecheck`, `pnpm run test`, `pnpm run test:a11y` and `pnpm run build`. `.github/workflows/check.yml` runs the same for each push to `main` and each pull request. The release does not wait for it, so only push the tag once it has passed.
- To try it on a site first, run `pnpm add file:/path/to/broadcasts` there, import it and add it to `emdash({ sandboxed: [broadcasts] })`. This only works on your machine, so it does not deploy from CI.
- Connect with a Resend API key, set the From address (the domain must be verified in Resend) and the postal address, enable a collection and send yourself a test.

## 2. Allow the workflow to publish

Once for each plugin:

- Run `pnpm exec emdash-plugin profile setup` and sign in as `shepp.dev`. The manifest publisher is the DID that this handle resolves to.
- Open https://releases.emdashcms.com/publisher, sign in as `shepp.dev` and select **Authorize publishing**. Without it the workflow fails with `DELEGATION_REQUIRED`.
- The repo has to stay public.

## 3. Set the version

- `package.json` is the only version source. Bump patch for fixes and minor for new features. Always bump it when capabilities, `allowedHosts` or storage change.
- A change to the preview page needs a version that ends in .0. See **Version bumps** in the [README](README.md#version-bumps).

## 4. Release it

- Push a tag named `broadcasts@<version>`. `.github/workflows/emdash-release.yml` builds and publishes it. The workflow ignores tags like `v1.0.0`.
- Approve the release at https://releases.emdashcms.com with your passkey.
- Check the listing with `pnpm exec emdash-plugin info shepp.dev broadcasts --version <version> --watch`.

## Publishing by hand

Only when the workflow cannot be used. Push the tag first, because the plugin links to its guide at that tag. Then run `pnpm run login -- shepp.dev` and `pnpm run publish`, which builds the plugin and uploads it to your PDS.

`package.json` is `"private": true`, which is fine because publishing goes through the EmDash CLI, not npm.

## The release workflow

`pnpm run release:setup` wrote it, and writes it again. Two things were changed by hand and have to be changed again after that: the release action is fixed to one commit, and the CLI comes from this repo's own dependencies.
