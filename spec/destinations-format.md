# Published destinations format

**Version 2 · 23 December 2026** (version 1: 24 October 2026)

**31 December 2026.** An address listed twice keeps the age of its earlier entry, and revoking an address is how a purchase is cancelled ("Revocation"). The format is unchanged.

**23 December 2026, version 2.** An entry is approved by the Crowdlock's **co-signer key**. Version 1 had separate *attestor* keys for this. Once the co-signer key signed the whole list, whoever held it could name an attestor of their own, so the second key protected nobody. What protects members now is said plainly under "What stands between a thief and members' money". No Crowdlock on real bitcoin had an attestor or a destination. On a test Crowdlock started earlier, entries its attestors approved stand.

**17 November 2026:** two checks that had been left to whoever read the list are now part of reading it. An entry's approval is checked against the Crowdlock's own file, whatever the list says of itself; and every entry must carry this Crowdlock's fingerprint, not merely the same one as its neighbours.

**17 November 2026, later:** an entry's age is now counted from its **stamp on the chain** (see "The waiting period"), not from `firstSeen`. `firstSeen` was a date written into the file by whoever added the entry, so it could be backdated, which is the one thing the waiting period exists to prevent. An entry without a stamp can no longer be paid.

The only addresses committed money may ever be sent to.

Bitcoin cannot restrict where a coin goes without covenants, which the network
does not have. The lock's purchase exit therefore permits any destination, and
what actually constrains it is this document: **the co-signer completes a
commitment only where the destination appears on this list.**

That makes this list the whole defence against a forged proposal, and the most
attractive thing in the project to attack. Draining locks would require
corrupting this list as well as putting up a convincing proposal — not merely
the second.

## This document is a starting point, not a settled answer

Nothing should be on this list until there is something to buy and a body to receive
it, which is a long way off. What is written here is a workable first design
recorded so that the problem is not discovered late — not a claim to have solved
it.

By the time it matters there should be a great many more people involved, several
of whom will know more about securing a list like this than anybody who has
worked on it so far. Their ideas should replace these if they are better.

## Where the list lives

Inside the Crowdlock's signed rules (`signed-file.md`), and it is **append-only**. Nothing is ever
edited or deleted; a mistake is corrected by appending a revocation.

Every entry is signed, and every entry commits to the one before it, so the list
cannot be rewritten without the signing keys and without the break being visible.

## The signed line

The container is JSON for convenience. **The thing that is signed is a single
canonical line of text**, which any language can reproduce exactly:

```
instance|index|op|address|text|added|prev
```

| Field | |
| --- | --- |
| `instance` | The SHA-256 of this instance's declaration. See **running your own** |
| `index` | Decimal, starting at 1, never reused, never skipped |
| `op` | `add` or `revoke` |
| `address` | The destination, or for a revocation the address being revoked |
| `text` | What it is for, or for a revocation why. No `|` and no newlines |
| `added` | RFC 3339 UTC, e.g. `2026-11-01T12:00:00Z` |
| `prev` | SHA-256 of the previous entry's line, hex. 64 zeros for entry 1 |

Canonicalisation, as for the declaration: UTF-8, NFC normalised, no leading or
trailing whitespace, no trailing newline on the line itself.

An example first entry:

```
3a0a0bca…6209b96|1|add|bc1qexampleaddressgoeshere|Receiving address for the stake purchase|2026-11-01T12:00:00Z|0000000000000000000000000000000000000000000000000000000000000000
```

(the `instance` field is the full 64-character hash; abbreviated here only to fit
the page)

**Why the instance is in the line.** Anyone may copy these documents for their
own club or cause, and several instances may run at once. Without this field, two
instances could in principle produce an identical line, and an attestation signed
for one would verify against the other. Binding every entry to its declaration's
hash makes a signature meaningless outside the instance it was made for — the
same property a registration already has, for the same reason.

## Approval

The Crowdlock's newest co-signer key approves an entry by signing this statement
with the Bitcoin Signed Message convention, exactly as a registration signs the
declaration, from that key's own native segwit address:

```
I attest destination entry 1 (sha256:<hash of the line>).
```

It is recorded on the entry, under `attestations`, as the address and the
signature. The instance needs no mention here, because the line it hashes already
carries it.

