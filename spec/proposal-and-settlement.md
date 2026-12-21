# Proposal and settlement format

**Version 1 · 24 October 2026**

**15 November 2026:** a proposal published under a later version of the declaration names it, and only members who signed that version may commit to it. Version-1 proposals are unchanged.

**17 November 2026:** the relay inbox now checks the owner's signature before it takes a commitment into the pile, and both signatures before it records a completed payment. Nothing about a commitment or a proposal changes.

**17 November 2026, security loop:** a stranger's altered or misdated copy of a member's commitment can no longer keep the member's own out of the pile; the inbox checks the remainder lock and keeps only the parts a commitment has; and a reader looks at a commitment that is only on the relays only if its lock is a real lock on the register. See "Where the pile lives".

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
| `requires` | The amount needed, in the seller's own currency, and what it buys |
| `currency` | Which currency `requires` is in — an ISO 4217 three-letter code, in capitals |
| `target` | The equivalent in bitcoin, at a stated rate and moment |
| `opens` / `closes` | The gathering window. `closes` is a deadline, not a duration |
| `settles_by` | The last date on which any commitment to this proposal may be completed |

`requires` is the binding figure, because it is a price quoted by somebody else.
`target` is an indicative running goal and is restated as the bitcoin price
moves.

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
<instance>|proposal|<destination>|<requires>|<currency>|<document>|<opens>|<closes>|<settles_by>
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
line because, like the price, it is fixed the moment the proposal is written.
**Only a member who has signed that version may commit to it** (registration
format, "Versioning"); a commitment from anyone else is refused.

**The fields are fixed in number and order, and "at a minimum" cannot survive
here.** An optional field is a second possible document, and a second possible
document is a second possible hash. Anything further a proposal wishes to say
belongs in its prose, which is referenced by `document` — the SHA-256 of that
prose — and so is bound into the hash without having to be squeezed into a
line.

**`requires` is a whole number of the currency's minor units** — pence for
GBP, cents for USD and EUR, whole yen for JPY, which has none, thousandths for
KWD — because floating-point money does not hash reliably. **`currency` is an
ISO 4217 three-letter code in capitals.** It is refused in lower case rather
than quietly corrected: silently rewriting what the proposal's author wrote
would mean the document they published and the line we hashed were not the
same bytes, which is the one thing this section exists to prevent.

**The currency field was added on 2 November 2026, and until then this line
had none.** The amount was simply "pence", which made a document that
describes a general mechanism into a British one: a Crowdlock run by
supporters anywhere else could not state what their purchase cost. No
proposal had been written anywhere, by anyone, so the change cost nothing;
after the first one existed it would have invalidated every commitment
already signed. The rule it illustrates is worth more than the fix —
**anything in these documents that assumes one country is a defect, and the
cheapest moment to find it is before anybody has used it.**

Note which way this cuts, because it looks at first like a contradiction of
the paragraph below. A currency belongs in the hash for the same reason the
price does: **once the proposal is written, it never moves.** The thing that
is kept out is the thing that changes.

**`target` is deliberately absent.** It moves with the bitcoin price, and a
proposal whose hash changed every time bitcoin moved would invalidate every
commitment gathered up to that moment. That is precisely the failure that sank
the assurance-contract designs, and it is not being reintroduced through the
back door of a hash.

A proposal whose window closes before it opens, or which settles before it
closes, is refused at construction rather than published and discovered later.

**`requires` is written with a margin.** Some commitments will not settle — a
lapsed lock taken home, a supporter who moved their coins, a transaction that
cannot be confirmed in time. The margin is built into the figure when the
proposal is written rather than handled by a further round of gathering.

**This is not a breach of the counting rule.** That document forbids publishing a
currency figure as authoritative *about the fund*. A seller's price is not a
description of the fund; it is a bill. The distinction matters: our own size is
measured in bitcoin because a price source must not sit inside it, while
somebody else's invoice is denominated in whatever they asked for.

Because every commitment is an independent transaction, a moving price
invalidates nothing. If bitcoin falls, more commitments are needed and the
existing ones still stand. This is the single largest advantage over the
assurance-contract designs considered and rejected, where a price movement
destroyed every signature gathered so far.

## Publishing a proposal

A Crowdlock publishes its proposals in one file, named in its Crowdlock file as
`register.proposals` (for example `proposals.json`). The file is append-only: a
proposal is never edited once listed, except that its `target` is restated as
the price moves.

```json
{
  "format": "crowdlock-proposals/1",
  "instance": "<the declaration's SHA-256>",
  "proposals": [
    {
      "title": "A short name",
      "text": "The proposal in full: what is being bought, from whom, and why.",
      "destination": "<an address on the destinations list>",
      "requires": 12345,
      "currency": "GBP",
      "opens": "2026-12-01T00:00:00Z",
      "closes": "2026-12-29T00:00:00Z",
      "settles_by": "2027-01-12T00:00:00Z",
      "hash": "<the proposal's hash>",
      "target": { "sats": 250000, "rate": "1 BTC = 66000.00 GBP", "at": "2026-11-30T12:00:00Z" }
    }
  ]
}
```

