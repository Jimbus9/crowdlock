# Running your own

**Version 1 · 24 October 2026**

**11 November 2026:** "Publish the figures you would rather not" no longer lists lapsed locks; no total of lapsed money is published (see the counting rule).

**14 November 2026:** "What every Crowdlock shares" (formerly "The one condition that is not negotiable") was reworded. The rule is unchanged: a Crowdlock pays no financial return. The wording now also says what contributors do get.

**15 November 2026:** a Crowdlock may publish later versions of its declaration (`declaration_versions`); see the registration format, "Versioning". A new section, "Publishing a new version of your declaration, by hand", says how to do it without the app.

Everything here is free to copy, for any club, any sport, or any cause that fits.
Copying it is not tolerated, it is the intended outcome. Nobody needs permission,
nobody needs to tell us, and nothing is owed to anybody if it works.

This document separates the **method** — which is general — from **this
instance**, which happens to be about buying a stake in Liverpool Football Club.

The method is called **Crowdlock**. It is a set of published rules, not a
program: anyone can build software that follows them, or follow them with an
ordinary wallet and no app at all. An instance is *a* Crowdlock, the way a
particular society is a co-operative. **The Kop Fund is a Crowdlock.** Yours
will be another, with its own name and its own declaration.

## Crowdlock is seven documents, plus your own declaration

| | Document | General? |
| --- | --- | --- |
| 1 | The declaration | **No — yours will say something else entirely** |
| 2 | Registration format | Yes |
| 3 | Counting rule | Yes |
| 4 | Lock format | Yes |
| 5 | Proposal and settlement format | Yes |
| 6 | Commitment format | Yes |
| 7 | Published destinations format | Yes |
| 8 | Signed Crowdlock file | Yes |

The declaration is the only one that is *about* anything. The other seven describe
a mechanism: how a crowd of strangers can commit money towards buying something,
with nobody ever holding anybody else's money, and no way for anyone to be made
to pay.

Write your own declaration. Keep the seven.

## What Crowdlock is for

**A crowd buying an asset it intends to hold permanently and never take income
from, without a custodian.**

A football club is one example. A pub, a piece of woodland, a local newspaper, a
building, a windfarm, a shuttered factory — all the same shape. What matters is
that there is a thing, a seller, a price, and a large number of people who would
each put in a small share and want the thing itself, not a profit.

### What every Crowdlock shares

**A Crowdlock is not a financial investment, and it pays no financial return.**
No dividend, no interest, no profit share, no buyback, no appreciation anyone
can cash in.

What contributors do get is real: the thing they set out to fund, and a say in
it. Each person's money only ever goes to a purchase they sign themselves.

If you want to pay people a return, you need a different, regulated setup. In
most countries that is a collective investment scheme, and the design here has
none of the protections such a scheme is required to have. Take proper advice
rather than copying this.

The whole design leans on this. It is why nobody needs to be trusted
with a pot of money, why there is no custodian, and why the thing cannot quietly
become somebody's business.

## What Crowdlock is bad at

Said plainly, so that nobody adopts it for the wrong job:

- **Small amounts.** On-chain fees and on-ramp costs make small commitments poor
  value — somewhere around a couple of hundred pounds, dollars or euros is where
  it starts to make sense, and it cannot sensibly do a tenner. The threshold is
  set by the fee market, not by us, so check it against the fees of the day
  rather than trusting this sentence.
- **Speed.** A proposal takes weeks by design and settlement is paced across
  days. It cannot react to an opportunity that closes on Friday.
- **Vague goals.** It needs an identifiable seller, a price, and an address that
  can be published in advance. "Fund our campaign" does not fit.
- **Anybody who might need their money back on demand.** A lock is a lock.
- **A trickle rather than a target.** Crowdlock funds something with a price: a
  stake, a building, a year's costs written as a figure and a date. It has no
  notion of a standing order, so it cannot be a subscription. A charity's whole
  year *can* be a target. "A bit each month, forever" cannot.

## What the money may be spent on is your declaration's business

The Kop Fund's declaration says committed money buys and holds a stake, so its
running costs have to come from somewhere else. **That is a rule The Kop Fund
wrote for itself, not a limit of the method.**

A Crowdlock whose declaration says it funds an air ambulance every year, or a
stadium expansion once a stake is owned, is doing exactly what it told its
members it would do. Repeat purchases are a normal shape. So is running several
Crowdlocks side by side, each with its own declaration and its own register,
which is what the instance files are for.

