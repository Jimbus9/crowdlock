# crowdlock.org

The website is the plain files at the top of this repository: `index.html`,
`style.css`, `assets/`, `spec/`, `reviewing.html`, `crowdlocks/` and `get/`.
Nothing is built on the server, and no page loads anything from another site.

## The document pages

`spec/*.html` and `reviewing.html` are generated from the Markdown
(`spec/*.md`, `REVIEWING.md`), so the documents can be read on the site itself,
or on any copy of it, without GitHub. Edit the Markdown, then:

    cd method/site && npm ci && cd ../..
    node method/site/build.mjs

and commit both. Checks fails if a page is out of date
(`node method/site/build.mjs --check`). Raw HTML in the Markdown is shown as
text; heading anchors are the same as GitHub's, so old links keep working.

## The source, as a file

`get/source/` holds a zip of this repository, so the code can be read and copied
from the site, or from any copy of it, if GitHub ever goes. It has no history in
it. Make a new one at each release, once everything else is committed:

    bash method/site/source.sh

## Other copies of the site

The aim is that no single host can take the site down: the same files served
from several unrelated places, with the domain as a convenience only.

**Nostr (nsite).** The site can be published as an nsite (NIP-5A): a signed
list of paths and file hashes on Nostr relays, with the files on Blossom
servers. Any nsite gateway then serves it, and a reader can check every file
against its hash. `.nsyte-ignore` at the top of the repository lists what is
left out. **Published since 19 December 2026**, signed by
a key that signs nothing but the site. Whoever holds it can replace the site's
nostr copy; it cannot change any Crowdlock's rules, which are signed by that
Crowdlock's co-signer key (`spec/signed-file.md`). After a change here, publish
it again from a clean clone: `nsyte deploy . --sync`.

On that copy `get/test/` still points at a GitHub release, and goes stale.

**Cloudflare.** `wrangler.jsonc` at the top of the repository makes a full copy
there, with the apps inside it, so it needs nothing from GitHub once it is up.
`method/site/cloudflare/build.mjs` gathers the pages, downloads the newest test
app and real-bitcoin app, and writes each app in parts, because Cloudflare takes
no file over 25 MiB. `worker.mjs` sends the parts as one download:

- `get/test/` downloads the copy's own test app (`get/test/crowdlock-test.apk`).
- `get/app/crowdlock-mainnet.apk` is the real-bitcoin app. No page links to it
  until the outside review is done.
- Each has a `.sha256` beside it. GitHub shows the same number on its release.

With the repository connected in Cloudflare (Workers & Pages, no build command,
deploy command `npx wrangler deploy`), every push to `main` updates the copy. A
real-bitcoin release is not a push, so push after making one, or press "Retry
build" in Cloudflare. If the build can't get an app, it stops and the copy
already up stays as it was. To try it here, without an account:

    npx wrangler dev

If GitHub goes, run `npx wrangler deploy` from any copy of this repository, after
pointing the two addresses in `build.mjs` at wherever the apps are.
