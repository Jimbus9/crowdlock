# Proposal and settlement format

**Version 1 · 24 October 2026**

**15 November 2026:** a proposal published under a later version of the declaration names it, and only members who signed that version may commit to it. Version-1 proposals are unchanged.

**17 November 2026:** the relay inbox now checks the owner's signature before it takes a commitment into the pile, and both signatures before it records a completed payment. Nothing about a commitment or a proposal changes.

**17 November 2026, security loop:** a stranger's altered or misdated copy of a member's commitment can no longer keep the member's own out of the pile; the inbox checks the remainder lock and keeps only the parts a commitment has; and a reader looks at a commitment that is only on the relays only if its lock is a real lock on the register. See "Where the pile lives".

**21 December 2026:** the pile lives on the relays and nowhere else; "Where the pile lives" is rewritten, and the parts about a pile kept in a repository are gone. A reader now checks that a lock's owner signed a commitment **before** limiting how many it looks at. And the co-signer's software sends every payment it completes, however many there are.

How money committed to this fund is actually spent.

**There is no vote.** A proposal is funded or it is not. Nobody counts anything,
nobody is outvoted, and nothing passes.

## Why there is no vote

A vote exists to tell somebody where to send money they are holding. Nobody here
holds anybody's money, so there is nothing to instruct.

A fan who wants a purchase to happen signs their own coins into it. A fan who
does not, does nothing. If enough fans sign, the purchase happens; if they do
not, it does not. Declaration principle 6 — *spending is weighted by what each
member has committed* — is satisfied by arithmetic rather than by a tally, which
removes a counting step that could be got wrong or argued over.

This also disposes of a question that looked difficult: **who may put a proposal
up.** Anyone may. A bad proposal simply attracts no commitments and costs
nothing. The danger was never a bad proposal but a *fake* one, and that is
handled by the published destinations list in the lock format, not by gatekeeping
who is allowed to ask.

## A proposal

A published document containing, at a minimum:

| Field | |
| --- | --- |
| `destination` | A single address, which **must** already be on the published destinations list — see the destinations format |
| `target_sats` | The amount needed, in sats |
| `opens` / `closes` | The gathering window. `closes` is a deadline, not a duration |
| `settles_by` | The last date on which any commitment to this proposal may be completed |

**Bitcoin only** (decided 31 December 2026). A proposal has no price in any other
currency. If the seller wants one, whoever agrees the deal works out the target in
bitcoin, with a margin, and may give the seller's own price in the text.

## The canonical proposal document

Every commitment names its proposal by hash, and a commitment whose named hash
does not match is refused. For a long time that check rested on nothing: the
table above said a proposal was "a published document containing, at a
minimum" some fields, which describes a document rather than being one. Two
honest people writing out the same proposal would have produced different
bytes, hashed to different values, and each correctly rejected the other's
commitments.

So the bytes are fixed. Same shape as a destination entry, and for the same
reasons — readable by eye, and beginning with this instance's declaration hash
so a proposal cannot be replayed into another Crowdlock:

```
<instance>|proposal|<destination>|<target_sats>|<document>|<opens>|<closes>|<settles_by>
```

SHA-256 of that line, UTF-8, NFC normalised, no trailing newline. Built by
`proposalLine` and `proposalHash` in `method/lock/commitment.mjs`.

**A proposal published under a later version of the declaration** names it, as
`declaration_version` in the proposals file, and its line ends `|v<version>`:

```
<instance>|proposal|…|<settles_by>|v2
```

A version-1 proposal's line has nothing added, so every line written before
versions existed keeps its hash. That is still one line per proposal, not an
optional field: the version decides which it is. The version belongs in the
line because, like the target, it is fixed the moment the proposal is written.
**Only a member who has signed that version may commit to it** (registration
format, "Versioning"); a commitment from anyone else is refused.

**The fields are fixed in number and order, and "at a minimum" cannot survive
here.** An optional field is a second possible document, and a second possible
document is a second possible hash. Anything further a proposal wishes to say
belongs in its text, which is referenced by `document` — the SHA-256 of the
title, an empty line and the text — and so is bound into the hash without having to
be squeezed into a line. The title is one line.

**`target_sats` is a whole number of sats, more than none.** It is in the hash, so
**once a proposal is published its target can't be changed by anybody**. If the
bitcoin price moves so far that the target is no longer enough, the co-signer doesn't
complete it, and a new proposal is published.

