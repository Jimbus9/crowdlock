// The founder's and co-signer's jobs that start from a Crowdlock already
// running: destinations, keys, a new version of the declaration, a failure
// notice; and making a co-signer key. Each does what the app's screen does,
// through the same functions.
//
// `t` is what crowdlock.mjs hands every job: how to ask, open and sign.

import { existsSync, readFileSync } from "node:fs";
import { address as baddress } from "bitcoinjs-lib";
import { rulesWithCosignerKey, rulesWithDeclarationVersion, destinationsOf, lineChanges } from "../../app/src/crowdlocks.mjs";
import { rulesWithDestination, versionProblem, pileOf, cancelPlan } from "../../app/src/cosigning.mjs";
import { accountFromWords, approveDestination, buildStamp, cosignerKeyFromWords, isPublicKey, keyFromXpub, newCosignerWords, signNoticeWith, NETWORKS } from "../../app/src/wallet/core.mjs";
import { cancellationOf, nextDestination, noticeStatement, phaseOf, stampScript } from "../js/proposals.mjs";
import { canonicalise, declarationHash } from "../js/crowdlock.mjs";
import { signerOf } from "../js/rulebook.mjs";
import { postCommitment } from "../../app/src/relays.mjs";

const isAddressOn = (address, network) => { try { baddress.toOutputScript(address, NETWORKS[network].network); return true; } catch { return false; } };
const sameKey = (a, b) => a.slice(2) === b.slice(2); // a key and its mirror image are one key to a signer

/** Make a co-signer key: the one job that shows words. */
export async function key(t) {
  t.say("A co-signer key is 12 words of its own, kept on paper only. Best made on a computer that is offline, with nobody watching the screen.");
  await t.yes("The words will be shown here once. Have a pen and paper ready.");
  const words = newCosignerWords();
  t.say(`\n${words.split(" ").map((w, i) => `${String(i + 1).padStart(4)}. ${w}`).join("\n")}\n\nWrite them down in order, twice, and keep the two copies apart. Never photograph them or save them on a device.`);
  await t.ask("Press Enter once they are written down. The screen is then cleared:");
  if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
  if (await t.wordsFor(null, "Now type them back, from the paper") !== words) throw new t.Stop("Those aren't the words that were shown. This key hasn't been used for anything: throw that paper away and make another.");
  const k = cosignerKeyFromWords(words);
  t.say(`They match. These are public, and safe to share:\n\n  Its public key:  ${k.publicKey}\n  Its xpub:        ${k.xpub}\n\nGive the xpub where a co-signer key is asked for: hardware wallets need it. The words are not kept here. Close this window when you have finished.`);
}

export async function cosigner(t, link) {
  const { c } = await t.open(link);
  const keys = c.crowdlock.cosigner_keys;
  t.say(`\nIts co-signer key${keys.length > 1 ? "s, the newest last" : ""}:\n${keys.map((k) => `  ${k}`).join("\n")}`);
  const typed = await t.ask("The new one: its xpub, or its public key:");
  const xpub = keyFromXpub(typed) ? typed : null, k = xpub ? keyFromXpub(xpub) : typed.toLowerCase();
  if (!isPublicKey(k)) throw new t.Stop("That isn't a public key or an xpub. Copy it whole from where the key was made.");
  if (!xpub) t.say("Without its xpub, members with a hardware wallet can't lock. It can be added later with this same command.");
  const has = keys.some((x) => sameKey(x, k));
  await t.signInto(c, (prev) => rulesWithCosignerKey(prev, k, xpub), () => t.say(has
    ? "\nThis Crowdlock already has that key. Its xpub will be added, and nothing else changes."
    : `\nNew locks will use ${k}.\nThe present key hands over to it, so the words of both are needed, this once. Locks already made keep counting, and a purchase from them still needs the older key's words: keep its paper. The older key is recorded as retired today, and a lock first paid more than a day after that, naming it, won't count.\nMake sure it isn't the key of a wallet that locks here: one person could then lock and approve alone.`));
}

