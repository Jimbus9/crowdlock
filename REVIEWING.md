# Reviewing Crowdlock

Crowdlock is a method for a fund that nobody pools money into: each fan locks their own bitcoin in a script only they and a co-signer can spend, and a purchase is funded by each fan signing their own locked coins into it. The Kop Fund is the first instance of it. One real lock exists so far: the founder's own, made on 10 November 2026, before any outside review, by his own choice. This page is for anyone who wants to try to break it before anyone else's money goes in.

**Please review it.** Finding a flaw is the most useful thing you can do here. Being wrong about something in the code is no embarrassment to us; saying nothing is.

## If you have an hour, read these, in this order

1. **The commitment, which is laid out by hand.** A commitment is half a transaction: the owner signs, and the co-signer's place is left empty until settlement. Its last output names the proposal it is for, so the owner's signature covers that too (`spec/commitment-format.md`, version 2). The Bitcoin library we use will not finish half a transaction, so the witness stack is assembled in our own code: `[co-signer's signature, empty, owner's signature, script]`. It is built, checked and completed in `method/lock/commitment.mjs` (`buildCommitment`, `verifyCommitment`, `completeCommitment`) and again in the app in `app/src/wallet/commitments.mjs` (`buildCommitment`, `checkCommitment`, `completeCommitmentWith`). The signatures themselves are the libraries'. This is the code most likely to hold a mistake that costs money.
2. **The lock script.** 79 bytes, two exits, in `method/lock/lock.mjs`. Everything else rests on it.
3. **Where the app keeps recovery words.** `app/src/storage.ts` and `signingAccount` in `app/src/screens/shared.tsx`. The words sit in the phone's keystore and are read only at the moment of signing, behind the phone's fingerprint or face check. This code is new (16 November 2026).
4. **The signed rules, and what a phone accepts from the relays.** This is new (December 2026) and nobody outside has read it. `method/js/rulebook.mjs` decides which copy of a Crowdlock's rules is the real one; `method/js/rebuild.mjs` builds the register, and `method/js/pile.mjs` a proposal's pile, from records anyone can post. `newestSignedFile` in `app/src/crowdlocks.mjs` decides which key a phone starts from.
5. **The specification, as a reader who is not British.** `spec/`. Nobody outside the United Kingdom has read it. A document meant to be copied should state what is true everywhere, or say plainly that the detail depends on where the reader is.

## What is in scope

1. **The lock script.** Two exits only: the owner alone after a date, or owner plus co-signer at any time. Built as `and_v(v:pk(owner), or_i(after(t), pk(cosigner)))`, a 79-byte P2WSH witness script.
2. **Commitments and settlement.** Each fan pre-signs a spend of their lock to an attested destination with nLockTime 0. The co-signer completes them when a proposal is funded. There is no vote.
3. **The lock record checker.** Rebuilds a lock's address from its terms without bitcoinjs, and must match the proven code byte for byte.
4. **The app's wallet module and key handling.** Builds, signs and refuses spends using bitcoinjs-lib and @bitcoinerlab/descriptors; makes new recovery words; keeps them in the phone's keystore.
5. **The Ledger adapter.** The join between Ledger's Device Management Kit and the Bitcoin library, in the app and in the browser.
6. **The signed rules and the relays.** A Crowdlock's file, with its proposals and destinations inside, is signed by its newest co-signer key and posted to public Nostr relays. Each phone checks it, then builds the register itself from the signed records it finds there. That is the only way a Crowdlock runs: no server, website or repository takes part. (Until December 2026 a job on GitHub, the relay inbox, did this. It has been removed.)
7. **The co-signer.** What the key can and cannot do, how it is made, and what its holder is trusted for.

**Not in scope:** the wording of the declaration, the legal and tax position, the governance design, and the website's visual design. Comments on those are welcome but are not what we need most.

## Where each piece lives

