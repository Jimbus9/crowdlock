// A member's jobs from a computer: join, lock, commit, take it home. The same
// functions the app's screens call, with questions in place of screens.
//
// Joining and locking also work with any other wallet: this shows what to sign
// and where to pay, and takes the signature back. Committing and taking a lock
// home need the wallet's words here, because an ordinary wallet doesn't know
// how to open a lock. (A Ledger does both in the app.)

import { cosignersInLink, cosignersOf, membershipOf, mayCommitTo, newestCosigner, locksOnRegister, rulesOf, rulesChanges, signedTargetOf } from "../../app/src/crowdlocks.mjs";
import { coinsToCommit, parseBtc } from "../../app/src/cosigning.mjs";
import { accountFromWords, buildCommitment, buildLock, checkCommitment, findOwnLocks, homeCost, lockFor, lockState, signStatement, signedLockRecord, takeHome, waitingBalance } from "../../app/src/wallet/core.mjs";
import { postCommitment, postToRelays } from "../../app/src/relays.mjs";
import { cancellationOf, phaseOf, proposalVersion } from "../js/proposals.mjs";
import { currentVersion, hasSigned } from "../js/crowdlock.mjs";
import { hrpFor, lockAddress, lockLine } from "../js/lockrecord.mjs";
import { lockDate, planLock } from "../js/lockplan.mjs";
import { verifyMembership } from "../js/verify.mjs";

const DAY = 86400;
const date = (t) => new Date(t * 1000).toISOString().slice(0, t % DAY ? 16 : 10).replace("T", " ") + (t % DAY ? " UTC" : "");
const length = (y) => (Number.isInteger(y) ? `${y} year${y === 1 ? "" : "s"}` : y * 365.25 < 1 ? `${Math.max(1, Math.round(y * 8766))} hour${Math.round(y * 8766) > 1 ? "s" : ""}` : `${Math.round(y * 365.25)} day${Math.round(y * 365.25) === 1 ? "" : "s"}`);
const FIRST = "It must be that wallet's first receiving address: the app and this tool open locks with that key and no other.";
const HOW = "Your wallet's backup words";

/** The whole declaration, and what a member signs. */
export async function read(t, link) {
  const { c } = await t.open(link);
  const v = c.versions[c.versions.length - 1];
  t.say(`\n${v.text}\n\nVersion ${v.version}. To join, a member signs this, exactly:\n\n  ${v.statement}`);
}

export async function join(t, link) {
  const { c } = await t.open(link);
  const f = c.crowdlock, v = c.versions[c.versions.length - 1], hrp = hrpFor(f.network);
  t.say(`\n${v.text}\n\nJoining ${f.name} means signing this. It is free and moves no money:\n\n  ${v.statement}\n\nThe key you sign with is the key that will own your locks, so use a wallet you mean to keep.`);
  const words = await t.wordsFor(null, `${HOW}, or press Enter to sign in another wallet`, { blank: true });
  let address, signature;
  if (words) {
    const account = accountFromWords(words, f.network);
    address = account.address; signature = signStatement(account, v.statement);
  } else {
    t.say(`\nIn your own wallet, sign the line above as a message, with an address starting ${hrp}1q. ${FIRST}`);
    address = await t.ask("That address:"); signature = await t.ask("The signature it gave:");
  }
  const checked = verifyMembership({ address, signature, message: v.statement, hrp });
  if (!checked.valid) throw new t.Stop(`That signature doesn't check: ${checked.reason}. Nothing was posted.`);
  const me = membershipOf(c.register, address);
  if (me && hasSigned(f, me, currentVersion(f).version)) throw new t.Stop(`${address} has already joined, and has signed this version.`);
  await t.yes(`\nPost it for ${address}? It goes on a public register and can't be taken back.`);
  const r = await postToRelays(f, { type: "join", address, signature });
  if (!r.ok) throw new t.Stop("No relay took it just now. Your signature is fine. Try again on a better connection.");
  t.say(`Joined: ${r.accepted} of ${r.total} relays have it.`);
}