**Until 31 December 2026** the line held a price in the seller's currency, and a target
in sats sat outside the hash, restated as the bitcoin price moved. That left the one
number that decides "the target is met" open to whoever could write the file, and
needed a rate everybody had to trust. Only test Crowdlocks had published a proposal.
A list in that first format (`crowdlock-proposals/1`) is passed over, as if it
were empty, and the next proposal starts a new one.

A proposal whose window closes before it opens, or which settles before it
closes, is refused at construction rather than published and discovered later.

**The target is written with a margin.** Some commitments will not settle — a
lapsed lock taken home, a supporter who moved their coins, a transaction that
cannot be confirmed in time — and if the seller is owed another currency, bitcoin may
fall before the purchase settles. The margin is built into the figure when the
proposal is written rather than handled by a further round of gathering.

## Publishing a proposal

A Crowdlock publishes its proposals in one file, named in its Crowdlock file as
`register.proposals` (for example `proposals.json`). The file is append-only: a
proposal is never edited once listed.

```json
{
  "format": "crowdlock-proposals/2",
  "instance": "<the declaration's SHA-256>",
  "proposals": [
    {
      "title": "A short name",
      "text": "The proposal in full: what is being bought, from whom, and why.",
      "destination": "<an address on the destinations list>",
      "target_sats": 250000,
      "opens": "2026-12-01T00:00:00Z",
      "closes": "2026-12-29T00:00:00Z",
      "settles_by": "2027-01-12T00:00:00Z",
      "hash": "<the proposal's hash>"
    }
  ]
}
```

- `document`, in the canonical line, is the SHA-256 of `title`, two newlines and
  `text` (UTF-8, after NFC), so neither can be changed without changing the hash.
- `hash` is the SHA-256 of the canonical line built from these fields and
  `instance`. A reader recomputes it and refuses a proposal whose hash does not
  match its own fields and text.
- Times are UTC, written as above. `closes` is at most the Crowdlock's
  `gathering_window_max_days` after `opens`, and `settles_by` at most its
  `settlement_window_max_days` after `closes`.

The reference checker is `method/js/proposals.mjs`, which also runs in a
browser and on a phone; its hash is held byte for byte to
`method/lock/commitment.mjs`.

## The window