| Piece | File |
| --- | --- |
| Lock script and spends (P2WSH) | `method/lock/lock.mjs` |
| Commitments, attestations, proposal line | `method/lock/commitment.mjs` |
| Taproot variant (built, **not in use**) | `method/lock/taproot.mjs` |
| The live run against testnet4 | `method/lock/run-testnet.mjs` |
| What the libraries do with the lock, on a private chain | `method/lock/library-check/` |
| Lock record checker (no bitcoinjs) | `method/js/lockrecord.mjs` |
| Join checker, and later versions of a declaration | `method/js/append.mjs`, `method/js/crowdlock.mjs` |
| Membership signature check | `method/js/verify.mjs` |
| The lock a web page offers a member | `method/js/lockplan.mjs` |
| Proposals, destinations, the co-signer's notice, which posted commitments are worth asking the chain about (browser-safe) | `method/js/proposals.mjs` |
| The co-signer's public record of early releases, and the locks a reader remembers | `method/js/release.mjs` |
| The build workflows, held to "no job that runs libraries can write or see a secret" | `method/js/workflows.test.mjs` |
| The signed rules: signing, handing over, choosing the newest | `method/js/rulebook.mjs`, `signFileWith` in `app/src/wallet/commitments.mjs` |
| Changing signed rules (a proposal, a destination, a key, a setting) | the `rulesWith…` functions in `app/src/crowdlocks.mjs` |
| The register, built from records on the relays | `method/js/rebuild.mjs` |
| Which locks run long enough to count towards the total | `method/js/counted.mjs`, `committedTotal` in `app/src/crowdlocks.mjs` |
| A proposal's pile: sorting members' commitments from junk, and the order they settle in | `method/js/pile.mjs`, `signedByOwners` in `app/src/wallet/commitments.mjs`, `method/js/readback.mjs` |
| Completing a funded proposal and sending every payment | `settleProposal` in `app/src/cosigning.mjs` (what is read again and checked first), `completeAndSend` in `app/src/wallet/commitments.mjs` |
| The command-line tool: the same jobs from a computer | `method/tool/crowdlock.mjs`, published as `get/tool/crowdlock.mjs` |
| How a record is posted and read back | `method/js/records.mjs` |
| Whether a record on a register really is a lock | `lockIsGenuine` in `method/js/lockrecord.mjs` |
| Making and restoring a co-signer key on a computer | `method/cosigner/generate.mjs`, `method/cosigner/restore.mjs` |
| App wallet (keys, spends, relock, commitments, co-signing) | `app/src/wallet/`: `keys.mjs`, `sending.mjs`, `locks.mjs`, `commitments.mjs`, reached through `core.mjs` |
| App: where recovery words are kept and read | `app/src/storage.ts`, `signingAccount` in `app/src/screens/shared.tsx` |
| App: the source of randomness for new words | `app/src/polyfills.ts` (`crypto.getRandomValues` from expo-crypto) |
| App: block explorers, and which one is believed | `app/src/wallet/esplora.mjs`, `explorerFor` in `app/src/crowdlocks.mjs` |
| App: the co-signer's screen | `CoSign` in `app/src/screens/proposals.tsx`, over `app/src/cosigning.mjs` |
| App tests on a private chain | `app/test-chain/` |
| Ledger adapter (app and website) | `app/src/ledgerLink.mjs`, `app/src/ledgerDevice.ts`, `method/ledger-web/` |
| The written specification | `spec/lock-format.md`, `spec/commitment-format.md`, `spec/registration-format.md`, `spec/counting-rule.md`, `spec/proposal-and-settlement.md`, `spec/destinations-format.md`, `spec/signed-file.md` |
| Method overview | `spec/running-your-own.md`, `README.md` |

The real fund's own website, https://thekopfund.org/, runs a copy of the checking code in `method/js/`. A flaw in those files here is a flaw there.

## How to run the tests

**The list of checks that must pass is `.github/workflows/checks.yml`**, which runs on every push. The table below is a guide to it. Install dependencies in each folder first, with `npm ci`. Run from the folder shown.

| Suite | Folder | Command | Needs |
| --- | --- | --- | --- |
| Lock script | `method/lock` | `node selftest.mjs`, `node commitment.test.mjs`, `node taproot.test.mjs` | Node 22 |
| Method checks | the repository root, after `npm ci` in `method/lock` | `for t in method/js/*.test.mjs; do node "$t" \|\| break; done` | Node 22 |
| Co-signer key | `method/cosigner` | `node cosigner.test.mjs` | Node 22 |
| Anchor proofs | `method/anchor` | `node anchor.test.mjs` | Node 22 |
| App wallet | `app/` then `app/test-chain` | `npm ci --ignore-scripts` in `app/`, then `npm ci --ignore-scripts` and `npm test` in `app/test-chain` | Node 22 |
| Live lock on testnet4 | `method/lock` | `node run-testnet.mjs` (resumable; needs free testnet4 coins) | Internet |

Notes:
- Use `--ignore-scripts` for `app/` and `app/test-chain`. The private chain's native database module cannot build in some sandboxes; the test uses a stub instead.
- The app suite runs bcoin, a full node, on a private regtest chain. It does not touch any public network.
- The live testnet run uses mempool.space by default. Set `CROWDLOCK_API` to use another explorer.

## What is proven, and what is not

Be careful not to overstate any of this.

- **Proven on testnet4 (26 October 2026):** the owner alone is refused before the date; the co-signer alone is refused; owner plus co-signer is accepted; the owner alone is accepted after the date. Run with `method/lock/run-testnet.mjs`, against the real network.
- **Proven on a private regtest chain:** the app's wallet can create, fund, restore, send, lock, take a lock home after its date, and relock in one transaction, using bitcoinjs-lib and descriptors. A commitment built in the app is accepted by the method's own checker, completed by the co-signer and mined; one nobody completes leaves the money where it was. The app's commitment checker gives the reference checker's verdict on good and tampered commitments.
- **Tested only against a pretend keystore, not on a phone:** an older install's recovery words being moved into the locked store, and what happens when the phone discards the locked words because its fingerprints changed.
- **Built and tested, but never run on a live network:** the taproot variant. It is not used.
- **Tried by hand on testnet4 (November 2026), not by an automated test:** a proposal funded and settled end to end through the app; a proposal that fell short, declared dead by the co-signer; a Ledger Nano X locking, committing and taking a lock home, in the app and on The Kop Fund's website; a new version of a declaration published and signed again by a member.
- **Real bitcoin: one lock.** The founder locked 0.00250863 BTC on 10 November 2026, until 11 November 2027, from the app with a Ledger. Nothing else has been done with real money: no lock has been taken home, and nothing has been committed or settled. Nobody else should lock real bitcoin until this review is done.
- **Not reviewed by anyone outside this project.** That is why we are asking. The project has read its own code line by line, with an AI assistant, on 16 November 2026: the app's wallet module, its explorer code and its Ledger adapter, and the method's code under `method/lock`, `method/js`, the relay inbox (since removed) and `method/cosigner`. A second AI tool reviewed both repositories separately on 17 November. That is the author checking its own work, not a review. What the two found is listed next, because it shows the kind of mistake this code has had in it.

## What our own reviews found, and what changed (17 November 2026)