export async function destination(t, link, _more, options) {
  const { c } = await t.open(link);
  const f = c.crowdlock, network = f.network, chain = t.chainFor(network, options);
  for (const e of c.destinations.entries) t.say(`  ${e.index}. ${e.op === "revoke" ? "Revoked: " : ""}${e.text}: ${e.address}`);
  const address = await t.ask("\nThe address a purchase would pay. Check it with the seller, not from a message:");
  if (!isAddressOn(address, network)) throw new t.Stop(`That isn't a ${network === "mainnet" ? "bitcoin" : "test-network"} address. Paste the whole of it.`);
  const text = await t.ask("Who it belongs to and what it's for:");
  if (!text || /[|\n]/.test(text)) throw new t.Stop("Say who it belongs to in one line, without the | character.");
  const { entry } = nextDestination(destinationsOf(c.crowdlock), { address, text });
  t.say("\nThe co-signer key approves it. Every member's phone will show it to them before they can commit.");
  const words = await t.wordsFor([signerOf(f)]);
  const approved = approveDestination({ words, crowdlock: f, entry });
  rulesWithDestination(f, approved); // checked before any bitcoin is spent on the stamp
  // The stamp: a payment from a wallet to itself carrying the entry's
  // fingerprint. The block it lands in is its date. Any wallet may pay it.
  t.say("\nNow it is stamped on the chain, so its date can't be faked: a small payment from a wallet back to itself. It costs only the network fee.");
  const account = accountFromWords(await t.wordsFor(null, "The backup words of a wallet with a little bitcoin in it, to pay the fee"), network);
  const stamp = await buildStamp({ account, chain, script: stampScript(approved), feeRate: await chain.feeRate() });
  const wait = f.destination_wait_days;
  await t.signInto(c, (prev) => rulesWithDestination(prev, { ...approved, stamp: stamp.txid }), () => t.say(
    `\nAdding ${text}\n       ${entry.address}\nThe stamp's network fee: ${t.btc(stamp.fee)}\nA proposal can pay it ${wait ? `${wait} days after` : "once"} the stamp is in a block.`),
  { words, before: async () => { await chain.broadcast(stamp.hex); t.say(`Stamped: ${stamp.txid}`); } });
}