**This sentence is a protocol constant and must not be translated**, for the
same reason as the membership statement: a verifier rebuilds it from the entry
and compares bytes. Only the number and the hash change. (It says "attest", the
word from version 1, because changing it would break signatures already made.)
See **running your own**, "About the language".

Why sign the entry, when the same key signs the whole file it travels in?
Because the entry's **stamp** covers this signature. Without it, anybody could
stamp an address today, wait, steal the key later, and have a destination that
is already old enough to pay.

**A retired key approves nothing new.** An entry stamped more than a day after
the key that approved it was retired (`cosigner_retired`) is refused. What it
approved while in use stands.

**Nobody else's signature counts**, whatever a list says of itself. An entry
carrying a signature by any other key is refused, even beside a good one.

### What stands between a thief and members' money

One key adds destinations, publishes proposals and completes purchases. Somebody
who stole it could add an address of their own. Four things then stand in their
way, and none of them is a second key:

1. **The waiting period**, below: the address sits in public view, dated by the
   chain, before any proposal may name it.
2. **Every member's phone says so.** A phone that has seen the list before shows
   any new address, and who it is said to belong to, and pauses committing until
   the person has looked.
3. **Each member signs their own money into that one proposal.** Nothing moves for
   anybody who doesn't. Money already committed elsewhere can't be redirected.
4. **The gathering window**, in which the proposal is public too.

Somebody opening the Crowdlock for the first time has nothing to compare with, so
the second doesn't protect them. The answer to one key being too much power is
several co-signers, any two of three, and that is where this is meant to go once
there is a second person to hold one.

## The waiting period

**An entry must have been stamped on the chain at least the Crowdlock's
waiting period before a proposal naming it may open.** The waiting period is the Crowdlock's own
choice, its `destination_wait_days`, recorded in the list as
`minimum_age_days`. **We recommend at least seven days on real bitcoin**, which
is The Kop Fund's, and the app and the tool won't set less than one. A test Crowdlock may set it to zero, so a proposal can be
tried in one sitting. (Until 10 November 2026 this document required fourteen
days of every Crowdlock. The Kop Fund's founder judged a fortnight longer than
needed, and that the length is each Crowdlock's to choose, not the method's.)

At seven days, a
fraudulent addition has to have been approved and stamped a week before its
proposal opens, and the proposal then gathers in public (up to four weeks for
The Kop Fund) before a penny moves. The app publishes an entry in the same step
that stamps it.

**Age is measured from the entry's stamp on the chain**, not from its `added`
field, and not from any other date written into the file. Whoever can write the
file can write any date in it.

**The stamp** is an ordinary bitcoin payment, made once the
entry is approved, from any wallet back to itself. It has one extra
output: `OP_RETURN` followed by 32 bytes, holding no money. Those 32 bytes are
the SHA-256 of the **stamp line**:

```
<hash of the entry's signed line>|<approving address>:<signature>
```

that is, the entry's hash (the same hash `prev` and the approval statement
use), then its approval, as address, colon, signature. (An entry carrying more than
one, as version 1 allowed, joins each with `|` in the order listed.) The payment's txid is recorded on the entry as
`stamp`. The entry's age is counted from **the time of the block the stamp
payment is in**.

- **A block cannot be backdated.** Its time is fixed by the miners, to within a
  couple of hours, and is the same for everyone who reads the chain.
- **It covers the approval, so it cannot be made ahead of time** by anybody
  without the co-signer key. Somebody planning to add a destination later
  cannot stamp it today and use its age then, unless they already hold the key.
- **An entry with no stamp, a stamp that does not carry the entry and its
  approval, a stamp output holding money, or a stamp not yet in a block,
  is refused.** If the approval changes, the entry must be stamped again,
  and its age starts again.
- **A block's clock can run up to two hours fast**, so a stamp can look a
  little younger than it is, never older: it can only make a destination wait
  longer. A Crowdlock with no waiting period needs only the stamp to be in a
  block.
- **It costs one ordinary network fee per destination**, not per proposal: a
  second proposal to the same destination stamps nothing.