**Each Crowdlock sets the longest a proposal may gather
(`gathering_window_max_days`) and the longest it may then take to settle
(`settlement_window_max_days`). Each proposal chooses its own dates within
those limits.** The Kop Fund's are **four weeks to gather and two to settle**,
which we recommend to others, for the reasons below. A small Crowdlock buying
something with a short deadline may set less; what the method fixes is the
order and the rules, not the lengths. (Until 10 November 2026 this document
stated four and two weeks as if they were the method's own.)

### Why it is two phases and not one

Settlement cannot begin until the target is met. A co-signer completing
commitments as they arrived would be sending money to the destination for a
purchase that might never be funded — and the destination is not ours to reverse.
The threshold forces the order: all of the gathering, then any of the settling.

The two dates also bind different parties. `closes` is a deadline for
**supporters** — sign by then or not at all. `settles_by` is a deadline for the
**co-signer and whoever broadcasts** — complete it or declare it dead by then. A
single combined date would leave it ambiguous who was late, and would let the
settlement runway be squeezed to nothing by a proposal funded the day before.

### Gathering closes as soon as the target is met

`closes` is the *last* date, not a duration to be served out. The moment
the target is met, gathering ends and settlement begins. A proposal funded on day
three does not hold anybody for another twenty-five days.

**Commitments past the target are a reserve** (decided 18 November 2026).
Commitments are still taken until `closes`, but the co-signer completes them in
the order they were submitted and stops once the target is met; the last one
may tip it slightly over, since a commitment can't be split. One further back is
used only if one ahead of it no longer passes its check or can't be sent. A commitment that isn't used is never
completed, and its owner's bitcoin stays in the lock as before. Committing
earns no share of anything: it is money towards the target, and the seller is
paid the target, not whatever happened to be committed.

**Why four weeks to gather is recommended.** Signing does not touch the
blockchain, so nothing about the network constrains gathering. What constrains it
is people: a global support includes supporters who look at this once a
fortnight, who work nights, who are away. Four weeks reaches them; two may not. A
Crowdlock whose members are few and close at hand can use less.

**Why about six weeks in total is recommended as the ceiling.** Fee estimates
drift, and a commitment is binding for as long as the proposal is open. Two weeks
to settle gives the co-signer room to pace the sending across quiet periods; a
small Crowdlock can settle in hours.

**A proposal window should be weeks, never years.** The lock is the long commitment; a
commitment to a proposal is a short final step. Any design in which a supporter
can be bound to a specific purchase for years is wrong.

## A commitment

A commitment is **one transaction, spending one lock, signed by its owner only**.
Its record, its nine verification steps and how a pile is counted are in the
**commitment format**; what follows is what it means.

It is not a payment. It is the owner's half of a transaction nobody has
broadcast. The coins stay in the lock, at the same address, with the same
balance. The blockchain has no knowledge that the proposal exists.

**An owner's signature alone cannot move their coins.** The lock's purchase exit
requires both the owner and the co-signer, so a commitment is cryptographically
inert on its own. It can be published, copied and mirrored freely; nobody can
spend with it.

**One transaction per committing fan.** Schemes that pack many fans into one
transaction are smaller on-chain but require the set of participants to be fixed
before anyone signs, and that is a coordination exercise that does not survive
contact with hundreds of thousands of people. Independent transactions need no
coordination event at all: whoever assembles settlement uses the signatures that
already exist, so there are no no-shows. A supporter who has died, lost their
keys or changed their mind is simply absent.

### Committing part of a lock

A bitcoin output is spent whole or not at all. To commit part of a lock, the
transaction has **two outputs**: the committed amount to the destination, and the
remainder to a **new lock of the owner's own**, expiring no earlier than the one
being spent.

The co-signer checks both halves: the committed output against the published
destinations list, the remainder output by re-deriving the lock address from the
key that signed. Both checks are mechanical.

## Commitments are binding until the window closes

There is no way to withdraw a commitment. You cannot un-sign, and while your lock
is in date you cannot move those coins elsewhere.

**This must be stated plainly wherever a supporter commits.** The bound period is
at most the Crowdlock's gathering limit plus its settlement limit — six weeks for
The Kop Fund — and usually far less, since gathering ends the moment the target is
met. But it is real, and a supporter who did not understand it was
misled.

A withdrawal mechanism was designed and rejected. It would have required the
co-signer's signature, which makes it no defence against a dishonest co-signer —
the only situation in which anybody would need it. It would also have obliged the
co-signer to run as a continuous service answering requests at any hour, which is
a far larger security liability than the problem it solved.

## Settlement

When the target is met, and not before:

1. The co-signer verifies the destination against the published list and that
   the target is met. **One judgement for the whole proposal**, not one per
   supporter.
2. The co-signer adds its signature to each commitment. This is software; the
   number of signatures is irrelevant to the time it takes.
3. Each completed transaction is **sent to the network and published** on the
   relays. Anybody holding one can broadcast it again, so settlement does not
   depend on any one party staying available.
4. Broadcasting is **paced**, and a large settlement is best sent in quiet
   periods.

How the reference implementation paces: the co-signer's phone completes and
sends them one after another, 25 at a time with a short wait between
(`completeAndSend` in `app/src/wallet/commitments.mjs`). It stops at the first
that cannot be sent, or when the settling time ends. What has been sent is on
the chain, so starting again goes on from there and never sends one twice.

A purchase of more than 500 payments is completed from a computer instead, with
the command-line tool and the co-signer's own Bitcoin node
(`complete --node`, `method/tool/big.mjs`; what it needs is in
`running-your-own.md`, "A large purchase"). It applies the same checks to every
commitment. It signs them all, keeps the signed payments on that computer, and
hands them to the node a minute's worth at a time, spread over half the settling
time left unless told otherwise. If network fees rise above what any of those
left pays, **all of it waits** for them to fall: sending only those that pay enough could
leave the purchase part paid. Before carrying on after a stop it reads the rules
again, and sends nothing for a purchase that has been cancelled or declared dead. If it stops, it carries on from the payments it kept,
without the co-signer's words. A signed payment can only pay the seller, so a
copy of that file is no danger to anybody. It doesn't post each completed payment
to the relays: step 3 is for small purchases, and here the chain is the record.

### Pacing is not optional

One transaction per supporter means a hundred thousand supporters is a hundred
thousand transactions — roughly nineteen blocks' worth of the entire Bitcoin
network's capacity. Dumped at once, that is a large fraction of global blockspace
bidding against itself and pushing the fee rate up for everybody, including us.

Paced across days and into quiet hours, it is unremarkable. The spec therefore
treats pacing as part of settlement rather than an optimisation.

### Oversubscription

More may be committed than is needed. Commitments are settled **in submission
order** until the target is met, and then no further.

Unsettled commitments are harmless: those coins never moved.

Nothing proves when each commitment arrived: the time on a relay post is
whatever its poster says. So **the co-signer is the judge of the order**
(decided 18 December 2026): its software lists the commitments posted while the proposal was
gathering, earliest first by the time each carries (ties by payment id),
completes them in that order and stops at the target. The completions are
signed and public, so anybody can see who got in. What nobody can prove is that
the times were honest or that the co-signer followed them exactly: that is the
same trust already placed in the co-signer to sign only what the rules allow,
and it is spread when the co-signer is several keys.

### If the network refuses a payment, the co-signer stops

**Before anything is sent**, the co-signer's software reads the lowest fee rate
the network takes that day. A commitment paying less is left out, and the
reserve is used in its place. If the rest don't reach the target, or the rate
can't be read, nothing is sent.

Payments are sent in submission order. Fees can still rise once sending has
started. If the network then refuses one, that
payment will not arrive and the purchase is now short by it. The co-signer
sends no more: every further payment would be a member's money paid toward a
purchase that is no longer funded. The ones already sent cannot be recalled,
which is why this risk is stated in "Fees" below and is not closed by it.

### What the co-signer adds up before signing

Before completing anything the co-signer checks every commitment again and
adds the total up again, from those that still pass **and that the keys in
hand can complete**. A lock names one co-signer key, and a Crowdlock whose key has
been changed has locks naming each. So one purchase may need more than one key,
and the co-signer needs the words of every key the plan's locks name. A
commitment whose lock names a key there are no words for is left out of the sum
and the reserve used in its place. If what is left falls short of the target,
nothing is completed. Completing the ones that can be and skipping the rest would send
members' money to a purchase that stays short.

## Fees

The fee is fixed by the owner's signature and cannot be changed afterwards
without signing again.

- Commitments are signed at an **ordinary prevailing rate**, with a modest
  allowance for the window — something like the rate that would have cleared over
  the past month, rather than the rate at this minute.
- **No high multiple is mandated.** Mining is an auction. If our transactions are
  the bulk of what is in the mempool, only their ordering relative to each other
  matters, and a uniform multiple over everybody raises nothing but the miners'
  income. It would also raise the clearing price for every other user of the
  network for as long as settlement ran.
- **Stragglers are accelerated by the recipient**, not the supporter. Every
  commitment pays an output to the destination, so whoever controls that output
  can spend it in a child transaction carrying a high fee, which obliges a miner
  to confirm the parent in order to collect it. The decision is made at
  settlement with the real fee market visible, by the party that wants the
  purchase to complete, and it publishes what it spent.
- One such acceleration can rescue roughly two dozen stuck transactions, so a
  large rescue is itself many small ones.
- **A stuck commitment is not lost.** It is unconfirmed, still valid, and
  confirms when the market calms.

## Failure

If the target is not met by `closes`, the proposal fails.

**Failure requires no action by anyone.** The co-signer does not sign, so every
commitment in the pile stays permanently inert. The default outcome is the safe
one, which is the correct way round.

The co-signer **publishes a signed notice** declaring the pile dead, and does not
complete any commitment after `settles_by`. The notice is this sentence, signed
by the native segwit address of the Crowdlock's newest co-signer key (the last
in `cosigner_keys`), the same way a member signs the declaration. An older key
stays listed only so that locks made with it still count; it says nothing
about proposals, so a key retired because it was lost or stolen cannot declare
one dead:

```
I declare proposal <proposal hash> dead: it did not reach its target, and I will complete none of its commitments.
```

Like the membership and destination statements, **this English is a protocol
constant**: a verifier rebuilds it byte for byte, so it must never be
translated. Show a translation beside it; sign the constant.

### Cancelling

A deal can fall through before anything is paid. **The co-signer cancels a purchase by
revoking the address it pays** (destinations format, "Revocation"), in a new
revision of the signed rules. A proposal is cancelled if an entry revoking its
destination has an `added` time between its `opens` and its `settles_by`.

- **Only before anything has been sent.** Software refuses to cancel once one payment
  has gone, or if it can't tell: stopping then would leave some members having paid
  towards a purchase that can't happen.
- **It stops every open proposal paying that address**, and it is for good. Listing the
  address again doesn't bring the proposal back. A new one can pay it once
  the new entry has waited its full time.
- **It can't undo a signature.** The commitments stay valid until each lock
  opens, as in "The residual risk" below. A reader says "the co-signer will not send
  this", never that a commitment was deleted.
- Its commitments stop counting, and new ones are refused.
- **A payment sent after it was cancelled is still shown**, beside the cancellation. It is
  evidence the co-signer broke its word.

This gives the co-signer no new power: it could always decline to sign. It tells
everybody that it has.