What stays the same is the part every Crowdlock shares: **no financial
return.** A donation is not a return, and neither is watching the thing you paid
for get built.

One warning for anyone funding something they only partly own. If supporters
hold two per cent of a club and then pay for a stand, ninety-eight per cent of
what they paid for belongs to the people they were trying to counterbalance. The
stand may well be worth building anyway — but that is a transfer, it should be
named as one, and a declaration that permits this should say so where its members
will read it.

## What your instance must publish

The general documents are written against parameters rather than fixed
numbers. Publish your values for all of these **in one file, signed by your
co-signer key** (`signed-file.md`), and your instance is fully specified. The
Crowdlock app or the command-line tool writes the file, signs it and posts it to your relays. **That
signed file is the only thing that says what your rules are.** A website is
yours to have, to explain and to invite people, but no software takes a rule from
one.

| Parameter | What it is | This instance |
| --- | --- | --- |
| `name` | What your Crowdlock is called | The Kop Fund |
| `declaration` | Its title, version, file and SHA-256. **The SHA-256 is your instance's identity** | Supporters' Declaration v1, `declaration-v1.txt`, `3a0a0bca…6209b96` |
| `declaration_versions` | *Optional.* Later versions of the declaration, oldest first, each with its file, SHA-256, date and a one-line reason. The newest is the one new members sign; the founding SHA-256 stays your identity. See the registration format, "Versioning" | Left out: there is only version 1 |
| `network` | Which chain | `mainnet` |
| `unit` | Unit of account for every published figure | `BTC` |
| `lock_lengths_years` | The fixed options a member may choose. Whole years on real bitcoin; a test Crowdlock may offer fractions (an hour is `1/8766`) so a lock can be made and taken home in one sitting | 1 or 3 |
| `minimum_counted_lock_sats` | Below this, a lock does not count towards the total | 200,000 |
| `cosigner_keys` | Public keys for the lock's purchase exit | Two: `03f67aa1…4a015149`, which new locks use, and `03811ead…9c86baf68b`, retired but still listed for the lock that names it |
| `cosigner_xpubs` | *Optional.* Each co-signer key's xpub, so members with a hardware wallet can lock (see below). Each must stand for one of `cosigner_keys` | One for each key |
| `cosigner_retired` | *Optional.* For each older co-signer key, the time (Unix seconds) it stopped being the one new locks use. A lock first paid after that, naming it, doesn't count. The app and the command-line tool write it when a key is changed, and never change it | 23 December 2026, for the older key |
| `gathering_window_max_days` | Longest a proposal may gather; each proposal chooses within it. Your choice; we recommend 28, long enough to reach supporters who only look now and then | 28 |
| `settlement_window_max_days` | Longest settlement may take after that. Your choice; we recommend 14, room to pace the sending | 14 |
| `destination_wait_days` | How long a destination must be public before a proposal may name it. Your choice; we recommend at least 7 on real bitcoin. A test Crowdlock may use 0 | 7 |
| `max_commitment_fee` | Fee cap on a commitment, as a fraction of the amount committed. At most 0.05 | 0.02 |
| `register` | *Optional.* Where a website of yours keeps a spare copy of the members' records, as `{ "registrations": "registrations.json" }`. Phones may read it. Each record is checked, so a copy can be old but can't lie | `registrations.json` |
| `disclaimer` | Optional. Shown on your register page | Not affiliated with Liverpool FC |
| `relays` | One to ten public Nostr relays: where the signed rules live, and where members post registrations, locks and commitments. No endpoint, account or key in the path | Five |
| `spare_relays` | Optional. More relays, read as well, and published in advance so nobody picks a replacement on the day | Two |
| `proposals`, `destinations` | Your proposals and your destinations list, signed in with everything else (`signed-file.md`) | None yet |

Choose them deliberately. Shorter windows suit a smaller, more connected crowd; a
higher minimum suits fewer, larger contributors; a longer destination wait suits
a larger purchase.

Nothing about any one Crowdlock is written into the code, so the same software
serves every instance. `checkCrowdlock` in `method/js/crowdlock.mjs` is what
every phone applies to a file: that it is complete, that its declaration really
hashes to the fingerprint it claims, and that every value is one a Crowdlock may
have.

## Making a co-signer key