- `document`, in the canonical line, is the SHA-256 of `text` (UTF-8, after
  NFC), so the prose cannot be changed without changing the hash.
- `hash` is the SHA-256 of the canonical line built from these fields and
  `instance`. A reader recomputes it and refuses a proposal whose hash does not
  match its own fields and text.
- Times are UTC, written as above. `closes` is at most the Crowdlock's
  `gathering_window_max_days` after `opens`, and `settles_by` at most its
  `settlement_window_max_days` after `closes`.
- `target` is not hashed. It gives whole sats, the rate used, in words, and when
  it was worked out.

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

Settlement cannot begin until `requires` is met. A co-signer completing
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
`requires` is met, gathering ends and settlement begins. A proposal funded on day
three does not hold anybody for another twenty-five days.

**Commitments past the target are a reserve** (decided 18 November 2026).
Commitments are still taken until `closes`, but the co-signer completes them in
the order they were submitted and stops once the target is met; the last one
may tip it slightly over, since a commitment can't be split. One further back is
used only if the target has been restated upward as the price fell, or one
ahead of it no longer passes its check. A commitment that isn't used is never
completed, and its owner's bitcoin stays in the lock as before. Committing
earns no share of anything: it is money towards the price, and the seller is
paid the price, not whatever happened to be committed.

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

When `requires` is met, and not before:

1. The co-signer verifies the destination against the published list and that
   the target is met. **One judgement for the whole proposal**, not one per
   supporter.
2. The co-signer adds its signature to each commitment. This is software; the
   number of signatures is irrelevant to the time it takes.
3. Completed transactions are **published**, so that anybody can broadcast them.
   Settlement does not depend on any one party staying available.
4. Broadcasting is **paced across days**, and preferentially into quiet periods.

How the reference implementation paces: a co-signer completing a handful (25
or fewer) sends them at once. More than that are published to the relays only,
fully signed, and **nothing broadcasts them yet**: until December 2026 a job in
the Crowdlock's repository did, 25 at a time. A settlement that size needs a
replacement first. Until each payment is on the network the seller has not been
paid.

### Pacing is not optional

One transaction per supporter means a hundred thousand supporters is a hundred
thousand transactions — roughly thirteen blocks' worth of the entire Bitcoin
network's capacity. Dumped at once, that is a large fraction of global blockspace
bidding against itself and pushing the fee rate up for everybody, including us.

Paced across days and into quiet hours, it is unremarkable. The spec therefore
treats pacing as part of settlement rather than an optimisation.

### Oversubscription

More may be committed than is needed. Commitments are settled **in submission
order** until `requires` is met, and then no further.

Submission order is used because it is already recorded, timestamped and public
in the repository, so anybody can verify that the rule was followed. Unsettled
commitments are harmless: those coins never moved.

**A Crowdlock with no repository** (signed rules, `signed-file.md`; decided 18
December 2026) has no record of when each commitment arrived: the time on a
relay post is whatever its poster says. There, **the co-signer is the judge of
the order**: its software lists the commitments posted while the proposal was
gathering, earliest first by the time each carries (ties by payment id),
completes them in that order and stops at the target. The completions are
signed and public, so anybody can see who got in. What nobody can prove is that
the times were honest or that the co-signer followed them exactly: that is the
same trust already placed in the co-signer to sign only what the rules allow,
and it is spread when the co-signer is several keys.

### If the network refuses a payment, the co-signer stops

Payments are sent in submission order. If the network refuses one (a fee
signed weeks ago can fall below what the network takes that day), that
payment will not arrive and the purchase is now short by it. The co-signer
sends no more: every further payment would be a member's money paid toward a
purchase that is no longer funded. The ones already sent cannot be recalled,
which is why this risk is stated in "Fees" below and is not closed by it.

### What the co-signer adds up before signing

Before completing anything the co-signer checks every commitment again and
adds the total up again, from those that still pass **and that the key in
hand can complete**. A lock names one co-signer key, and a Crowdlock may list
more than one (an older key stays listed so its locks keep counting). A
commitment whose lock names another key cannot be completed with this one. It
is left out of the sum, and if what is left falls short of the target, nothing
is completed. Completing the ones that can be and skipping the rest would send
members' money to a purchase that stays short.

### The target is outside the hash, so it is watched

`target` is restated as the price moves and is deliberately not in a
proposal's hash. That leaves it a number whoever can write the proposals file
can change, and it decides whether a reader says "the target is met". A reader
therefore remembers the highest target it has seen for each proposal, and
pauses committing and co-signing, with a warning, when a target falls to less
than half of it. This catches a target cut to a fraction; it does not replace
looking at the price.

