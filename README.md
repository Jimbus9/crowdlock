# Crowdlock — the method, and the app

This repository holds the **method** (rules, reference code and tests) and the **Crowdlock app**. **The Kop Fund does not live here.** Its rules are signed by its co-signer key and posted to public relays, and its site is https://thekopfund.org/.

1. **Crowdlock** — the method. A set of published rules for a fund that nobody pools money into: fans lock their own bitcoin, and a purchase is funded by each fan signing their own locked money into it. Anyone can copy it.
2. **The Crowdlock app** — a phone wallet that follows the method. It works with any Crowdlock, and any founder can start one.
3. **A test Crowdlock** on testnet4, kept here for testing the app and the method.

If you are new, read `spec/running-your-own.md` (what the method is), and for the fund itself `spec/declaration-v1.txt`.

## 1. Crowdlock (the method)

General to any Crowdlock. Nothing in these files names Liverpool.

| What | Where |
| --- | --- |
| The seven general documents: membership record, counting rule, lock, proposal and settlement, commitment, destinations, signed file | `spec/*.md` (`spec/*.html` are the same documents as web pages, built from them) |
| How to run your own Crowdlock, and how to make a co-signer key | `spec/running-your-own.md` |
| Checking a membership signature, and reading a Crowdlock's file | `method/js/verify.mjs`, `method/js/crowdlock.mjs` |
| How a record travels on the relays, and whether a lock on one is genuine | `method/js/records.mjs`, `method/js/lockrecord.mjs` |
| The lock script, commitments and taproot (taproot is built but not in use) | `method/lock/` |
| Making a co-signer key, offline | `method/cosigner/` |
| Signing a Crowdlock's rules, and telling the real ones from a copy | `method/js/rulebook.mjs` (`spec/signed-file.md`) |
| Building the register, and a proposal's pile, from the records on the relays | `method/js/rebuild.mjs`, `method/js/pile.mjs` |
| Which locks run long enough to count towards the total | `method/js/counted.mjs` |
| The command-line tool: every job without the app | `method/tool/` (`member.mjs`, `founder.mjs`, `crowdlock.mjs`), over `app/src/cosigning.mjs`. Built into one file, `get/tool/crowdlock.mjs`, by `method/tool/build.mjs` |
| Running a relay that keeps Crowdlock posts, beside the public ones | `method/relay/` |
| Whether the test Crowdlock's file here checks out | `method/check-crowdlocks.mjs` |
| The licence: code MIT, documents CC BY 4.0 | `LICENSE`, `spec/LICENSE` |

## 2. The test Crowdlock and the tests' copy of The Kop Fund

| What | Where |
| --- | --- |
| The test Crowdlock on testnet4, with its own throwaway declaration. **Its real rules are its signed ones, on the relays**; this is an earlier unsigned copy, kept for the tests, and a spare copy of its members' records | `crowdlocks/kop-fund-testnet4.json`, `crowdlocks/test/` (listed in `crowdlocks/index.json`) |
| Both Crowdlocks' signed rules as the relays held them on 21 December 2026, for the app's tests | `method/fixtures/signed/` |
| A **frozen** copy of The Kop Fund's Crowdlock file, register, destinations and declaration, used by the tests as a real mainnet Crowdlock. Not the live register | `method/fixtures/the-kop-fund/` |
| The declaration The Kop Fund's members sign, with its Bitcoin timestamp (the standard OpenTimestamps client checks it) | `spec/declaration-v1.txt`, `spec/declaration-v1.txt.ots` |

## 3. The Crowdlock app

Everything under `app/`. One codebase builds two Android apps that install side by side and never share a wallet:

| App | Money | Built by |
| --- | --- | --- |
| **Crowdlock** (green icon) | Real bitcoin | `.github/workflows/app-mainnet.yml`, run by hand |
| **Crowdlock Test** (yellow icon) | Test bitcoin (testnet4) | `.github/workflows/app.yml`, on every change under `app/` |

Each app lists, opens and starts only Crowdlocks on its own network. Which one a build is comes from `EXPO_PUBLIC_NETWORK` (`mainnet`, or anything else for the test app); `app/app.config.js` sets the name, icon and package from it.