A co-signer key is an ordinary bitcoin key: **12 words of its own** (24 from
a hardware wallet work just as well), at the
first address of a standard native segwit wallet, `m/84'/0'/0'/0/0`. Nothing
about it belongs to any one program, so make it whichever way you trust:

- **The Crowdlock app**, under *Make a co-signer key*.
- **`method/cosigner/generate.mjs`** in this repository, on a computer that is
  offline.
- **The command-line tool**, `node crowdlock.mjs key`.
- **Sparrow or Electrum**: make a new native segwit wallet, write down its
  words, and take the public key of its first receiving address.

The same words give the same key in all of them — the app's tests check this
against the published BIP84 example. Publish only the public key, in
`cosigner_keys`. The words go on paper, twice, one copy kept away from the
other; they are never saved on a device.

**Publish its xpub too.** A hardware wallet such as a Ledger will only sign
for a lock whose keys it is given as xpubs — the longer form a key comes
from — and works the plain key out itself. The co-signer key is the first key
(`/0/0`) of the account xpub at `m/84'/0'/0'`, so the lock is exactly the same
either way: the xpub only lets the device recognise it. The app shows it beside
the key, `generate.mjs` and `restore.mjs` print it, and Sparrow shows it as the
wallet's master public key. Put it in `cosigner_xpubs`; the app and this
repository's tests refuse one that does not stand for a listed key. Without it,
members on hardware wallets cannot lock — nobody else is affected.

**Never use a wallet's own words.** At this standard slot they would make the
wallet's own key, and a lock refuses a co-signer that is its owner.

What the key can do: add the second signature to commitments members have
already signed, to destinations on its list, and sign the rules, that list and the proposals — nothing else. It cannot
take or keep anybody's money. Lose it and no purchase can happen, but every
lock still goes home on its date. Signing, when a proposal is funded, can be
done with the app or the command-line tool, or by any program that signs, because commitments are standard partially signed
transactions in the published format.

## Without the app, or with your own

The app is one program that follows these documents. Nothing in the method asks
which program somebody used, so anybody may write another, for one Crowdlock or
for all of them, and its members, locks and commitments count the same.

**The command-line tool does every job the app does**: one file,
https://crowdlock.org/get/tool/, that needs only Node. For software of your own,
the last column is the code it calls.

| Job | The tool | Another way | In code |
| --- | --- | --- | --- |
| Read a Crowdlock, its total and the co-signer's record | `show`, `read` | | `rulebook.mjs`, `rebuild.mjs`, `counted.mjs`, `pile.mjs`, `release.mjs` in `method/js` |
| Join, or sign a new version | `join` | Sign the line in any wallet that signs messages with a `bc1q` address, and give the tool the signature | `membershipStatement` in `method/js/crowdlock.mjs` |
| Lock | `lock` | Pay the address the tool gives from any wallet | `method/js/lockplan.mjs` |
| Take it home | `home` | | `takeHome` in `app/src/wallet/locks.mjs`, or `buildSpend` in `method/lock/lock.mjs` |
| Commit | `commit` | | `buildCommitment` in `app/src/wallet/commitments.mjs` |
| Make a co-signer key | `key` | `method/cosigner/generate.mjs`, Sparrow or Electrum | |
| Start one, change its rules | `start`, `rules` | | `buildCrowdlock` in `app/src/start.mjs`, `rulesWithSettings` in `app/src/crowdlocks.mjs` |
| Add a destination, a co-signer key, a declaration version | `destination`, `cosigner`, `version` | | The `rulesWith…` functions in `app/src/crowdlocks.mjs`, and `signFileWith` |
| Publish a proposal, complete it, cancel it, or declare it dead | `propose`, `complete`, `cancel`, `dead` | | `app/src/cosigning.mjs` |

### A large purchase

The app and the ordinary `complete` ask a website's block explorer about each
commitment, which is fine for a few hundred. For more, complete the purchase from a
computer that runs its own Bitcoin node:

1. **Before the proposal opens**, install Bitcoin Core, version 25 or newer, from
   https://bitcoincore.org. Put these lines in its settings file (`bitcoin.conf`)
   before its first start, then leave it to download and check the blockchain. That
   takes a day or more. Allow about 50 GB of space for what it keeps.

   ```
   server=1
   prune=20000
   blockfilterindex=1
   ```

2. **While the proposal gathers**, run `node crowdlock.mjs complete "<its link>" --node`
   once a day. It checks everything and keeps its own copy of each commitment,
   because relays drop posts. Until the target is met it stops there.