### The residual risk, stated

A commitment stays technically valid while the coin it spends is unspent. A
**dishonest** co-signer could therefore complete a commitment belonging to a
proposal that closed unfunded.

Bitcoin cannot prevent this without covenants, which the network does not have.
What bounds it:

- The destination can only be the one the supporter signed for, which is on the
  published list. It is a premature payment to a named recipient, not theft to a
  stranger.
- Whether the target was met is publicly checkable from the pile, and the
  co-signer has published a signed notice saying it was not. Completing it
  afterwards is provably a breach by a named keyholder.
- **The supporter's backstop is their lock's expiry.** At that date they can move
  the coin alone, and every outstanding commitment over it dies instantly and
  permanently.

It follows that **a longer lock carries a longer tail of this exposure than a
short one**. Longer locks get more weight and more exposure. That belongs on the
page where a supporter chooses a lock length, not buried here.

## Where the pile lives

On the Crowdlock's relays, and nowhere else. Members post commitments there, the
co-signer posts what it completes, and a failure notice if there is one. Every
reader builds the pile for itself (`method/js/pile.mjs`), so no server or
website keeps it and nobody can quietly drop one.

**Anybody can post there**, so what a reader does with what it finds matters. In
this order:

1. **Read back to when the proposal opened,** page by page, not only a relay's
   newest posts: enough junk would push a real commitment off the first page. If
   no relay could be read to the end, say the figures may be incomplete, and
   complete nothing.
2. **Leave out anything posted outside the gathering window,** before comparing
   copies. The time on a post is its poster's. A stranger can post a member's
   commitment again dated before the proposal opened, and it must not count as
   the member's earliest.
3. **Keep only a commitment whose lock is on the register** with exactly the
   terms the record gives, whose owner may back this proposal.
4. **Check the lock's owner signed it.** This needs the amount of the coin it
   spends: one question to the chain for each lock, however many records name
   it. Judge each post as it stands. The owner's signature covers the payment,
   not the remainder lock written beside it, so a copy naming another remainder
   lock is refused and the member's own is not. The same payment written another
   way is the same payment: its id is the same.
5. **Only now limit how many are looked at for one lock** (the reference code: 100).
6. **Check each in full** (commitment format), and count one commitment for each
   coin, the earliest.

A reader that could not ask the chain about a commitment says so, and completes
nothing until it can: it may be a payment already on its way.

Until 21 December 2026 the limit came before the signature. Twenty junk records
naming a member's lock, dated earlier, used up its places, and the member's own
commitment was never looked at on any phone.

A **failure notice** counts only if the newest co-signer key signed it, and only
once the proposal has closed: while it is gathering it cannot have failed. A
reader shows a notice against a pile that reaches its target as contradicted,
not as a failure. A payment made after a notice still counts as paid, because it
is evidence the co-signer went back on its word.

Relays drop posts, some after about a month, so readers give back the original posts
a purchase stands on, to any relay that has lost them, until its settling ends. A proposal
should still gather and settle within weeks. The recommended windows come to 42 days.

## Verifying a commitment

Anyone, with no permission and no account:

1. Check the signature is valid for the lock it spends.
2. Check the lock address re-derives from the owner key, co-signer key and
   locktime, exactly as the lock format specifies.
3. Check the coin is **still unspent, and has confirmed**, and that the lock
   stays shut until more than a week after the proposal's settling ends. A supporter whose lock has lapsed may have
   taken it home, which voids their commitment.
4. Check the destination matches the proposal, and that the proposal's destination
   is on the published list.
5. Add up the commitments that pass.

## Figures that must not be published

- **A combined total across proposals.** The same coin may be committed to two
  live proposals, so summing them double-counts. Each proposal's own total is
  honest; their sum is not.
- **A proposal's total as though it were settled.** Until broadcast, it is a pile
  of signatures, not money that has moved.

## Amendments

This document is versioned and may change. The declaration cannot. If the two
ever appear to conflict, the declaration governs and this document is wrong.