Every one of these was reproduced before it was fixed, and each fix has a test that fails on the old code.

- **A commitment could be relabelled for another proposal.** The proposal was named beside the payment, not inside what the owner signed. The payment now carries the proposal's hash in its last output (commitment format, version 2).
- **A commitment could pass every check and never be payable:** an unusual transaction version, a sequence number that sets a waiting period, a high-S signature, an output or a fee too small for the network to pass on. All are refused now.
- **Two commitments spending the same coin both counted** toward a proposal. The earlier now stands, as the spec always said.
- **A register's total believed the register.** Any address a record named was counted. A record now counts only if its address is the lock its own terms make, co-signed by this Crowdlock (`lockIsGenuine`).
- **A destinations list could name its own attestors,** and an entry attested for another Crowdlock was accepted. The attestors are now the ones the Crowdlock's file names, and every entry must carry its fingerprint.
- **The relay inbox never sent a completed payment.** It asked the explorer a question that is answered "yes" for any payment, and marked every one sent. It also took unsigned records: five were enough to shut a member out of a proposal, and a fake completion posted first blocked the real one. It now sends, and checks the owner's signature on a commitment and both signatures on a completion.
- **The website's lock planner used the oldest co-signer key,** not the newest. **Its Commit page believed any "declared dead" notice.** **Its "Check it" button did nothing.** All fixed in The Kop Fund's repository.
- **The app's Take it home needed the Crowdlock's website.** A lock's terms are now kept on the phone, and a lock can be taken home from them when the Crowdlock cannot be loaded.
- **The anchor checker called any proof that named a block finished.** It now checks the block.
- **A commitment's fee was sized for a smaller payment** than the one sent, and came out about a tenth under the rate asked for.
- **An early release could be hidden from the co-signer's record.** The record looked only at a spend's first output, so 330 sats to a listed destination and the rest to the member's own wallet read as a purchase; and it read only the newest page of a lock's history, so 25 small payments to the lock's address pushed an older release out of sight. Now every output must be a listed destination, money staying in a lock of the same owner, or an `OP_RETURN` holding nothing, and the whole history is read (or the record says it couldn't be).
- **A destination's waiting period counted from a date written in the file** (`firstSeen`), which whoever could write the file could backdate. It now counts from the block of a stamp payment carrying the entry and its attestations (`spec/destinations-format.md`, "The waiting period").

## What the second review found, and what changed (17 November 2026, later)

Each was reproduced first, and each fix has a test that fails on the old code.

- **The early-release record could still be dodged four ways.** A spend whose branch selector was the byte `00` (valid in a block, though not relayed) was not read as co-signed; a spend paying everything as fee had nothing to flag; any `add` line in `destinations.json`, attested or not, made a payment read as a purchase; and money could hop to the same owner's lock under a second co-signer key, which nobody watched. Now every spend before a lock's date counts as co-signed whatever its witness, the fee may be no more than a commitment's, a destination counts only if attested, stamped and past its wait at the time of the payment, and money "stays locked" only in the same lock or a lock on the register.
- **A proposal's total counted money that wasn't committed:** coins that hadn't confirmed, and locks that open before the proposal finishes settling. Both are refused by every checker, the inbox and the spec now, and the co-signer's screen adds the total up again before completing anything.
- **A stranger could still use up a member's five places,** with copies of the member's own commitment carrying junk in the co-signer's place, and **could block a completion** with a copy written so the network won't take it. Commitments must leave the co-signer's place empty; copies are told apart by transaction id; payments are kept and sent in their standard encoding.
- **The app believed the register about which locks are yours.** A record labelled with your address showed as your money, and your own lock with another date couldn't be taken home. Only a genuine lock of your own key counts now, in the app and on the website.
- **The phone didn't notice the destination rules changing.** It now remembers the attestors, their number, the waiting period and the destinations list, and pauses committing and co-signing when any of them changes, or the list gets shorter or is rewritten.
- **The real-bitcoin build could be signed from any branch,** in the same job as every npm and Gradle library. Signing is now a separate job running only Android's own tools, in a protected environment, and the certificate must match the one committed in `app/signing-certificate.sha256`.
- **A large enough flood on the relays hid older records for good.** Each pass now carries on from where the last stopped.

## What OpenAI's second review found, and what changed (17 November 2026, evening)

Read against the same commits as the review above; four of its findings were already fixed by it. The other five, each reproduced and each with a test that fails on the old code:

- **The record judged "early" by the spending block's own timestamp,** which its miner chooses, not by the network's clock (the median time of the blocks before). A co-signed early exit in a block stamped just after the date was hidden. It now reads the network's clock for those blocks, and a lock whose clock can't be read is "not checked", never clean.
- **More than one relay page of records in the same second** hid the rest of that second, and the read said it had finished. It now says it hasn't, and the inbox's log says why.
- **A commitment could be backdated into a closed proposal** by its poster. One the repository first sees more than an hour after closing is refused, and readers stop counting commitments that are only on the relays.
- **The committed-member count believed the register's member list.** A member counts only if their signature verifies.
- **A genuine "declared dead" notice was taken while a proposal was still gathering,** and then stopped completions being recorded. It is taken only after closing; a completion after it is recorded as a breach; and one against a pile that met its target is shown as contradicted.

## What OpenAI's follow-up found, and what changed (17 November 2026, night)

Each reproduced on the code then on `main`, each with a test that fails on the old code:

- **A paid total could be inflated by anyone.** Once a commitment was paid, the app skipped the owner's signature on copies of it, and counted each copy as paid again: one 5,000-sat payment showed as 15,000. The signature is now checked whatever state the coin is in, and a payment counts once per transaction id, in the app and on the website.
- **The anchor checker believed the first explorer to answer.** It now asks every explorer, and calls a proof finished only when at least two answer and all agree.
- **The 200-question limit per proposal was 200 per check, so 400.** One budget is now shared by both checks.
- **A destination address in capitals was a second destination** that no payment could match. Bech32 addresses are now kept and compared in their one spelling.
- **The phone could fail to keep a website-made lock's terms without saying so.** It now reads them back and warns on Home when it couldn't.

## What the security loop found, and what changed (17 November 2026, round 1)

A fresh AI reviewer read both repositories at commit `c4eda44`. Each finding was reproduced first, and each fix has a test that fails on the old code.

- **A stranger could make a proposal read "The target is met" with money they could take straight back.** A lock dated by a block height was never compared with the proposal's settling date, on any network. A "lock" dated by a height already passed, which its owner can open alone, counted toward the target in the app and on the website; the co-signer's button went live, and completing would have paid members' money to the seller for a purchase that was never funded. A height-dated lock is now refused on every network but a private test chain, by all three commitment checkers, by the inbox, and by `lockIsGenuine` (so it is not counted in a register's total either).
- **A stranger could shut a member out of a proposal by re-posting the member's own commitment.** The owner's signature covers the payment, not the lock terms and remainder lock written beside it, nor the time on the post. Three ways worked: a copy naming another remainder lock was taken in the real one's place, and every reader then refused it; a copy with its lock's terms changed was refused, and the inbox then passed over the real one, because it remembered the refusal by the payment alone; and an exact copy dated before the proposal opened did the same. The inbox now checks the remainder lock, keeps only the parts a commitment has, and remembers a refusal by the whole record and never by the time on a post. The app and the website tell copies apart the same way.
- **An early release could be taken off the co-signer's record by editing the register.** The record was read for the locks the register lists, and the register is a file the founder, who is the co-signer, can write. Deleting a lock's record, or changing one digit of its date, took its early release off the record. The app and the register page now remember the terms of every lock they have seen, go on checking them, and say when one has gone from the register. (Somebody looking for the first time has nothing to remember: see the limits.)
- **Any Crowdlock could show another's locked bitcoin as its own** by naming its co-signer key or its declaration, and ranked level with it in Find. Find now marks such a Crowdlock as a copy and shows none of the money, when the other is one the app ships with or the person already has; where neither is, both carry a warning. (The root of it is not fixed: see the limits.)
- **The test build ran every library it installed with a token that could write to the repository,** and so could have replaced the real-bitcoin release with another app. It is now two jobs, like the real build: the one that runs libraries can only read. The inbox installs its libraries without running their install scripts.
- **Junk on the relays could stop a phone reading a pile.** Every posted commitment cost the phone questions to the block explorer before anything was checked. A reader now looks only at commitments from real locks on the register, a few per lock.
- **Smaller things.** The two lock-script builders now agree, or both refuse, for every locktime (they differed for 1 to 16 and from 2^32 up, and one accepted nought); and nothing posted to the relays can start a line of its own in the inbox's log.

## What the security loop found, and what changed (17 November 2026, round 2)

A second fresh AI reviewer read both repositories after round 1's fixes. Both findings were reproduced first, and each fix has a test that fails on the old code.

- **A payment that never left a lock was counted as paid.** A payment's id leaves out its signatures. Someone could pay the seller from an ordinary wallet, with the proposal's marker on the payment, and post a "commitment" written around the same payment that claimed to spend their lock. The app and the website read the spent coin's value from the chain without asking whether that coin was ever the lock's, found the payment in a block, and counted it as paid. A seller paying themselves could make a proposal read "funded and paid", and the co-signer's own re-check, which starts from the paid total, agreed and would have completed members' real commitments. A commitment now counts as paid only if the coin it spent was a coin of its own lock (`checkCommitment`, `commitmentPaid` in `app/src/wallet/core.mjs`).
- **A stranger could still shut a member out with a one-byte copy.** The owner's signature does not cover the input's own script (scriptSig). A copy of a member's commitment with one byte there has another transaction id, still carries the owner's signature, passed every checker, and can never be paid. Posted first, it took the coin's place in the pile and the member's real commitment was refused; it also counted toward the target. Every checker, the inbox and the co-signer's completion now refuse a commitment whose input carries a script.

## What the security loop found, and what changed (17 November 2026, round 3)

A third fresh AI reviewer read both repositories after round 2's fixes. Each was reproduced first, and each fix has a test that fails on the old code.

- **Round 1's memory of locks could be flushed.** A reader kept the terms of the newest 500 locks. Once 500 newer records were on a register, an older lock fell out of memory while still listed, and could then be removed unseen. A reader now also keeps a count and a running fingerprint of every lock it has seen, in order: any earlier record removed or changed shows as "the register has been rewritten", and the record is not called clean, however long the register is.
- **501 tiny coins sent to a lock's address made the lock unreadable.** Public explorers refuse to list the coins at an address holding more than 500. The owner could not see the lock or take it home in the app, the Crowdlock's total could not be worked out, a pile holding the lock's commitment could not be read by anyone, and the inbox could never take a commitment from it. The app and the inbox now work the coins out from the address's history when the explorer refuses.
- **Tiny coins also made the app refuse to send, lock or take a lock home,** or build a payment too large for the network, because it spent every coin at an address at once. Coins that cost more to spend than they hold are now left where they are, and one payment spends at most 200 coins.
- **The co-signer's screen counted commitments it could not complete.** With two co-signer keys listed, commitments under the other key counted toward the target, were skipped at signing, and the rest were completed and sent: members' money to a purchase that stayed short. Only what the typed words can complete is now added up, before anything is signed. A lock naming the mirror image of a co-signer key no longer counts as the Crowdlock's at all.
- **A lock could be emptied before its date as fees, a slice at a time,** each slice going "back into the same lock" and each fee within the limit, and none showed. A purchase's fee is now limited by what it pays its destination, as a commitment's is, and the fees of moves that pay no destination are added together.
- **A proposal's target, and the fee limit, could be changed by whoever writes the files, unseen.** The phone now remembers both. A target cut to under half of the highest it has seen, or a changed fee limit, pauses committing and co-signing until the person has looked. (This is a tripwire, not a rule: see the limits.)
- **"Commit more" offered a coin already committed** to the same proposal; the second commitment was signed, posted, shown as committed, and never counted. Such coins are no longer offered.
- **The co-signer's screen said "published" when no relay had taken a completed payment.** It now says so.