export async function lock(t, link, _more, options) {
  const { c } = await t.open(link);
  const f = c.crowdlock, network = f.network, chain = t.chainFor(network, options), cosigner = newestCosigner(f);
  if (!cosigner) throw new t.Stop("It hasn't published a co-signer key, so nothing can be locked for it yet.");
  t.say(`\nLocking for ${f.name}. Nobody outside the project has reviewed this code yet. The smallest lock that counts is ${t.btc(f.minimum_counted_lock_sats)}.`);
  const years = f.lock_lengths_years.length === 1 ? f.lock_lengths_years[0] : await t.choose(f.lock_lengths_years, (y) => `${length(y)}: opens ${date(lockDate(y, Math.floor(Date.now() / 1000)))}`, "How long? Which number?");
  t.say("\nUntil its date you can't touch it. If bitcoin's price halves, you cannot sell. Locking is public and permanent: anybody can see it, and link it to your address.");
  const words = await t.wordsFor(null, `${HOW}, or press Enter to pay from another wallet`, { blank: true });
  const remember = (l) => t.keep((s) => { (s.locks ??= []).push({ crowdlock: f.declaration.sha256, network, address: l.address, locktime: l.locktime, cosignerPubkey: l.cosignerPubkey }); });

  if (!words) {
    const member = await t.ask("The address you joined with:");
    const plan = planLock({ crowdlock: f, register: c.register, member, years, now: Math.floor(Date.now() / 1000) });
    if (!plan.ok) throw new t.Stop(`${plan.reason}. Nothing was done.`);
    const terms = { address: plan.address, owner_pubkey: plan.ownerPubkey, cosigner_pubkey: plan.cosignerPubkey, locktime: plan.locktime };
    const line = lockLine(f.declaration.sha256, terms);
    t.say(`\nIt opens ${date(plan.locktime)}. An ordinary wallet can pay it but can't open it. To take it home you will need this wallet's backup words, here or in the app. ${FIRST}\n\nSign this in your wallet too, with the same address, so nobody can crowd your lock out:\n\n  ${line}\n`);
    const signature = await t.ask("The signature it gave (Enter to go without):");
    if (signature && !verifyMembership({ address: member, signature, message: line, hrp: hrpFor(network) }).valid) throw new t.Stop("That signature doesn't check. Nothing was done.");
    await t.yes("Post the lock's record, and show the address to pay?");
    remember({ address: plan.address, locktime: plan.locktime, cosignerPubkey: plan.cosignerPubkey });
    const r = await postToRelays(f, { type: "lock", ...terms, ...(signature ? { owner_signature: signature } : {}) });
    if (!r.ok) throw new t.Stop("No relay took its record, so the address isn't shown: a lock nobody knows of can't count. Try again on a better connection.");
    return t.say(`\nPosted to ${r.accepted} of ${r.total} relays. Now pay this address, within a few days, from your wallet:\n\n  ${plan.address}\n\nKeep a note of it with your backup words: with both, the lock can always be opened after ${date(plan.locktime)}.`);
  }

  const account = accountFromWords(words, network);
  if (!membershipOf(c.register, account.address)) throw new t.Stop(`This wallet (${account.address}) hasn't joined ${f.name} yet. Do that first, with "join".`);
  const waiting = await waitingBalance(chain, account.address);
  const minimum = BigInt(f.minimum_counted_lock_sats);
  if (waiting.confirmed < minimum) throw new t.Stop(`${t.btc(waiting.confirmed)} is waiting in this wallet, less than the smallest lock that counts. ${waiting.arriving > 0n ? `Another ${t.btc(waiting.arriving)} is on its way to it but hasn't confirmed yet. Run this again when it has.` : `Send bitcoin to ${account.address} and wait for it to confirm.`}`);
  const typed = await t.ask(`${t.btc(waiting.confirmed)} is waiting. How much to lock, in BTC (Enter for all of it):`);
  const sats = typed ? parseBtc(typed) : waiting.confirmed;
  if (sats === null || sats > waiting.confirmed) throw new t.Stop("That isn't an amount this wallet holds. Nothing was done.");
  if (sats < minimum) throw new t.Stop(`That is below ${t.btc(minimum)}, so it wouldn't count. Nothing was done.`);
  const l = lockFor({ account, cosignerPubkey: cosigner, locktime: lockDate(years, Math.floor(Date.now() / 1000)) });
  const tx = await buildLock({ account, chain, lock: l, feeRate: await chain.feeRate(), amount: sats === waiting.confirmed ? "all" : sats });
  await t.yes(`\nLock ${t.btc(tx.sent)} until ${date(l.locktime)}?\n  In: ${l.address}\n  Network fee: ${t.btc(tx.fee)}`);
  const { record } = await signedLockRecord(account, f, { address: l.address, cosigner_pubkey: cosigner, locktime: l.locktime });
  remember(l); // before any money moves
  await chain.broadcast(tx.hex);
  const r = await postToRelays(f, record);
  t.say(`Locked, in payment ${tx.txid}.\nThe lock's address: ${l.address}\nKeep a note of it with your backup words.${r.ok ? ` Its record is on ${r.accepted} of ${r.total} relays, and it counts once it confirms.` : " No relay took its record just now, so it doesn't count yet. Your bitcoin is safe. Run \"record\" with the link on a better connection."}`);
}

/** Post the records of this wallet's locks again, signed: ones no relay took, or nobody signed. */
export async function record(t, link) {
  const { c } = await t.open(link);
  const f = c.crowdlock, account = accountFromWords(await t.wordsFor(null, HOW), f.network);
  const known = new Map(locksOnRegister(c.register, account.address, f).map((l) => [l.address, l]));
  const mine = [...known.values(), ...ownLocks(t, account, f.network).filter((l) => l.crowdlock === f.declaration.sha256 && !known.has(l.address))].filter((l) => !l.recordSigned);
  if (!mine.length) throw new t.Stop("Every lock this wallet is known to have here already has a signed record.");
  await t.yes(`\nSign and post the record${mine.length === 1 ? "" : "s"} of:\n${mine.map((l) => `  ${l.address}, until ${date(l.locktime)}`).join("\n")}`);
  for (const l of mine) {
    const { record: signed } = await signedLockRecord(account, f, { address: l.address, cosigner_pubkey: l.cosignerPubkey, locktime: l.locktime });
    const r = await postToRelays(f, signed);
    t.say(r.ok ? `${l.address}: on ${r.accepted} of ${r.total} relays.` : `${l.address}: no relay took it. Try again on a better connection.`);
  }
}

// Locks this computer made, that are this wallet's: the address is worked out
// again from the terms, never believed.
function ownLocks(t, account, network) {
  return (t.store().locks ?? []).filter((l) => {
    try { return l.network === network && lockFor({ account, cosignerPubkey: l.cosignerPubkey, locktime: l.locktime }).address === l.address; } catch { return false; }
  });
}

export async function commit(t, link, _more, options) {
  const { c, load } = await t.open(link);
  const f = c.crowdlock, fp = f.declaration.sha256, network = f.network, chain = t.chainFor(network, options);
  const open = c.proposals.filter((p) => phaseOf(p) === "gathering" && !cancellationOf(p, c.destinations));
  if (!open.length) throw new t.Stop("No proposal is gathering commitments just now.");
  // Who approves where money may go, as this computer last saw it.
  const seen = t.store().rules?.[fp] ?? null, moved = rulesChanges(seen, rulesOf(c));
  if (moved.changed) await t.yes(`\nIts rules have changed since this computer last looked:\n${moved.notes.map((n) => `  ${n}`).join("\n")}\nAsk its founder why before going on. Go on?`);
  t.keep((s) => { (s.rules ??= {})[fp] = rulesOf(c); });
  const p = await t.choose(open, (x) => `${x.title}: ${t.btc(x.target_sats)}, gathering until ${t.day(x.closes)}`, "\nWhich number?");
  const account = accountFromWords(await t.wordsFor(null, HOW), network), me = membershipOf(c.register, account.address);
  if (!me) throw new t.Stop(`This wallet (${account.address}) hasn't joined ${f.name}.`);
  if (!mayCommitTo(c, me, p)) throw new t.Stop(`This proposal was published under version ${proposalVersion(p, f)} of the declaration, which this wallet hasn't signed. Run "join" to sign it.`);
  const { coins, already } = await coinsToCommit({ loaded: c, proposal: p, account, chain, network });
  if (!coins.length) throw new t.Stop(already ? "Everything this wallet could commit to it is already committed." : `This wallet has no lock on the register that stays shut long enough: past ${t.day(p.settles_by)}, and a week more.`);
  const pick = coins.length === 1 ? coins[0] : await t.choose(coins, (x) => `${t.btc(x.coin.value)}, locked until ${date(x.lock.locktime)}`, "Which lock? (Run this again for another.) Which number?");
  const typed = await t.ask(`This lock holds ${t.btc(pick.coin.value)}. How much to commit, in BTC (Enter for all of it):`);
  const amount = typed ? parseBtc(typed) : "all";
  if (amount === null || (amount !== "all" && amount > BigInt(pick.coin.value))) throw new t.Stop("That isn't an amount this lock holds. Nothing was done.");
  const made = await buildCommitment({ account, chain, lock: pick.lock, coin: pick.coin, proposalHash: p.hash, destination: p.destination, amount, feeRate: await chain.feeRate(), maxFee: f.max_commitment_fee });
  await t.yes(`\n${p.title}\n\n${p.text}\n\n  You commit: ${t.btc(made.committed)}\n  It would pay: ${p.destination}\n  Network fee, paid only if it settles: ${t.btc(made.fee)}${made.remainder > 0n ? `\n  Stays locked, to the same date: ${t.btc(made.remainder)}` : ""}\n  Binding until ${t.day(p.closes)}\n\nA commitment can't be withdrawn. Nothing moves unless the target is reached and the co-signer completes it. Until your lock opens it stays valid, even if the proposal fails, so a dishonest co-signer could still complete it, but only to that seller and for that amount.`);
  // The rules read again now: nothing is posted if they moved meanwhile.
  const fresh = await load();
  if (!fresh.ok) throw new t.Stop("It couldn't be read again just now, so nothing was posted.");
  const since = rulesChanges(rulesOf(c), rulesOf(fresh));
  if (since.changed) throw new t.Stop(`Its rules changed just now, so nothing was posted: ${since.notes[0]}`);
  const v = await checkCommitment({ record: made.record, crowdlock: fresh.crowdlock, proposal: p, destinations: fresh.destinations, chain, network });
  if (!v.valid) throw new t.Stop(`The commitment didn't pass its own check, so nothing was posted: ${v.reason}`);
  const r = await postCommitment(f, { type: "commitment", proposal: p.hash, record: made.record });
  if (!r.ok) throw new t.Stop("No relay took it just now, so it isn't committed. Try again on a better connection.");
  t.say(`Committed: ${r.accepted} of ${r.total} relays have it. Nothing has moved.`);
}

/**
 * The lock at this address, if it is this wallet's: its date is one of a few
 * thousand midnights, so each is tried. Nothing is asked of anybody.
 */
export function findLock({ address, ownerPubkey, cosigners, hrp, now = Math.floor(Date.now() / 1000) }) {
  const want = String(address).trim().toLowerCase(), first = Date.UTC(2026, 9, 1) / 1000;
  for (const cosignerPubkey of cosigners) for (let t = first; t <= now + 11 * 366 * DAY; t += DAY) {
    try { if (lockAddress({ ownerPubkey, cosignerPubkey, locktime: t }, hrp) === want) return { address: want, locktime: t, cosignerPubkey }; } catch { break; }
  }
  return null;
}

export async function home(t, link, _more, options) {
  // Works with the relays silent too: the link names a co-signer key, and that,
  // the wallet's words and the lock's address are all it takes.
  let c = null;
  try { c = (await t.open(link)).c; }
  catch (e) { if (!(e instanceof t.Stop) || !signedTargetOf(link)) throw e; t.say(`${e.message}\nGoing on without it, with the co-signer keys in the link.`); }
  let network = c?.crowdlock.network;
  if (!network) network = (await t.ask("Real bitcoin or test bitcoin? (real/test)")).toLowerCase() === "test" ? "testnet4" : "mainnet";
  const chain = t.chainFor(network, options), account = accountFromWords(await t.wordsFor(null, HOW), network);
  const keys = [...(c ? cosignersOf(c.crowdlock) : []), ...cosignersInLink(link)], cosigners = [...new Set(keys.map((k) => k.key))];
  const locks = new Map([...ownLocks(t, account, network), ...(c ? locksOnRegister(c.register, account.address, c.crowdlock) : [])].map((l) => [l.address, l]));
  const medianTime = await chain.medianTime(), ready = [];
  const look = async (l) => {
    const st = await lockState({ chain, lock: l, medianTime, quick: true });
    if (st.state === "lapsed") ready.push({ l, sats: st.confirmed });
    else if (st.confirmed + st.arriving > 0n) t.say(`  ${t.btc(st.confirmed + st.arriving)} in ${l.address}: opens ${date(l.locktime)}`);
  };
  t.say("");
  t.say("Looking through this wallet's payments for its locks…");
  try {
    const r = await findOwnLocks({ chain, account, cosigners: keys, longest: Math.max(11, ...(c?.crowdlock.lock_lengths_years ?? [])) });
    for (const l of r.locks) if (!locks.has(l.address)) locks.set(l.address, l);
    if (!r.complete) t.say("Not all of its payments could be read, so there may be more.");
  } catch (e) { t.say(`They couldn't be read just now: ${e.message}`); }
  for (const l of locks.values()) await look(l);
  while (!ready.length) {
    const typed = await t.ask("No lock of this wallet's that has opened was found. If you know one's address, type it (Enter to stop):");
    if (!typed) throw new t.Stop("Nothing was done.");
    let l = findLock({ address: typed, ownerPubkey: account.publicKey, cosigners, hrp: hrpFor(network) });
    if (!l) {
      const other = (await t.ask("That isn't a lock of this wallet's with the co-signer keys known here. If you know another co-signer key, type it (Enter to stop):")).toLowerCase();
      l = other ? findLock({ address: typed, ownerPubkey: account.publicKey, cosigners: [other], hrp: hrpFor(network) }) : null;
      if (!l) throw new t.Stop("It can't be opened with these words. Check the words are the right wallet's, and the address is the lock's.");
    }
    await look(l);
    if (!ready.length) throw new t.Stop(l.locktime > medianTime ? `That lock is yours. It opens ${date(l.locktime)}, and nothing can open it sooner.` : "That lock is yours, and there is nothing in it.");
  }
  const one = ready.length === 1 ? ready[0] : await t.choose(ready, (x) => `${t.btc(x.sats)} in ${x.l.address}`, "Which to take home? (Run this again for another.) Which number?");
  const to = (await t.ask(`${t.btc(one.sats)} can come home. Where to? (Enter for this wallet, ${account.address}):`)) || account.address;
  const feeRate = await chain.feeRate(), { dear, total } = await homeCost({ account, chain, lock: one.l, feeRate, to });
  const tx = await takeHome({ account, chain, lock: one.l, feeRate, medianTime, to });
  await t.yes(`\nSend ${t.btc(tx.sent)}\n  To: ${to}\n  Network fee: ${t.btc(tx.fee)}${dear ? `\n\nWARNING: that fee is ${Math.round(Number(tx.fee * 100n / total))}% of the lock. Fees rise and fall, and the lock is safe where it is: you can do this on any later day.` : ""}\nIt can't be undone.`);
  await chain.broadcast(tx.hex);
  t.say(`On its way home, in payment ${tx.txid}.`);
}