export async function cancel(t, link, _more, options) {
  const { c } = await t.open(link);
  const f = c.crowdlock, network = f.network, chain = t.chainFor(network, options), big = options.node === null ? null : await t.bigOf(c, options);
  const open = c.proposals.filter((p) => ["gathering", "settling"].includes(phaseOf(p)) && !cancellationOf(p, c.destinations));
  if (!open.length) throw new t.Stop("No purchase is open, so there is nothing to cancel.");
  const p = open.length === 1 ? open[0] : await t.choose(open, (x) => x.title, "Which number?");
  t.say(`Checking that nothing has been sent for ${p.title}…`);
  const r = await cancelPlan({ loaded: c, proposal: p, chain, pileFor: (x) => (big ? big.pile(c, x) : pileOf({ loaded: c, proposal: x, chain, network })) });
  if (r.problem) throw new t.Stop(r.problem);
  t.say(`\nThis stops: ${r.titles.join(", ")}\nIt takes the seller's address off the list a purchase may pay, for good, and tells every member you will not send their commitments. It can't undo the signatures they gave: their bitcoin stays in their own locks and comes home on its date.`);
  const words = await t.wordsFor([signerOf(f)]);
  const approved = approveDestination({ words, crowdlock: f, entry: r.entry });
  rulesWithDestination(f, approved);
  let stamp = null;
  if (r.stamp) {
    t.say("\nThis address has been paid before, so the cancellation is stamped on the chain to date it: a small payment from a wallet back to itself.");
    const account = accountFromWords(await t.wordsFor(null, "The backup words of a wallet with a little bitcoin in it, to pay the fee"), network);
    stamp = await buildStamp({ account, chain, script: stampScript(approved), feeRate: await chain.feeRate() });
  }
  await t.signInto(c, (prev) => rulesWithDestination(prev, { ...approved, ...(stamp ? { stamp: stamp.txid } : {}) }), () => t.say(
    `\nCancelling ${r.titles.join(", ")}. It can't be undone.${stamp ? `\nThe stamp's network fee: ${t.btc(stamp.fee)}` : ""}`),
  { words, before: async () => { if (stamp) { await chain.broadcast(stamp.hex); t.say(`Stamped: ${stamp.txid}`); } } });
  for (const x of big ? c.proposals.filter((x) => r.titles.includes(x.title)) : []) big.forget(x);
}

export async function version(t, link, [path]) {
  const { c } = await t.open(link);
  const current = c.versions[c.versions.length - 1];
  if (!path || !existsSync(path)) throw new t.Stop('Give the new version\'s text file after the link. Start from the present text, so nothing changes that you didn\'t mean to: "read" prints it.');
  const raw = readFileSync(path, "utf8"), text = canonicalise(raw), sha256 = declarationHash(raw);
  const reason = await t.ask("Why it is changing, in one line. Every member reads this first:");
  const problem = versionProblem(c.versions, raw, reason);
  if (problem) throw new t.Stop(problem);
  const changes = lineChanges(current.text ?? "", text).filter((x) => x.kind !== "same");
  await t.signInto(c, (prev) => rulesWithDeclarationVersion(prev, { sha256, reason, today: new Date().toISOString().slice(0, 10) }), () => t.say(
    `\nVersion ${current.version + 1}. What changes:\n\n${changes.map((x) => `${x.kind === "gone" ? "-" : "+"} ${x.text}`).join("\n")}\n\nWhy: ${reason}\n\nEvery signature and lock stands. New members sign this version, and only members who have signed it can back purchases proposed after this. It can't be undone.`),
  { declarations: { [sha256]: text } });
}

export async function dead(t, link, _more, options) {
  const { c } = await t.open(link);
  const network = c.crowdlock.network, chain = t.chainFor(network, options), big = options.node === null ? null : await t.bigOf(c, options), short = [];
  for (const p of c.proposals) {
    if (!["settling", "over"].includes(phaseOf(p))) continue;
    const pile = big ? await big.pile(c, p) : await pileOf({ loaded: c, proposal: p, chain, network });
    if (pile.unreadable || pile.uncertain) { t.say(`  ${p.title}: couldn't be checked in full just now, so it is left out.`); continue; }
    if (!pile.notice && !pile.cancelled && pile.sats + pile.paid + pile.sent < p.target_sats) short.push({ p, pile });
  }
  if (!short.length) throw new t.Stop("No proposal has closed short of its target without a notice, so there is nothing to declare dead.");
  const { p, pile } = short.length === 1 ? short[0] : await t.choose(short, (x) => x.p.title, "Which number?");
  t.say(`\n${p.title}\n  Committed: ${t.btc(pile.sats + pile.paid + pile.sent)} of ${t.btc(p.target_sats)}\n\nNothing has to happen: without the co-signer no commitment can move. A notice tells every member so, and promises you will complete none of them.`);
  await t.yes("Sign the notice and post it? It can't be taken back.");
  const words = await t.wordsFor([signerOf(c.crowdlock)]);
  const notice = signNoticeWith({ words, crowdlock: c.crowdlock, statement: noticeStatement(p.hash), network });
  const r = await postCommitment(c.crowdlock, { type: "notice", proposal: p.hash, notice });
  if (!r.ok) throw new t.Stop("Signed, but no relay took it. Try again on a better connection.");
  t.say(`Posted to ${r.accepted} of ${r.total} relays.`);
}