3. **Once the target is met**, the same command shows the plan, asks for a yes and
   for the co-signer key's words, signs every payment and sends them steadily, over
   days if there are many. Leave it and Bitcoin Core running. If either stops, run
   the same command again: it carries on, and pays nothing twice.

The node answers every question about coins. The explorer is asked only for the
stamp of the destination, whose proof the node checks, and for the history of a
lock that names a retired co-signer key. For a hundred thousand commitments the
computer needs about 4 GB of memory free.

4. **From 2,000 members or locks**, run `node crowdlock.mjs count "<its link>" --node`
   too, about once a day. It adds up the whole Crowdlock and each proposal, and signs
   what it found with the co-signer key. A phone can't add up that many, so members'
   phones show this count, say whose it is, and check a few entries of it each time
   (`counting-rule.md`, "A very large Crowdlock").

### Limits

Two, said plainly. **Committing and taking a lock home need the wallet's
backup words typed into the computer**, because an ordinary wallet can't open a
lock; a hardware wallet does both in the app, not in the tool. And the wallet must
be a standard one whose **first receiving address** is the one that joined.

**A lock can be opened with no Crowdlock at all.** Your backup words (or your
Ledger, in the app) and the Crowdlock's link are enough once its date has passed. The
link carries the co-signer's public keys, and with those the app and `home` find your
locks from your wallet's own payments, when no relay answers too. A lock you paid for
from another wallet isn't found that way: for that, keep the lock's address as well.
The link and the address aren't secret. Never keep them with your words on a phone or
computer.

All of it runs in Node or a browser, under the MIT licence.

**What to post, and how to read it.** Everything goes to the relays the signed
rules name, as Nostr events. The Nostr key that signs an event means nothing: use
a throwaway. What counts is the signature inside, or the chain.

| What | Kind | Tags | Content (JSON) |
| --- | --- | --- | --- |
| The signed rules | 3715 | `x` = declaration fingerprint, `t` = `crowdlock`, `revision` | The bundle (`signed-file.md`) |
| A registration | 3713 | `x` = declaration fingerprint, `t` = `crowdlock`, `m` = the member's address | `crowdlock` (the fingerprint), `type`: `join`, `address`, `signature` |
| A lock | 3713 | the same | `crowdlock`, `type`: `lock`, `owner_pubkey`, `cosigner_pubkey`, `locktime`, `address`, `owner_signature` |
| A commitment | 3713 | the same, and `y` = the proposal's hash | `type`: `commitment`, `tx64`, and `remainder` if it has one. Or the long form: `crowdlock`, `type`: `commitment`, `proposal`, `record` (both in `commitment-format.md`, "Submission") |
| A completed payment | 3713 | the same as a commitment | `crowdlock`, `type`: `completed`, `proposal`, `tx` |
| A failure notice | 3713 | the same as a commitment, `m` = the co-signer key's address | `crowdlock`, `type`: `notice`, `proposal`, `notice` (`address`, `signature`) |
| A count of a very large Crowdlock | 3713 | `c` = declaration fingerprint, `t` = `crowdlock-count` | `type`: `count`, `body`, `address`, `signature` (`counting-rule.md`) |
| A page of its list | 3713 | `h` = the page's sha256, `t` = `crowdlock-count` | The page |

The `m` label, since 30 December 2026, says whose record it is, so that a phone in a very
large Crowdlock can ask for its own. It is only a label: nothing is judged by it, and
one posted without it counts the same.

A registration or lock posted again carries `since`, the day it was first seen.

## The co-signer's record

A lock opens two ways: by its owner alone once its date has passed, or by its
owner and the co-signer together at any time. The second is meant only for a
purchase, but Bitcoin cannot enforce that. A co-signer willing to sign anything
could let members take counted money back early.

What Bitcoin does record is when each lock was opened. Before its date the
owner alone cannot open it, so every spend before the date had the co-signer's
signature, whatever its witness looks like. "Before its date" is by the
network's own clock, the median time of the eleven blocks before the spending
block, not that block's timestamp, which its miner chooses; a lock whose
clock can't be read is reported as not checked, never as clean. So the register page and the app
list every lock opened before its date that sent any of its money somewhere
other than a destination the co-signer could pay at that moment (approved,
stamped and past its waiting period), back into the same lock or a lock of the
same owner on the register, or out as more fee than a commitment may leave.
It is read straight from the chain, the whole of each lock's history
(`method/js/release.mjs`). A co-signer cannot keep one off it.
Choose co-signers who would rather refuse than appear there.

