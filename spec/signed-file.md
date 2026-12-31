# The signed Crowdlock file

**Version 1, December 2026.** Reference code: `method/js/rulebook.mjs`, tested in `method/js/rulebook.test.mjs`.

A Crowdlock's file is its rulebook: the declaration and its versions, the co-signer keys, the lock lengths, the fee limit, the relays. This page says how anybody can tell the real one from a copy without trusting a website, a host or a relay.

**It is the only way to run a Crowdlock** (21 December 2026). A Crowdlock is its signed file. Software opens nothing else: a file on a website, unsigned, is not a Crowdlock, whoever's website it is.

## Why

Until December 2026, the real file was whichever file sat at the Crowdlock's web address. Whoever controlled that address controlled the rules, and if the host switched it off, nobody could open the Crowdlock. A signed file can be passed around anywhere, and anybody can check it.

## What changes in the file

One new field: `"revision"`, a whole number, 1 or more. Each published change gets a higher number than the last.

Nothing else in the file changes.

## Proposals and destinations travel inside it

**Added 18 December 2026.** The signed file may carry two more fields:

- `"proposals"`: the Crowdlock's proposals, in the format of `proposal-and-settlement.md` ("Publishing a proposal"). **Publishing a proposal is signing a new revision** with it added.
- `"destinations"`: its destinations list, in the format of `destinations-format.md`. Every entry is approved by the co-signer key on its own as well, because its stamp on the chain covers that approval (`destinations-format.md`, "Approval").

Why the co-signer key: it has to sign every payment a proposal makes, so a proposal it won't back can never pay out. Letting the same key publish it gives nobody a power they didn't already have.

## Who signs

The Crowdlock's **newest co-signer key** (the last one in `cosigner_keys`): the key that already speaks for it. Only that key may declare a proposal dead, and a new lock may name only that key.

It signs this line, as a standard Bitcoin Signed Message by the key's native segwit address:

```
crowdlock-file|<network>|<declaration fingerprint>|<revision>|<file hash>
```

The **file hash** is the SHA-256 of the file in canonical JSON: every object's keys sorted, no spaces, numbers as JavaScript writes them.

## Changing the co-signer key

When a new key becomes the newest, the key it replaces signs a **handover**:

```
crowdlock-handover|<network>|<declaration fingerprint>|<old key>|<new key>|<revision>
```

`revision` is the first revision the new key signs. Every bundle carries every handover since the Crowdlock began, so the chain of authority never depends on anybody remembering an old post.

**Once a handover is seen, nothing more signed by the old key counts**, whatever its revision. Otherwise somebody who later stole a retired key could sign a higher revision, and phones that had not seen the handover would follow it.

A key that hands over to two different keys has made a fork. Software refuses it and chooses neither, with one exception: a reader who holds a Crowdlock link opened after the fork follows the side that link's key is on. That is the way out of a fork: the real founder gives out a fresh link. A link is only as good as where it came from.

## Changing any other setting

Changing a setting (the fee limit, the smallest lock that counts, the lengths on offer, the windows, the name, the relays) is signing the next revision with it changed, starting from the **last signed revision**. Software must never build a revision from any other copy of the file: it may still hold an older co-signer key, and lacks the proposals and destinations signed in since.

Changes that would break something already published should be refused: a lower fee limit once there are proposals (commitments signed under the old limit would stop counting), a longer shortest lock (locks made at the old one would stop counting), a different waiting period once there are destinations, a window shorter than a published proposal's. At least one relay should stay from one revision to the next, and a new revision should be posted to the old relays as well as the new ones.

## The bundle

A signed file travels as one JSON object:

```json
{
  "file": { "...the Crowdlock file, with revision...": "" },
  "signature": "<the newest co-signer key's signature over the file line>",
  "handovers": [ { "from": "<key>", "to": "<key>", "revision": 2, "signature": "<…>" } ],
  "declarations": { "<sha256>": "<the text of that declaration version>" }
}
```

It carries the text of the declaration and every later version, so it can be checked with nothing else. Each text must match its fingerprint.

## Checking a bundle

The reader starts from an **anchor**: a co-signer key they already trust. It may be one their app ships with, one in a link they were given, or the signer of the last revision they accepted. A bundle is genuine when:

1. its declaration fingerprint is the Crowdlock's;
2. it carries every declaration text it lists, each matching its fingerprint;
3. the file passes every check in `spec/running-your-own.md`;
4. following the handovers from the anchor leads to the file's newest co-signer key, every handover signed by the key it hands over from, with revisions rising along the way;
5. that key's signature over the file line checks.

## Choosing between copies

Of every genuine bundle found, the one with the highest revision is used. Software never goes back to a lower revision than one it has already accepted.

If two different bundles carry the same revision, the key holder signed both. Software refuses both, shows the reader, and does not choose. The key holder puts it right by signing a higher revision, which every reader then takes.

**Read all of it.** Anybody can post under a Crowdlock's label. Software reads back page by page rather than only a relay's newest posts, or junk could hide the real rules.

## Where it is published

On the Crowdlock's Nostr relays, where every phone looks. (It is genuine wherever it is found, so it can also be passed on by hand.) On Nostr it is an event of **kind 3715** with the tags `["x", <declaration fingerprint>]`, `["t", "crowdlock"]` and `["revision", "<n>"]`, and the bundle as its content. The Nostr key that signs the event is transport only: it can be a throwaway, and nothing relies on it.

## What it does not do

- It does not change any lock already made. A lock's rules are written into its own script on the chain.
- It cannot move anybody's bitcoin. Every lock still needs its owner's key.
- An anchor older than a handover is only as safe as the key it names. Somebody who stole a retired key could sign a fork for a reader who still starts from that key. Readers who have accepted a later revision are not fooled, and a fork is refused wherever both sides are seen. Apps should ship with the newest key as their anchor.