## What the security loop found, and what changed (17 November 2026, round 4)

A fourth fresh AI reviewer read both repositories after round 3's fixes. Each was reproduced first, and each fix has a test that fails on the old code.

- **Junk lock records could stop the inbox altogether.** A lock record carries no signature, and each one that named a member's key cost the inbox a question to the block explorer, with no limit. 20,000 of them made one pass longer than the job is allowed to run, on every pass for ninety days: no lock registered, no commitment taken, no completed payment sent. The inbox now asks about at most 200 lock records a pass and 5 for any one owner's key, a different selection each pass, and leaves an explorer alone once it stops answering.
- **A payment the co-signer had sent, not yet in a block, was forgotten.** Its commitment read as void: neither waiting nor paid. In an oversubscribed proposal the total then fell, the commitments left out reached the target by themselves, the co-signer's button went live again, and pressing it paid the seller up to twice the target from members the settlement rule leaves alone. A payment that is sent and waiting for a block is now counted, shown as such, and counted by the co-signer's re-check.
- **When the network refused one payment, the co-signer's screen sent the rest.** A commitment signed at the lowest fee, from a lock opening just after settling ends, counts toward the target; if the network's floor has risen by settlement it is refused, the others were sent anyway, and its owner takes the coin home. The screen now stops at the first refusal. (The commitment still counts beforehand: see the limits.)
- **Junk commitments could use up the questions a completed payment needs.** The commitment check and the completion check share 200 explorer questions a pass, and the commitment check ran first. A quarter is now kept back for completions.
- **The fund's pages wrote text from a Crowdlock's file into the page as HTML.** With `?c=kop-fund-testnet4` the Join and Register pages read the method repository's test Crowdlock, so whoever could write that file could put a page of their own on the fund's address. That text is now escaped.
- **Smaller:** every "declared dead" notice read from the relays by the app shared one key, so an early-dated junk notice took a genuine one's place there.

## What the security loop found, and what changed (17 November 2026, round 5)

A fifth fresh AI reviewer read both repositories after round 4's fixes and found nothing at medium or above. One smaller thing, reproduced and fixed with a test that fails on the old code:

- **The register's lock builder made a "lock" from a key that is not a key.** `lockScript` in `method/js/lockrecord.mjs` wrote "33 bytes follow" and then whatever it was given, so a 65-byte uncompressed key still made a script and an address, and the app's commitment checker went on with it where the reference checker refused. Nothing reached it: the register and the pile both check a key's shape first. Both builders now refuse any key that is not 33 bytes starting 02 or 03.

That is one clean round, by one reviewer of the same kind as the four before it. It is not an outside review.

## What changed on 18 November 2026: decisions, and OpenAI's seventh review

Decisions taken with the founder after the security loop, each with tests:

- **Locks:** a new lock must name the Crowdlock's newest co-signer key, and run at least the shortest length it offers (less a month for confirmation). A lock record may carry its owner's signature, and signed ones are asked about first. A lock backs a proposal only if it stays shut more than a week after settling ends.
- **Proposals:** no Crowdlock may set a fee limit above 5% (The Kop Fund uses 2%). A target must be what the proposal requires at the price it states, and the price must be a real positive number. Commitments past the target are a reserve: completed oldest first, in the order the repository received them, only until the target is met.
- **Where it lives:** a Crowdlock may say where it lives, signed by every one of its co-signer keys; the app opens a copy from anywhere else as the real one. The two Crowdlocks the app ships with are pinned to their addresses.
- **Releases:** every app build is a new, immutable release; every workflow action is pinned to a commit; the real-bitcoin build waits for the founder's approval.
- **Records:** a daily check reads the whole git history: no register or pile ever shrinks, no register moves to another file, and no lock added since 18 November breaks the inbox's rules.

OpenAI's seventh review then found, at crowdlock `b2f6a2f` and the-kop-fund `a0c798f`, among others:

- **The phone could lock money and then fail to register the lock** (a regression from signing lock records): the record was signed with the locked wallet after broadcast. It is now signed with the unlocked wallet before anything moves, and can never throw.
- **A copy could bring its own co-signer key and sign its own address.** Now every key must sign, and the built-in Crowdlocks are pinned.
- **A price of zero made any target "match".**
- **A payment whose state couldn't be looked up read as unpaid,** so a reserve could be completed in its place; and **the co-signer's screen acted on what it showed when opened.** Now an unknown payment, or an unreadable pile, stops the co-signer; at confirmation everything is read again (file, proposals, destinations, pile, notice, clock) and nothing is done if the plan changed; the clock is checked before every signature; it stops at the first failure.
- **The inbox sent completed payments that didn't together reach the target,** and carried on after one failed. Now it sends none until they do, stops at the first that fails, and never sends one made after a dead notice.
- **The app, the website and the inbox disagreed on who may commit.** One check, `commitmentEligible`, now applies everywhere: the lock genuine and on the register, and the owner's own signature on the version the proposal needs verified, not the register's label.
- **The relay inbox ran its libraries holding the repository's write permission.** They now run as a separate user with no token; what they leave comes back as a patch, and `relay/accept.mjs`, run from a copy kept apart, commits it only if it just adds records or swaps in a spare relay.
- **Smaller:** money sent after a dead notice now reads as the notice broken; revocations are judged as of each spend; fees are judged against what left the lock itself, and carried across a member's own locks; a block reward that can't be spent yet isn't counted; an unreadable total isn't shown as nothing; a malformed lock signature is refused, not dropped; the Join page builds its messages as text; an upgraded anchor proof isn't called complete until checked.

## A tidy-up before the third review, 18 November 2026

Nothing in what the code does changed; every existing test passes unchanged.

- `app/src/wallet/core.mjs` is split into five parts by job (`base`, `keys`,
  `sending`, `locks`, `commitments`). `core.mjs` still exports everything, so
  nothing that imports it changed.
- The pile of commitments is added up by one module, `method/js/pile.mjs`,
  used by both the app and the website's commit page. Before, each had its own
  copy of the same rules. It has its own test, `pile.test.mjs`.
- Comments say what the code does and why. The dated history that used to sit
  in them ("until 17 November this…", "OpenAI review 7") is kept here, in the
  sections above, and in the git history. Test files keep theirs, since a test
  named for the problem it guards against is easier to follow.

## What changed on 18 November 2026, later: OpenAI's eighth review

Read against crowdlock `c9cad6f` and the-kop-fund `b20b58e`, blind first and
then directed at the seventh review's fixes. Every finding was checked against
the code; all that were real are fixed.

- **The inbox read two of the libraries' files with full permissions.** A bad
  library could have left a link in their place pointing at the runner's own
  environment, which holds the job's token, and the inbox would have put it in
  its published health file. Both are now read as the libraries' own user, and
  only if they are ordinary files.
- **The Kop Fund's anchoring job ran its library while holding write
  permission.** It is two jobs now, like the app build: the library runs with
  read permission only, and a second job that runs no library checks it was
  handed only proofs and a snapshot identical to the register, then commits.
- **What a pass may change, tightened (relay/accept.mjs).** Relays may only be
  swapped one for one, each for the next spare, as the inbox does. A completed
  payment may only be added for a commitment already in the pile, and must be
  the same transaction (its txid is worked out here, without a library). A
  payment may be marked sent only if the block explorer knows it, so a pass
  can't stop the inbox ever sending one. A new pile only for a published
  proposal.
- **Payments completed after a proposal was declared dead counted toward the
  target that lets the inbox start sending the rest,** though they are never
  sent themselves. Only those it would send count now. And none is sent while
  any still waiting pays below the network's lowest fee rate today, so a
  low-fee commitment can't leave the others paying part of a purchase (this
  helps before sending starts; it can't once some have gone and fees then rise).
- **A retired co-signer key could declare a proposal dead.** Only the newest
  key can now, and the app signs a notice only with it.
- **A commitment posted after closing counted for an hour** on phones and the
  website, though the inbox never takes it, and the co-signer's screen could
  have completed it. Readers now use the inbox's own window, to the second.
- **A payment disappeared from the total when its destination was later
  revoked.** It is counted as paid; revoking stops new payments only.
- **An early spend to a listed destination that named no proposal** was read
  as a purchase. A payment to a destination must now name exactly one
  proposal, as every commitment does; a move that only keeps money locked must
  name none.
- **A proposal's target could be cut after closing** by whoever writes the
  repository, stating a wrong rate. The daily history check now goes red if a
  target changes after its proposal has closed.
- **The commit screens now say** that a signed commitment stays valid until
  the lock opens, even after its proposal closes or fails.

## What changed in December 2026

Read this before the lists above: they were written when a job on GitHub, the relay inbox, collected every record. That job and its code were removed on 21 December 2026; the last version is in the history at commit `b49be6e`. The findings about it are kept because they show the kind of mistake this code has had in it.

- **The rules are signed** by the newest co-signer key and numbered. The highest genuine number wins, and a phone never goes back to a lower one. When the key changes, the old one signs a handover to the new one.
- **Proposals and destinations travel inside the signed rules.** Publishing a proposal is signing a new revision.
- **Signed rules are the only way to run a Crowdlock.** The app never reads rules from a website, and no longer opens a link to a file on one. A copy of a Crowdlock put up on a website therefore opens nothing.
- **Each phone builds the register itself** from the signed records on the relays and its own saved copy. A website may hold a spare copy of the records; each is checked like any other.
- **Starting and looking after a Crowdlock needs no account.** The code that wrote to GitHub from the app is gone.
- **A lock made for less than the shortest length on offer isn't counted.** The relay inbox used to refuse one. When it was removed that check went with it, and a week's lock made by hand would have counted. Put back on 22 December 2026 as a counting rule every reader applies for itself, from the chain (`method/js/counted.mjs`).
- **What else went with the inbox, found by going through every check it made (22 December 2026):**
  - **Payments paying too low a fee are left out before any is sent.** Without it, one low-fee commitment could have stopped a settlement part way, with members' money already paid (`planFor` in `method/js/pile.mjs`).
  - **Junk locks cost each reader a limited number of questions.** Anybody could have posted 500 in every member's name, and every phone would have asked the block explorer about them all (`rebuildRegister` in `method/js/rebuild.mjs`).
  - **A register put together from posts can't be "rewritten".** Readers warned that it had been when an earlier lock appeared or went. One junk post dated early set that off on every phone, for good. The warning is gone; every lock a reader has seen holding bitcoin is still checked for early release, listed or not (`locksToWatch` in `method/js/release.mjs`).