## Putting the key in, and changing it later

**Starting a Crowdlock, in the app or with the command-line tool:** it asks for the public key and will not
go on without one, then signs your Crowdlock's rules with it and posts them to
public relays (`signed-file.md`). No account or website is needed.

**Adding one to a Crowdlock that already exists:** `node crowdlock.mjs cosigner`,
or in the app, open the
Crowdlock, then "Look after it" → "Co-signer keys" → paste its xpub (or the
public key) → "Add this co-signer key". The current key hands over and the new
one signs the next revision of the rules, so both keys' words are needed, once.
The app refuses a key that is not a real public key, is your own wallet's, or
is already there. It never removes one.

**Before you change one, read this.** A lock names its co-signer key inside
the script that makes its address, and that script is frozen the moment the
address exists. So:

- **Removing a key orphans every lock that names it.** Those locks still work
  — the coins are safe and still come home on their dates — but the register
  will no longer count them, because a lock is counted by the Crowdlock whose
  co-signer it names. If your Crowdlock has locks, **add the new key alongside
  the old one** rather than replacing it. `cosigner_keys` is a list for exactly
  this reason.
- **New locks use the newest key — the last in the list**, so the old key stays
  in service only for the locks already made. **Keep its paper**: a purchase that
  includes any of those locks needs the old key's words as well as the new
  one's. When it was retired is recorded in the signed rules, and a lock first
  paid after that, naming it, doesn't count. It can come out of the list once
  the last of them has lapsed.
- **Plan the change for a renewal.** Members re-lock when a lock reaches its
  date anyway, so a key change costs nobody an extra transaction if it rides
  along with that. Twenty early members can be asked directly; twenty thousand
  cannot, which is the real reason to settle the shape of your co-signer
  before you are large rather than after.

**Losing the words is not the same as changing the key.** A lost co-signer key
cannot be replaced for locks that already name it: no purchase those locks
were meant to fund can ever complete, though every one of them still goes home
on its date. That is the whole case for the paper, twice, in two places.

## If the founder or the co-signer disappears

Tell your members this before they lock.

- **Everybody's bitcoin still comes home on its date.** That needs only the member's own
  words or Ledger and the Crowdlock's link. It doesn't need the founder, the co-signer, a
  website or a company.
- **Nothing can come home sooner.** Opening a lock before its date takes the co-signer.
- **No purchase can be completed**, and nobody can change the rules, publish a proposal or name a new
  co-signer key: each needs the co-signer key.
- The rules, the register and the total can still be read for as long as anybody's phone
  posts them again to a relay.

So decide now who would take over. Keep the co-signer's words on paper in two places,
and make sure somebody you trust can find one of them. Whoever holds them can
co-sign, but can't take anybody's coins alone. If there is nobody, say so to your members, and
prefer shorter locks.

## Several Crowdlocks side by side

One app can carry as many Crowdlocks as people add. Three rules keep them apart:

- **Every Crowdlock has its own declaration.** Two sharing one would be the same
  Crowdlock, and nothing could tell their members apart.
- **No two Crowdlocks share a co-signer key.** A lock is counted by the
  Crowdlock whose co-signer it names, so a shared key would let one coin be
  counted twice. The app marks one that names another's key as a copy, and a
  commitment checked against the wrong Crowdlock's rules is refused, so money
  committed to one can never be counted by another.
- **One key across several Crowdlocks links your memberships publicly.** Your
  member address is derived from your key, so anyone can see that the same
  person backs both. That is a matter of privacy, not of safety, and nothing
  stops you doing it. If you would rather the two were not connected, use a
  separate wallet for each.

## Your instance is identified by its declaration's hash

This is not decoration. **Every signature in the method is made over a statement
containing that hash**, so a signature cannot be lifted out of one instance and
replayed into another. A registration proves agreement to *your* declaration, and
a destination approval approves an entry in *your* list.

Two instances that copied the same parameters but wrote different declarations
remain cryptographically separate, with no coordination and no registry of
instances.

## Publishing a new version of your declaration

If your declaration has to change (a solicitor says it must, or you got
something wrong), you publish a new version beside the old one. Your
Crowdlock keeps its identity, its members keep their numbers, and nobody's
lock is touched; members are asked to sign the new version, with no deadline.
The rules are in the registration format, under "Versioning".

