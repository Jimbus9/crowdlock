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

`get/test/` points at a GitHub release and goes stale on every copy but this
one until app downloads live in more places.
