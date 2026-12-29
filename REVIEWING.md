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
2. **Commitments and settlement.** Each fan pre-signs a spend of their lock to a listed destination with nLockTime 0. The co-signer completes them when a proposal is funded. There is no vote.
3. **The lock record checker.** Rebuilds a lock's address from its terms without bitcoinjs, and must match the proven code byte for byte.
4. **The app's wallet module and key handling.** Builds, signs and refuses spends using bitcoinjs-lib and @bitcoinerlab/descriptors; makes new recovery words; keeps them in the phone's keystore.
5. **The Ledger connection.** The join between Ledger's Device Management Kit and the Bitcoin library, in the app and in the browser.
6. **The signed rules and the relays.** A Crowdlock's file, with its proposals and destinations inside, is signed by its newest co-signer key and posted to public Nostr relays. Each phone checks it, then builds the register itself from the signed records it finds there. That is the only way a Crowdlock runs: no server, website or repository takes part. (Until December 2026 a job on GitHub, the relay inbox, did this. It has been removed.)
7. **The co-signer.** What the key can and cannot do, how it is made, and what its holder is trusted for.

**Not in scope:** the wording of the declaration, the legal and tax position, the governance design, and the website's visual design. Comments on those are welcome but are not what we need most.

## Where each piece lives

| Piece | File |
| --- | --- |
| Lock script and spends (P2WSH) | `method/lock/lock.mjs` |
| Commitments, destinations, proposal line | `method/lock/commitment.mjs` |
| Taproot variant (built, **not in use**) | `method/lock/taproot.mjs` |
| The live run against testnet4 | `method/lock/run-testnet.mjs` |
| What the libraries do with the lock, on a private chain | `method/lock/library-check/` |
| Lock record checker (no bitcoinjs) | `method/js/lockrecord.mjs` |
| A Crowdlock's file, and later versions of a declaration | `method/js/crowdlock.mjs` |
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
| Ledger connection (app and website) | `app/src/ledgerLink.mjs`, `app/src/ledgerDevice.ts`, `method/ledger-web/` |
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
- **Not reviewed by anyone outside this project.** That is why we are asking. The project has read its own code line by line, with an AI assistant, on 16 November 2026: the app's wallet module, its explorer code and its Ledger adapter, and the method's code under `method/lock`, `method/js`, the relay inbox (since removed) and `method/cosigner`. A second AI tool reviewed both repositories separately on 17 November. That is the author checking its own work, not a review. What those and later rounds found is in `REVIEW-HISTORY.md`. Read it for the kind of mistake this code has had in it; none of it is needed to start.

## What is new, and least read

Everything here was written in December 2026, after the last full review of our own.

- **Signed rules are the only way to run a Crowdlock.** Its newest co-signer key signs and numbers them. The highest genuine number wins, and a phone never goes back to a lower one. When the key changes, the old one signs a handover. Proposals and destinations travel inside, so publishing one is signing a new revision. No website is ever asked for a rule.
- **Each phone builds the register itself** from signed records on the relays and its own saved copy. A website may hold a spare copy of the records; each is checked like any other.
- **What counts is judged from the chain** (`method/js/counted.mjs`): a lock made for less than the shortest length on offer, or first paid after its co-signer key was retired, neither counts nor backs a purchase.
- **The co-signer key approves destinations** (23 December). A separate attestor key did until then. Every phone that has seen the list before warns of a new address and pauses committing.
- **The co-signer's phone sends every payment itself**, in batches, and picks up where it left off.
- **The command-line tool does every job the app does**, with the app's own code.

## Limits we already know about

- **The co-signer decides which commitments came first.** A post on a relay carries whatever time its poster gives it, so a commitment posted after closing but dated before it would count.
- **A record can only be found while some relay or phone still has it.** Phones post old records again, but a Crowdlock nobody opens for months could lose some.
- **Settlement is not all or nothing.** Each commitment is its own transaction, and its fee is fixed when it is signed. If fees rise after sending has started, the payments already gone stay gone. A design where every commitment goes into one transaction, valid only once it adds up to the target, would fix this at the root; it needs each member to commit a coin of the exact amount, and one transaction holds a few hundred members. Not decided.
- **A member's signature can be re-posted as a second member.** A signature made with a compressed key, with its first byte changed, verifies for the address of the same key written uncompressed, and every register adds it. It can own no lock, so no counted figure moves; the signatory count, which is never a headline, grows.
- **A big enough flood on the relays can hold a purchase up.** The app reads up to 20,000 posts from each relay, and works out signatures for 20 seconds at a time, remembering what it has done. Until it has read at least one relay to the end it says the figures may be incomplete, and the co-signer's phone completes nothing. More posts in one second than a relay hands over at once has the same effect. No money can be taken. The way out is one relay the flood isn't on, which the co-signer can add to the signed rules.
- **A lock whose record nobody signed can be hidden for a while** by junk records naming its owner's key. A reader looks at 20 unsigned locks a member it hasn't yet seen holding bitcoin, a different 20 each time, and remembers the ones that do. Until it reaches the real one, that lock isn't counted and can't back a purchase there. The bitcoin is untouched and still comes home, and signing the record settles it. The app and the website's Ledger page sign it when the lock is made, and the app can sign an older one (All your locks). For a lock sent from any other wallet, the website's Lock page shows the line to sign and takes the signature. That is optional, so a lock can still be published unsigned.
- **A very large settlement is not paced properly.** The app waits 15 seconds between batches of 25. That is fine for hundreds of payments, and wrong for many thousands.