**A target must be what `requires` comes to at the rate it states**, within
1% for rounding: `rate` reads exactly `1 BTC = <price> <currency>`, with the
proposal's own currency, and `sats` is `requires` (in minor units) divided by
that price. A proposal file that breaks this is refused. Cutting a target
therefore means stating a price anyone can compare with the market, not quietly
changing one number (decided 18 November 2026). Whoever writes the proposals
file still restates it; a reader that wants more than this checks the stated
price against the market itself.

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

If `requires` is not met by `closes`, the proposal fails.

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

Like the membership and attestation statements, **this English is a protocol
constant**: a verifier rebuilds it byte for byte, so it must never be
translated. Show a translation beside it; sign the constant.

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

In the project repository, submitted the same way as registrations, at
`commitments/<proposal hash>.json` beside the proposals file:

```json
{
  "format": "crowdlock-commitments/1",
  "proposal": "<the proposal's hash>",
  "commitments": [
    { "submitted": "2026-12-02T09:15:00Z", "record": { "proposal": "…", "lock": { … }, "tx": "…" } }
  ]
}
```

Each `record` is a commitment in the commitment format. `submitted` is when the
repository first received it, which is the order oversubscription settles in.

**This part is for a Crowdlock kept in a repository.** One with signed rules has
no pile file: every reader builds the pile from the relays
(`method/js/pile.mjs`). The reference job that kept the file, the relay inbox,
was removed on 21 December 2026 and is in the history of the reference
repository; the rules below are what any such job must do.

The repository's relay inbox keeps this file. It records what arrived and when;
it refuses a commitment whose lock is not on the register, one whose lock is
dated by block height (on any real network), one whose lock
opens before the proposal's settling ends, one that returns a remainder to
anything but the remainder lock its record names (which must be the same
owner's, co-signed by this Crowdlock, and open no earlier), one posted outside the gathering
window, one it first sees more than an hour after the proposal closed (whatever
time the record gives itself, which its poster chooses), a malformed one, a copy, a second for the same coin, more than five per
lock, one whose co-signer's place is not empty, one whose input carries a script of
its own (the owner's signature does not cover it, and the network never takes
such a payment), one spending a coin that has
not confirmed, and one the lock's owner has not signed. A copy is the same
payment, however it is written: the same transaction id. It records a
completed payment only if the owner and the co-signer have both signed it, and
keeps and sends it in its standard encoding. (Anybody can post to the relays:
without those checks a stranger could use up a member's five places with
copies of their own commitment, or post a copy of a completion, written so the
network will not take it, ahead of the real one.) It judges nothing else
about a commitment: **every reader checks every commitment in full** before
counting or completing it (`method/js/proposals.mjs`).

**A refusal is of the record that was posted, and of nothing else.** The
owner's signature covers the payment, not the lock terms and remainder lock
written beside it, and not the time on the post. So the same payment can be
posted again by anybody with those changed. Each such post is judged as its
own record: one refused for what stands beside the payment, or for the time
its poster gave it, does not stop the member's own record being taken. (Until
17 November 2026 a refusal was remembered by the payment alone, so a
stranger's altered copy, dated a second earlier, was refused and the member's
own was then passed over on every pass; and a copy naming another remainder
lock was taken in the real one's place, where every reader refused it.) What
is kept is only the parts a commitment has (commitment format, "The record").

**A reader looks at a commitment that is only on the relays** (posted, not yet
in the repository's pile) only if it could be taken into the pile: its lock is
a real lock on the register with the terms the record gives, and no more than
twenty are looked at for one lock. The rest are strangers' and are not worth a
question to a block explorer, which is how a flood of them used to stop a
phone reading the pile at all.

Two more keys appear as the co-signer acts:

- `completed`: `[{ "txid", "tx", "published", "sent" }]` — each completed
  transaction, **published here so that anybody can broadcast it**. One is
  recorded only if its txid is the txid of a commitment in the pile (a txid
  leaves out the signatures, so a completion and its commitment share it) and
  it carries the owner's signature and the co-signer's. `sent` is when the
  repository broadcast it, or first found it already on the network. The
  repository sends none until those it would send (not `after_notice`) reach
  the target together, and none while any still waiting pays below the
  network's lowest fee rate that day.
- `notice`: the co-signer's failure notice (below), once, if genuine, and only
  once the proposal has closed: while it is gathering it cannot have failed. A
  completion signed by both after a notice is still recorded, marked
  `after_notice`, because it is evidence the co-signer went back on its word.
  A reader shows a notice against a pile that reaches its target as
  contradicted, not as a failure.

Not on a server we run. A collection held by us could have an individual
commitment quietly dropped from it with no way for anyone to prove it happened.
In the repository every submission is timestamped, the history is public, the
whole thing can be mirrored, and censorship leaves a trace.

## Verifying a commitment

Anyone, with no permission and no account:

1. Check the signature is valid for the lock it spends.
2. Check the lock address re-derives from the owner key, co-signer key and
   locktime, exactly as the lock format specifies.
3. Check the coin is **still unspent, and has confirmed**, and that the lock
   stays shut until the proposal's settling ends. A supporter whose lock has lapsed may have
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