- **A co-signer key can be retired for good.** The signed rules record when, and a lock first paid after it, naming that key, neither counts nor backs a purchase (`keyWasInUse` in `method/js/counted.mjs`). The inbox used to refuse new ones.
- **The smallest amount that counts can't be raised, nor the shortest length,** by the app or the tool: locks already made would stop counting.
- **The command-line tool now does every job the app does** (`method/tool/`), a member's included.

Two more mistakes, found by its author on 22 December 2026 while giving the tool those jobs, and fixed:

- **A purchase from locks naming two co-signer keys could never be completed.** After a key is changed, older locks name the old one. The co-signer gave one key's words, the other key's commitments were skipped, and the plan then never matched the one confirmed. Each key's words are now asked for, or its commitments left out before anything is planned.
- **A Crowdlock nobody had joined yet couldn't be opened,** so nobody could be first. No records found was taken for no answer. When at least half its relays answer and none has a record, it opens empty.

Three mistakes in this code, found by its author on 21 December 2026, reproduced, and fixed with tests that fail on the old code:

- **Twenty junk commitments naming a member's lock hid that member's own from every phone,** the co-signer's included. A limit of twenty a lock was applied before asking who had signed. The owner's signature is now checked first (`signedByOwners`), a relay is read back to the proposal's opening and not only its newest posts, and a copy dated before the opening no longer takes the real one out. The same mistake let 500 junk lock records push a member's own lock off the register; signed locks now have their own limit. No money could have been taken by either.
- **A settlement of more than 25 payments was completed and published but never sent,** so the seller would not have been paid. The co-signer's phone now sends every one, in batches, and picks up where it left off (`completeAndSend`).
- **One commitment that didn't count could stop the co-signer completing anybody's.** When a commitment is refused, the app asks whether it was paid. An explorer that had never heard of the payment was read as an explorer that hadn't answered, so the co-signer's phone waited for good. Any member could have caused it. "No such payment" is now an answer, checked against what the coin did.

What this costs, that we know of:

- **The co-signer now publishes the rules as well as completing purchases.** Today that is one key, held by the founder. The attestors, a separate key, still have to approve every address.
- **The co-signer decides which commitments came first.** A post on a relay carries whatever time its poster gives it, so a commitment posted after closing but dated before it would count.
- **A record can only be found while some relay or phone still has it.** Phones post old records again, but a Crowdlock nobody opens for months could lose some.

## Limits we already know about

- **Settlement is not all or nothing.** Each commitment is its own transaction, and its fee is fixed when it is signed. If fees rise after sending has started, the payments already gone stay gone. A design where every commitment goes into one transaction, valid only once it adds up to the target, would fix this at the root; it needs each member to commit a coin of the exact amount, and one transaction holds a few hundred members. Not decided.
- **A member's signature can be re-posted as a second member.** A signature made with a compressed key, with its first byte changed, verifies for the address of the same key written uncompressed, and every register adds it. It can own no lock, so no counted figure moves; the signatory count, which is never a headline, grows.
- **A big enough flood on the relays can hold a purchase up.** The app reads up to 20,000 posts from each relay, and works out signatures for 20 seconds at a time, remembering what it has done. Until it has read at least one relay to the end it says the figures may be incomplete, and the co-signer's phone completes nothing. More posts in one second than a relay hands over at once has the same effect. No money can be taken. The way out is one relay the flood isn't on, which the co-signer can add to the signed rules.
- **A lock whose record nobody signed can be hidden for a while** by junk records naming its owner's key. A reader looks at 20 unsigned locks a member it hasn't yet seen holding bitcoin, a different 20 each time, and remembers the ones that do. Until it reaches the real one, that lock isn't counted and can't back a purchase there. The bitcoin is untouched and still comes home, and signing the record settles it. The app and the website's Ledger page sign it when the lock is made, and the app can sign an older one (All your locks). A lock sent from any other wallet through the website is still published unsigned.
- **A very large settlement is not paced properly.** The app waits 15 seconds between batches of 25. That is fine for hundreds of payments, and wrong for many thousands.

- **An address with more than 1,000 payments in its history cannot be read in full.** The app reads 40 pages. Beyond that a lock's coins cannot be listed when the explorer also refuses its coin list.
- **Tiny coins left at an address stay there.** The app leaves out coins that cost more to spend than they hold. Sending part of a balance at a very low fee rate can still be refused when hundreds of small coins are present; sending all of it, or a higher fee rate, works.
- **The total can still be made to jump by somebody who plans it.** A lock counts only if it was made to run for at least the shortest length on offer, measured from its first payment (`method/js/counted.mjs`). Somebody could put a small amount into a one-year lock, add a large one in its last week, and take it all home days later. A lock whose history is too long to read in full (more than 1,000 payments) is counted without this check, and without the one on retired co-signer keys, because anybody can send payments to somebody else's lock.
- **A lock dated from 19 January 2038 cannot be taken home by the app.** Its key module cannot build one. The app and the website offer nothing that long: a three-year lock would reach that date from early 2035. One made by hand can be, and it is counted.
- **The website's Commit page still offers a coin already committed** to the same proposal. Only the first is counted.

