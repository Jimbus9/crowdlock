# Counting rule

**Version 1 · 24 October 2026**

**11 November 2026:** no total of lapsed money is published (it was to be published separately). The counted total is unchanged.

**17 November 2026:** says what had been assumed: a record on the register is counted only if it really is a lock of this Crowdlock, and a lock's member is worked out from its owner key, never read from the record.

**22 December 2026:** a lock counts only if it was made to run for at least the shortest length its Crowdlock offers ("The shortest lock that counts"), and not if it was made with a co-signer key already retired ("Locks under a retired key").

**30 December 2026:** how the figures of a very large Crowdlock reach a phone ("A very large Crowdlock"). What counts is unchanged.

How every number this movement publishes is computed. Two people applying this
document to the same public data must reach the same answer. If they do not,
this document is at fault and should be corrected.

Principle 10 of the declaration: no figure is published that cannot be checked
by a stranger. This is the document that makes that possible.

## The unit of account is bitcoin

The authoritative figure is in **BTC**, never in a national currency.

A figure in money may be shown alongside it — pounds here, whatever is local
to an instance elsewhere — and when it is, it must be marked as an indicative
conversion at the time of display. It is never the headline and it is never
archived as a fact.

The reason is not ideology. Priced in pounds, an ordinary fall in the bitcoin
price appears to shrink the movement while the target stands still, and nobody
whose money is locked can do anything about it. Priced in bitcoin, the movement
holds exactly what it held yesterday, and what has changed is the cost of the
thing it is trying to buy. The second description is the true one, and it keeps
a price source out of the only number that has to be beyond argument.

## The three states of a lock

Read directly from the blockchain, never from any record we keep.

| State | Condition | Counted |
| --- | --- | --- |
| **Locked** | Coins present at the lock address, locktime in the future | **Yes** |
| **Lapsed** | Coins present, locktime reached | No — and no total of it is published |
| **Withdrawn** | Coins no longer at the address | No |

**Lapsed money is not counted**, whether or not the owner has moved it. On the
date a lock reaches, the owner can spend those coins with a single signature,
which makes them indistinguishable from any other coins somebody happens to
own — and counting those would return the headline figure to meaninglessness.

**No total of lapsed money is published.** The counted total is the figure:
only locked money, and a lock that lapses shows as a fall in it, so nothing
that counts against the movement is hidden. A second figure of uncommitted
money beside it would read as "plus this much more" — the inflation this rule
exists to prevent. The owner of a lapsed lock still sees it as lapsed in their
own client, and every lock is public on the chain, so anyone who wants the
number can work it out; it is simply not a headline. A Crowdlock that wants to
chase renewals can compute it for itself.

## The committed total

```
committed = Σ (confirmed balance of every lock address in state "locked"
               whose balance is at least the minimum, and which was made
               to run for at least the shortest length on offer,
               with a co-signer key not yet retired)
```

- Balances are read from the blockchain at a stated moment, and the moment is
  published with the figure.
- **Unconfirmed transactions do not count.** A lock counts from its first
  confirmation.
- **A balance must be readable however many coins sit at the address.**
  Public block explorers refuse to list the coins at an address holding more
  than 500, and anybody can send that many tiny coins to a published lock
  address. A reader that is refused works the coins out from the address's
  history instead: every output paying it that nothing has spent.
- Each lock address is counted once. An address appearing twice in the register
  is counted once.
- **Only a real lock is counted.** A register is a file, and a file can say
  anything. A record counts only if its address is the lock its own stated
  terms make (lock format, "Verifying a lock"), its co-signer is one of
  this Crowdlock's keys, and it is dated by a date: a record dated by a block
  height is not a lock on any real network (lock format, "Locktime"). Anything else is not a lock of this Crowdlock, however
  much money sits at the address it names, and the blockchain is not asked
  about it.

## The minimum

**Each Crowdlock sets its own minimum**, in its published file
(`minimum_counted_lock_sats`). For example, The Kop Fund's is **200,000 satoshis**
(0.002 BTC). A lock below its Crowdlock's minimum does not count towards the
committed total.

A smaller lock is not invalid. It is still the owner's, still locked, and
still published; it is only left out of the total.