- **An address with more than 1,000 payments in its history cannot be read in full.** The app reads 40 pages. Beyond that a lock's coins cannot be listed when the explorer also refuses its coin list.
- **Tiny coins left at an address stay there.** The app leaves out coins that cost more to spend than they hold. Sending part of a balance at a very low fee rate can still be refused when hundreds of small coins are present; sending all of it, or a higher fee rate, works.
- **The total can still be made to jump by somebody who plans it.** A lock counts only if it was made to run for at least the shortest length on offer, measured from its first payment (`method/js/counted.mjs`). Somebody could put a small amount into a one-year lock, add a large one in its last week, and take it all home days later. A lock whose history is too long to read in full (more than 1,000 payments) is counted without this check, and without the one on retired co-signer keys, because anybody can send payments to somebody else's lock.
- **A lock dated from 19 January 2038 cannot be taken home by the app.** Its key module cannot build one. The app and the website offer nothing that long: a three-year lock would reach that date from early 2035. One made by hand can be, and it is counted.
- **The website's Commit page still offers a coin already committed** to the same proposal. Only the first is counted.

- **The early-release record covers the locks a reader has seen.** The app and the register page remember every lock they have seen on a register. Somebody opening a Crowdlock for the first time sees only what the register lists that day.
- **Somebody can start a Crowdlock with another's declaration and their own co-signer key.** Both appear in Find. The one with more bitcoin locked under its own key is believed and the other is marked as a copy; with nothing locked in either, both carry a warning. The two built into the app can't be replaced this way, whatever link is opened.
- **Somebody who can write to the repository can publish a new "latest" release.** Published releases can no longer be changed, and no job that runs outside libraries holds write permission, but the founder's account (or a stolen session of it) could publish another app as latest. A phone that already has the genuine app refuses it as an update; a new install checks nothing. The release notes give the signing certificate's fingerprint to compare.

- **One block explorer is believed at a time.** The register adds a lock when its explorer reports confirmed coins at the lock's address, so a lying explorer could make a lock count without the money being there. The app and the website each use their own explorer, never one a Crowdlock names, and before signing anything it checks each coin's amount against the transaction the coin came from. Its backup explorer is only asked when the first is silent or broken. Nothing anywhere compares two explorers, or asks a node.
- **The co-signer is trusted not to complete a commitment early, or late.** A dishonest co-signer can complete a commitment from a proposal that was never funded, or one that failed long ago, while the coin is still unspent, which is until the lock opens. The money can only go where the owner already signed for it to go, to a destination on the published list. It cannot go anywhere else, and the co-signer cannot move a coin alone.
- **The co-signer can let a member out early.** Owner and co-signer together can spend a lock at any time, to anywhere. Bitcoin does not stop it; the chain records it, and `method/js/release.mjs` reads that record.
- **Today the co-signer is one key held by the founder.** Two of three is the direction once there is a second person.
- **Every lock's public keys are published.** The register lists each lock's owner key and co-signer key so that anyone can rebuild its address. A lock therefore has none of the protection a hidden key gives: if quantum computers one day work a private key out from a public one, these locks are exposed sooner than most. The Kop Fund offers locks of one or three years, not five, partly for this reason. Renewing is the route to a safer address type once Bitcoin has one. Nobody has planned that move.
- **One key adds destinations, publishes proposals and completes purchases.** Whoever stole it could add an address of their own. They would have to wait out the waiting period with it stamped, and every phone that has seen the list before shows the new address and pauses committing until its owner has looked; no money moves unless members sign it into that proposal. But a stamp proves an address existed, not that anybody saw it: a thief could stamp one quietly, wait, then publish it and a proposal together. A phone opening the Crowdlock for the first time has nothing to compare. (Until 23 December 2026 a separate attestor key approved addresses. The co-signer key could replace it, so it was removed.)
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
- Is the destinations list as strong as its document says: the approval, the stamp that covers it, the hash chain, and above all the waiting period?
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