- **The early-release record covers the locks a reader has seen.** The app and the register page remember every lock they have seen on a register. Somebody opening a Crowdlock for the first time sees only what the register lists that day.
- **Somebody can start a Crowdlock with another's declaration and their own co-signer key.** Both appear in Find. The one with more bitcoin locked under its own key is believed and the other is marked as a copy; with nothing locked in either, both carry a warning. The two built into the app can't be replaced this way, whatever link is opened.
- **Somebody who can write to the repository can publish a new "latest" release.** Published releases can no longer be changed, and no job that runs outside libraries holds write permission, but the founder's account (or a stolen session of it) could publish another app as latest. A phone that already has the genuine app refuses it as an update; a new install checks nothing. The release notes give the signing certificate's fingerprint to compare.

- **One block explorer is believed at a time.** The register adds a lock when the explorer its Crowdlock's file names (`chain_api`) reports confirmed coins at the lock's address, so a lying explorer could make a lock count without the money being there. The app is in a better place than it was: it reads the chain for every Crowdlock from its own explorer for the network, never the one the Crowdlock names, and before signing anything it checks each coin's amount against the transaction the coin came from. Its backup explorer is only asked when the first is silent or broken. Nothing anywhere compares two explorers, or asks a node.
- **The co-signer is trusted not to complete a commitment early, or late.** A dishonest co-signer can complete a commitment from a proposal that was never funded, or one that failed long ago, while the coin is still unspent, which is until the lock opens. The money can only go where the owner already signed for it to go, to a destination on the published list. It cannot go anywhere else, and the co-signer cannot move a coin alone.
- **The co-signer can let a member out early.** Owner and co-signer together can spend a lock at any time, to anywhere. Bitcoin does not stop it; the chain records it, and `method/js/release.mjs` reads that record.
- **Today the co-signer is one key held by the founder.** Two of three is the direction once there is a second person.
- **Every lock's public keys are published.** The register lists each lock's owner key and co-signer key so that anyone can rebuild its address. A lock therefore has none of the protection a hidden key gives: if quantum computers one day work a private key out from a public one, these locks are exposed sooner than most. The Kop Fund offers locks of one or three years, not five, partly for this reason. Renewing is the route to a safer address type once Bitcoin has one. Nobody has planned that move.
- **A destination's stamp proves it existed, not that anyone saw it.** The waiting period counts from the block of the destination's stamp, which nobody can backdate. But someone holding a stolen attestor key and the co-signer key could stamp an entry without publishing it, wait out the period, then publish the entry and a proposal together. They can no longer do it in an afternoon; they must hold the stolen keys unnoticed for the whole period. Two or more attestors would raise the bar further.
- **A lock's date is worked out from the clock of the phone or computer that makes it.**
- **No test checks a specification against the code it describes.**
- **The real-bitcoin app is built from whatever the libraries produce.** Signing is kept apart from them, but a compromised npm or Gradle library could still change the app before it is signed.
- **Records beyond a relay's batch size in one second can't be read from that relay.** The read says so rather than claiming it finished.
- **Reorganisations are not followed** when the record reads the network's clock.
- **A destination's age can be up to about an hour short,** because a block's time can be set behind the real time.

## Things we would most like checked

- Is the hand-built commitment witness right in every case, in both places it is written? Can a commitment pass every check and still be one the network will never accept, or will not accept in time?
- Does the lock script behave as described on a real network? In particular, does the date (median time past) branch behave as we say?
- Is the commitment scheme sound: pre-signed spends with nLockTime 0, a fee fixed at signing, and the residual risk where a dishonest co-signer completes a commitment from an unfunded proposal while the coin is unspent?
- Can a stranger's posts still keep a member's commitment or lock from being counted, or stop the co-signer completing a funded proposal?
- Can anyone but its co-signer get a phone to accept a changed rule book: an old revision, a forged handover, a link carrying another key, two files with one number?
- Does the code in `app/src/wallet/` refuse what it should: dust outputs, fees larger than the coin, spends before the date, a coin whose amount the explorer misstated?
- Is the keystore code right? Can anything sign without passing through `signingAccount`? Do the recovery words ever outlive the signing they were read for?
- Is the randomness behind new recovery words sound, in the app (`@scure/bip39` over expo-crypto's `getRandomValues`) and in `method/cosigner/generate.mjs` (the same library over Node's)?
- Does `method/js/lockrecord.mjs` really agree with the lock script byte for byte, on edge cases such as script numbers and keys with the same x-coordinate?
- What can somebody who only posts to the relays do to a register, or to a proposal's pile? What can somebody who controls every relay a phone reads do?
- Is the destinations list as strong as its document says: the attestations, the hash chain, and above all the waiting period?
- Is the one-key-does-both-jobs choice (the key that signs the declaration also owns the locks) safe?
- Is publishing every lock's keys the right trade? Is there a design that keeps locks checkable by anyone without it?

## How to report a problem

Please **do not open a public issue** for anything that could move money or reveal a key.

Report it privately, either way:

- **On GitHub:** the repository's Security tab, then "Report a vulnerability". Private vulnerability reporting is switched on for `Jimbus9/crowdlock`.
- **By email:** **hello@crowdlock.org**

For anything else (a bug in a test, a wrong comment, a documentation gap), an ordinary issue on the repository is welcome.

Please say what you tried, what you expected, and what happened. A failing test is the best possible report.

## Licence

Code is MIT. Documents are CC BY 4.0. See `LICENSE` and `spec/LICENSE`.