Expressed in satoshis rather than pounds so it does not drift with the price.
Its only purpose is to stop a large number of worthless locks inflating the
figures — at a level like The Kop Fund's, faking ten thousand of them would cost real
money. A Crowdlock choosing its own should pick a figure with the same effect
for the size of crowd it expects.

**Changing it.** The minimum may be revised, in a published amendment to this
document carrying a reason and an effective date, so that anyone can recompute
the totals under both the old rule and the new one and see exactly what the
change did.

**Existing locks are grandfathered.** A raised minimum never disqualifies a
lock that qualified when it was made. Otherwise a price movement could silently
remove supporters from the count, which would be the opposite of the point.

## The shortest lock that counts

**A lock counts only if it was going to stay shut, when its first bitcoin
arrived, for at least the shortest length its Crowdlock offers**
(`lock_lengths_years`), less 30 days for the time coins take to be sent and to
confirm. Clients only offer those lengths, but anybody can make a lock by hand
and post it. Without this, somebody with a lot of bitcoin could lock it for a
week, make the total jump, and take it home again.

- **It is measured from the block the first payment to the lock arrived in.**
  Not from today: a one-year lock counts in full until the day it opens. And
  not from the date on the record, which is said by whoever posted it.
- **Topping up a lock doesn't stop it counting.**
- **What a purchase leaves over still counts.** Part of a lock may be committed
  and the rest paid into another lock of the same owner's, opening no earlier.
  If every coin in that payment came out of the owner's locks before their dates,
  and each of those ran long enough, so does the new one.
- **A history too long to read in full doesn't disqualify a lock.** Anybody can
  send payments to a lock's address.
- **A longer lock than any on offer counts** like the rest.

A shorter lock is not invalid. It is published, and can back a proposal under
the same rule as any other: it must stay shut until more than a week after settling ends. It is
only left out of the total.

**One way round it is known.** Somebody could put a small amount into a one-year
lock and add a large one in its last week. They would have to have planned it
most of a year ahead, and the chain shows it.

**The shortest length can't be raised later.** Locks already made at it would
stop counting. Software should refuse to sign rules that do it.

## Locks under a retired key

A Crowdlock can change its co-signer key. The older key stays listed, so locks
already made with it go on counting. The signed rules record when each older key
was retired (`cosigner_retired`), and **a lock naming one counts only if its first
bitcoin arrived before that**, or within a day after, for a payment already on its
way. Otherwise whoever came by a retired key could make locks that count and open
them early. Such a lock can't back a purchase either.

It is measured from the chain, with the same allowances as the shortest lock:
top-ups, what a purchase leaves over, and a history too long to read don't
disqualify one. A key with no time against it has no limit.

## The member count

Two different numbers, and they must never be conflated.

**Signatories** — registrations that verify. Costs nothing to obtain, so it is
a measure of agreement rather than commitment, and it must never be presented
as a financial figure.

**A signatory count must never be a headline figure, and the reason is not
modesty.** Anybody can generate keys and sign the statement as many times as
they like, for nothing, so the number can be inflated to any size by one
person with a script. Worse, every such signature is *valid*, so there is no
honest way to remove them afterwards: doing so would mean an operator deciding
which real signatures count, which this specification does not permit anywhere
else. The defence is therefore structural rather than a guard — give the number
no prominence worth attacking, and lead with figures that cannot be forged
because each one costs real money and a real transaction. Publish every
signature in full regardless, so anyone who wants to count them can.

**Committed members** — distinct members holding at least one lock in state
"locked" that counts towards the total. A member here is an address on the register
whose signature verifies against the version of the declaration it joined
with; an address listed with a signature that does not verify is not one,
however the register file lists it. This is the figure to quote alongside the
committed total, because the two describe the same group of people.

Derived with no extra data, because the key that signs the declaration is the
key that owns the locks:

```
member(lock) = P2WPKH address of hash160(lock's owner public key)
committed_members = count of distinct member(lock) over all counted locks
```

The member is always worked out this way, from the lock's own key. The record's
`member` field is a convenience for readers and is never what is counted.

A lock whose derived address is not on the register is counted in the money and
not in the members. It is somebody's lock either way, and the money is the
figure that matters; silently discarding it would understate the total.

Where only one figure is given, it must be the committed one, and it must be
labelled.

## A very large Crowdlock