| What | Where |
| --- | --- |
| The shell: which screen is showing, Back, pull-down, the keyboard, the bars | `app/App.tsx` |
| The screens, by job: `wallet` (setting up, getting bitcoin in, sending), `home` (the four places, Help, About), `steps` (sign to join, lock, take it home), `proposals` (proposals, committing, the co-signer's part), `crowdlock` (the list, one Crowdlock's page, adding, finding, sharing), `founders` (starting a Crowdlock and looking after one), `shared` (screen names, small parts, styles) | `app/src/screens/` |
| The look: colours, type and sizes; buttons, cards, warnings and the bars | `app/src/ui/theme.ts`, `app/src/ui/parts.tsx` |
| Wallet and keys: words, addresses, locks, payments, commitments. **The only code that touches keys or builds a payment** | `app/src/wallet/` (`core.mjs` is the way in; `keys`, `locks`, `sending`, `commitments` do the work) |
| Reading the chain and sending payments, through a block explorer and its backup | `app/src/wallet/esplora.mjs` |
| Finding and talking to a Ledger (the Bitcoin library carries the messages; none of this sees a key) | `app/src/ledgerLink.mjs`, `app/src/ledgerDevice.ts`, `app/plugins/` |
| Loading a Crowdlock from its signed rules and checking it, counting its total, sharing | `app/src/crowdlocks.mjs` |
| Writing a proposal, adding up its pile and completing it, for the app and the tool alike | `app/src/cosigning.mjs` |
| Which of the six steps Home offers next | `app/src/nextStep.mjs` |
| Finding Crowdlocks, and posting records and signed rules, through public relays; reading a relay back past its newest posts | `app/src/relays.mjs`, `method/js/readback.mjs` |
| Your own block explorer and relays | `app/src/advanced.mjs` |
| Starting a Crowdlock (its file and declaration, before its co-signer key signs them) | `app/src/start.mjs` |
| What the phone keeps (in the system keystore), and refiling it when a Crowdlock's address moves | `app/src/storage.ts`, `app/src/moves.mjs` |
| Which money this build uses and where it reads the chain | `app/src/config.ts` |
| This build's own settings: the Crowdlocks it starts with, addresses that have moved | `app/src/build.mjs` (the one file that differs between builds) |
| "Check the connection" | `app/src/connection.mjs` |
| Tests, including a private test chain and a pretend Ledger | `app/test-chain/` |

Until December 2026 a job on GitHub, the relay inbox, collected every record into a register kept here. It was removed on 21 December 2026. Its last version is in this repository's history at commit `b49be6e` (`method/relay/`, `method/js/inbox.mjs`). What our own reviews have found is in `REVIEW-HISTORY.md`.

**The source, without GitHub:** https://crowdlock.org/get/source/ is a zip of this repository, on the site and on its copy on Nostr. Make a new one at each release with `bash method/site/source.sh`, after committing everything else.

## Running the checks

**The list of checks that must pass is `.github/workflows/checks.yml`.** It runs on every push; read it rather than a copy of it, because this section can fall behind.

To run them yourself, install each part's dependencies first with `npm ci` in that folder. A fresh clone has none installed, and a suite that fails with missing modules is not a real failure.

| Folder needing `npm ci` | Then run |
| --- | --- |
| `method/lock/` (first: other tests use its libraries) | `node selftest.mjs && node taproot.test.mjs && node commitment.test.mjs` |
| the repository root | `for t in method/js/*.test.mjs; do node "$t" || break; done` |
| `method/cosigner/` | `node cosigner.test.mjs` |
| `app/`, then `app/test-chain/` (use `npm ci --ignore-scripts` there) | in `app/test-chain/`: `npm test`; in `app/`: `npx tsc --noEmit -p .` |

The tests do not bundle the app. After moving or renaming any app file, also run `npx expo export --platform android --output-dir <a folder outside the repository>` in `app/`.

**After changing anything under `app/src/` or `method/js/`,** run `node method/tool/build.mjs` (after `npm ci` in `app/` and `method/tool/`): the published tool is built from them, and the checks fail if it is behind.

**When you change shared code:** The Kop Fund's site carries a copy of some of it. `node method/check-kop-fund-copy.mjs <path to a clone of that site>` compares the copies byte for byte and names any that differ. Carry the same change across by hand, or put new logic in a new file instead. The checks no longer do this by themselves: that site is no longer in a GitHub repository.

The method's tests read a frozen copy of the real fund at `method/fixtures/the-kop-fund/`, never its live files. Do not update the copy when the real register changes.

## Rules for changes

- Shared code and the seven general documents must not name The Kop Fund, except as an example marked as one.
- Values for one Crowdlock go in its own file, not in code.
- The declaration can never change. A change would be a new version.