The Crowdlock app does this for you (Look after it → New version of the
declaration), and so does `node crowdlock.mjs version`: the co-signer key signs the new text into the rules.
**Nothing needs the app.** The new text's fingerprint can be worked out on any
computer with Node, and does exactly what every phone does:

```
node method/declaration/fingerprint.mjs declaration-v2.txt --fix
```

`--fix` saves the file in the one exact form that is hashed (no spaces at the
ends of lines, plain line endings, one newline at the very end). It prints the
fingerprint and the line members will sign. The entry goes at the end of
`declaration_versions`, with `declaration`, the founding version, left exactly
as it is, and the whole file is signed as the next revision (`signFileWith` in
`app/src/wallet/commitments.mjs`). Start from the current version's text, so
nothing changes that you did not mean to change, and keep the line that says
contributors receive no financial return: it is what every Crowdlock shares.

**Never edit a published version's text.** Its fingerprint is in every
signature made over it. A change, however small, is always a new version.

## About the language

These documents say "supporter", "fan" and "the club" throughout, because the
instance that wrote them is about football. If you are buying a woodland, change
every word of that — it is tone, not mechanism. Nothing in the behaviour depends
on it.

**But two sentences are machinery wearing the clothes of prose, and translating
them breaks your Crowdlock.** Both are strings that get *signed*, and a
signature is only checkable because the verifier can rebuild the exact bytes
that were signed:

```
I agree to the <title> v<version> (sha256:<fingerprint>) and join as a member.
I attest destination entry <n> (sha256:<hash of the line>).
```

**Leave both exactly as they are, in English, whatever language your instance
speaks.** The parts that are yours are already inside them — your declaration's
title, its version, its fingerprint. The English around those is a protocol
constant, like the `|` between fields or the `sha256:` prefix, and it is no more
translatable than they are. Translate the first sentence and every member's
signature stops verifying; translate the second and your destinations list can
no longer be shown to be approved.

This is an uncomfortable rule and it is worth being straight about why it
stands. A signed statement has to be reproducible byte for byte by anyone
checking it, years later, from the published files alone. A translation is a
second possible set of bytes, and once two exist the verifier has to guess —
the same reason the proposal line has fixed fields in a fixed order. There is
nothing stopping you *displaying* a translation beside it, and you should: show
people what they are signing in their own language, and sign the constant.

Three places where the words matter more than style:

- **The two statements above.** Not style at all. Do not touch them.

- The **declaration** is signed too, but differently: its *fingerprint* is what
  goes into the statement, so its words are entirely yours. Write them in any
  language. They are the thing people agreed to.
  Write it as though it will be quoted back at you in ten years, because it will.
- The **principles the other documents refer to by number** are your
  declaration's, not ours. If you renumber, check the references.

## What we would do differently if starting again

Offered because it is cheaper to read than to rediscover:

- **Do not pool money, in any form, however convenient.** Almost every hard
  problem in this project's earlier designs came from assuming a pot had to
  exist. Removing it removed all of them at once.
- **Decide nothing by vote that can be decided by funding.** A vote exists to
  instruct somebody holding money. If nobody holds money, the vote is machinery
  with nothing to do.
- **Put nothing in the declaration that will ever need to change.** Dates,
  numbers, names, procedures and technologies all belong elsewhere. Ours shrank
  by two thirds when that rule was applied, and it got stronger.
- **Publish the figures you would rather not.** Failed registrations,
  proposals that died. A register that only shows good news is not a register.
  (Lapsed money is the exception we chose: the counted total already falls when
  a lock lapses, so nothing is hidden, and a second figure of uncommitted money
  reads as inflation. See the counting rule.)
- **Have several co-signers as soon as there are several people.** One key that
  signs the rules, the destinations and the purchases is one thing to steal. A
  second key held by the same person, for a job the first can hand itself, is not
  a second person: we built that, and took it out.
- **Ask people whether they would contribute before building any of this.** We
  have still not done it. It remains the cheapest and most important untested
  assumption in the whole project, and we would be further along if we had
  started there.

## Licence and warranty

Take it. There is no warranty of any kind. Nobody outside this project has
reviewed the code or the documents, and the only real money any of it has held
is one lock, the founder's own (10 November 2026).

If you find something wrong, saying so publicly helps every instance at once.