A phone works out every figure for itself, from the relays and the chain. With a
hundred thousand members it can't: that is days of questions. So from **2,000
members or locks** the co-signer's computer applies this document, with its own
Bitcoin node, and signs what it found: **the count**. A phone shows the count's
figures, and says that they are the co-signer's and when they were made.

This means taking the co-signer's word for more than before, so the count is
made to be checked (`method/js/tally.mjs`):

- **It is tied to its whole list**: every lock that counts and every commitment, whose
  it is and how much. The list is cut into pages, each named by the hash of what it
  says. A page of pages gives, for each, its name, its first entry, how many entries it
  has and what they come to. The count signs the top one. No entry can be changed, and
  no page can claim more than its entries hold.
- **Each member's phone looks up its own commitments** and says if they are missing.
- **Each phone picks a few entries at random and checks them in full**, against the
  relays and the chain. An entry is picked as often as its share of the money. If a
  tenth of a count were invented, a phone picking three would hit it about one time in
  four, and a hundred phones would be all but certain to. A phone that can't confirm one
  it picked says so.
- **Anybody with a computer can count it all again**, from the same records and the
  chain, and nothing about the count is needed for that.

What it can't show a phone: every early release by the co-signer. A phone in a
Crowdlock this size checks its own locks for those, and says so.

**Saying it is very large doesn't make it so.** Otherwise the co-signer of a small
Crowdlock could have phones stop adding up for themselves. About once a week a phone
reads the records as for any other Crowdlock. If at least half the relays could be read
to the end and they hold fewer than 2,000 members and locks, it ignores the count.

**The co-signer's count decides nothing.** What makes a lock or a commitment count is
the same, and before a purchase is completed every commitment is checked again.

The count is a Nostr event of kind 3713 labelled `c` with the Crowdlock's fingerprint.
Its content is `type` (`count`), `body`, `address` and `signature`. `body` is JSON in a
string, so that the exact words signed are there: `at` (seconds), `members`, `locks`,
`lockers`, `sats`, `root`, and for each proposal its `hash`, `count`, `sats`, `sent`,
`sentCount`, `paid`, `paidCount` and `root`. The signature is a Bitcoin signed message
by the newest co-signer key, over

```
<declaration fingerprint>|count|<sha256 of body>
```

A `root` is `[name, first entry, entries, sats]`, or `null` for an empty list. A page is an
event of kind 3713 labelled `h` with its name, whose content is `{"list": [[member's
address, id, sats], …]}` or `{"pages": [[name, first entry, entries, sats], …]}`. An id is
the first 32 characters of a lock's address or a payment's id. Entries are in order of
`address id`, and none comes twice.

## There are no vote tallies

Spending is not decided by a vote, so there is nothing to tally. A supporter who
wants a purchase signs their own coins into it; one who does not, does nothing.
Declaration principle 6 — *spending is weighted by what each member has
committed* — is satisfied by arithmetic rather than by counting, which removes a
step that could be got wrong or argued over.

An earlier version of this document specified vote weights measured at a declared
block height. That machinery was inherited from a design in which money sat in a
pool and somebody had to be told where to send it. Nobody holds anybody's money
here, so there was nothing left for it to instruct.

How a proposal is published, funded and settled is in the **proposal and
settlement format**. What this document still governs is the only figure that
matters to it: the running total of commitments, which is computed from the
published pile of signatures rather than from the chain, and must never be summed
across proposals.

Influence cannot be rented in any case, because committed money cannot be
borrowed for an afternoon. That is why no decay curve, holding-period formula or
anti-gaming measure appears anywhere: the lock already does that work.

The one place a genuine ballot survives is **directing the club** — one member,
one vote, inside the society's own rules, because a decision that moves no money
cannot be funded. That exists only once a stake does, and is not specified here.

## Figures that must not be published

- **Holdings.** Bitcoin a supporter merely owns, however much of it there is.
- **Intentions.** Pledges, promises or expressions of support not backed by a
  lock.
- **A peak or record figure.** Only the present matters. A record flatters and
  is not load-bearing.
- **Any money figure presented as authoritative** rather than as an indicative
  conversion at a stated moment.

## Amendments

This document is versioned and may change. The declaration cannot. If the two
ever appear to conflict, the declaration governs and this document is wrong.