Until 17 November 2026 the age was counted from `firstSeen`, a date recorded on
the entry by whoever added it. Before that, the code had fallen back to `added`
whenever `firstSeen` was missing. Both handed whoever wrote the list precisely the
backdating the waiting period exists to prevent: add an address this morning,
write last month's date beside it, name it in a proposal this afternoon.
Entries written before then may still carry a `firstSeen`; it is ignored.

A proposal may wait longer than its Crowdlock requires, and should, for a large
purchase. A Crowdlock that sets a short wait, or none, on real bitcoin is
telling its members that they have less time to notice a forged destination;
that is visible in its file to anyone who looks.

## Revocation

```
7|revoke|bc1qexampleaddressgoeshere|Superseded by entry 6; this address is no longer in use|2027-02-14T09:00:00Z|<hash of entry 6>
```

A revoked address may not receive new commitments from the moment the revocation
appears — **no waiting period applies to a revocation**, because the safe
direction needs no delay.

Existing commitments already signed for a revoked address are a different matter.
They remain cryptographically valid, and the co-signer must not complete them.
This is one of the places where the co-signer's refusal is doing real work.

**Revoking an address cancels every open proposal that pays it** (proposal and
settlement, "Cancelling"). It is what the app's "Cancel this purchase" and the tool's `cancel` do.

**A revocation is stamped only if the address has ever been paid.** Whether a
payment out of a lock was a purchase is judged by whether its destination was listed at
that moment (`method/js/release.mjs`). A revocation with no stamp has no provable date, so
it would make an earlier, honest purchase look like an early release. With a stamp, it counts from
its block. An address never paid needs none.

**An address may be listed again after a revocation.** It then waits its full time
from its new stamp.

## What the co-signer checks

Before completing any commitment, for the destination named in its proposal:

1. The hash chain is intact from entry 1 to the head of the list.
2. There is an `add` entry for the destination, after any `revoke` of it.
3. It is approved by this Crowdlock's co-signer key, one not retired when it was
   stamped, and every signature on it verifies.
4. The entry's stamp is in a block at least the waiting period
   (`minimum_age_days`) before the proposal opened.
5. There is no later `revoke` entry for that address.

If the address was added more than once since it was last revoked, one entry passing 3
and 4 is enough: adding it again can't make it younger.

Any check failing means the commitment is not completed. All five are mechanical;
none is a judgement call.

**All five run in code**: `destinationIsPermitted` in `method/lock/commitment.mjs`
performs them, and `verifyCommitment` calls it on every commitment. The same rules
are in `method/js/proposals.mjs` for phones and browsers, held to the same answers
by the tests. A list handed over with nobody named to approve it is refused
outright, not checked for age alone.

The approving address carries the prefix of the network the instance runs on, so a
testnet approval is checked against testnet rules. Checking it against
mainnet derives a different address and reports, misleadingly, that the
signature belongs to somebody else.

## Verifying the list yourself

Anybody, with no permission and nothing but the signed rules:

1. Rebuild each entry's canonical line from the fields, including this
   instance's declaration hash. **Every entry's `instance` must be this
   Crowdlock's declaration hash**: an entry approved for another Crowdlock is
   not an entry of this list, even if the same key signed it.
2. Hash it, and confirm the next entry's `prev` matches.
3. Verify each approval against the addresses of the co-signer keys the
   Crowdlock's file names, using the same verifier the register uses.
4. Check each entry's stamp on the chain ("The waiting period"): that block, not
   the date written in `added`, is how old it is.

A list whose chain breaks, or whose approvals do not verify, is not to be
relied on and no commitment should be completed against it.

## What this does not protect against

**A legitimate destination that is the wrong one.** If an address is genuinely
approved and genuinely waited out its waiting period, this document is satisfied
even if the purchase behind it is a bad idea. Nothing here judges whether a
purchase is worth making. That is what the absence of commitments is for.

**Routine small spends are the worse target, not the purchase.** Nobody is going
to wave through a forged proposal for the price of a football club. A plausible
invoice for a routine-looking amount, arriving when everybody is used to
approving such things, is
the realistic attack — which is why small operating costs are met from a separate
transparent fund with published receipts, and never from locked money.

## Amendments

This document is versioned and may change. The declaration cannot. If the two
ever appear to conflict, the declaration governs and this document is wrong.
