// Commitments: building one, checking one, completing one, and what a spent one paid.
// Part of the wallet's key module: see core.mjs for the rule every part keeps.

import { generateMnemonic, validateMnemonic, mnemonicToSeedSync } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { BIP32, Output, Psbt, signers, networks, keyExpressionBIP32 } from "@bitcoinerlab/descriptors";
import * as ecc from "@bitcoinerlab/secp256k1";
import bs58check from "bs58check";
import { Transaction, script as bscript, address as baddress, crypto as bcrypto } from "bitcoinjs-lib";
import * as ledgerApi from "@bitcoinerlab/descriptors/ledger";
// The register's own verifier, shared with the website: the message hash a
// signature is made over is computed by exactly the code that later checks it.
import { messageHash, verifyMembership, memberAddressForOwnerKey, canonicalAddress } from "../../../method/js/verify.mjs";
// The lock's script and address, and the destinations list's rules, are the
// register's own browser-safe code (held to the reference code by its tests).
import { lockScript as lockScriptOf, lockAddress as lockAddressOf, lockLine } from "../../../method/js/lockrecord.mjs";
import { countLine, readCount } from "../../../method/js/tally.mjs";
import { attestationStatement, cancellationOf, destinationIsPermitted, approversOf, stampsFor, SETTLE_MARGIN, commitmentEligible } from "../../../method/js/proposals.mjs";
import { isCosignerOf } from "../../../method/js/crowdlock.mjs";
import { fileHash, fileLine, handoverLine, checkSigned, signerOf } from "../../../method/js/rulebook.mjs";
import { readHistory } from "../../../method/js/release.mjs";

import { NETWORKS, dustFor, fromHex, toBase64, toHex } from "./base.mjs";
import { COSIGNER_PATH, cosignerKeyFromWords, tidyWords, wordsAreValid } from "./keys.mjs";
import { lockDescriptor, lockFor, lockPolicyName, signWith } from "./locks.mjs";
import { coinSource } from "./sending.mjs";

// ---------------------------------------------------------------------------
// Committing a lock to a purchase (spec/commitment-format.md)
// ---------------------------------------------------------------------------

/**
 * The output that names the proposal: OP_RETURN and the proposal's 32-byte
 * hash, carrying no money. It is the last output of every commitment, so the
 * owner's signature covers which proposal the payment is for. Without it a
 * commitment could be relabelled for any other proposal paying the same
 * address (method/lock/commitment.mjs, proposalMarker).
 */
export function proposalMarker(proposalHash) {
  const out = new Uint8Array(34);
  out[0] = 0x6a; out[1] = 0x20; out.set(fromHex(proposalHash), 2);
  return out;
}

// The size of a finished commitment, for its fee. Worked out from its parts,
// because the library's own figure is for the cheaper way out of a lock (the
// owner alone, one signature), and a commitment leaves by the other, with
// two: about a tenth bigger.
const SIGNATURE_BYTES = 72; // the most a low-S signature takes, with its last byte
function commitmentVsize({ destinationScript, scriptLength, withRemainder }) {
  const output = (len) => 8 + 1 + len;
  const base = 4 + 1 + (36 + 1 + 4) + 1 + output(destinationScript.length) + (withRemainder ? output(34) : 0) + output(34) + 4;
  const witness = 2 + 1 + (1 + SIGNATURE_BYTES) + 1 + (1 + SIGNATURE_BYTES) + (1 + scriptLength);
  return Math.ceil((base * 4 + witness) / 4);
}
/**
 * How one coin of a lock divides: what reaches the seller, the fee, and what
 * goes back into the lock. buildCommitment signs exactly this; the Commit page
 * asks it first, so that what can't be signed is said before anybody is asked
 * to sign. `problem` says why it can't be, or is null. With a fee over the
 * limit, `over` is true and `smallest` is the least that can be committed at this fee rate, or
 * null if this coin doesn't hold enough for any amount to do.
 *
 * @param {{ value: bigint, amount: bigint | "all", feeRate: number, maxFee?: number, destinationScript: Uint8Array, backScript: Uint8Array, scriptLength: number }} args
 */
function splitCommitment({ value, amount, feeRate, maxFee = 0.01, destinationScript, backScript, scriptLength }) {
  const feeFor = (withRemainder) => BigInt(Math.ceil(commitmentVsize({ destinationScript, scriptLength, withRemainder }) * feeRate));
  // What each output must hold for the network to pass the payment on.
  const leastCommitted = dustFor(destinationScript), leastBack = dustFor(backScript);
  const whole = feeFor(false), part = feeFor(true);
  const result = (problem, over = false, smallest = /** @type {bigint | "all" | null} */ (null)) => ({ fee, committed, remainder, problem, over, smallest });

  let committed = value - whole, remainder = 0n, fee = whole;
  if (amount !== "all") {
    committed = BigInt(amount); fee = part; remainder = value - committed - fee;
    if (committed <= 0n) return result("commit an amount above nothing");
    if (remainder < 0n) return result("that is more than this coin holds, after the fee");
    // A remainder too small to be worth an output goes to the destination too.
    if (remainder < leastBack) { fee = whole; committed = value - fee; remainder = 0n; }
  }
  if (committed < leastCommitted) return result("too little left to commit after the fee");
  // The spec's own sanity check: verifiers refuse a fee above this share.
  const tooBig = (f, c) => Number(f) > Number(c) * maxFee;
  if (tooBig(fee, committed)) {
    // Rounded up to a hundred sats, so it can be typed. Too near the whole
    // coin to leave anything worth an output, only the whole coin will do.
    const least = BigInt(Math.ceil(Number(part) / maxFee / 100) * 100);
    const smallest = value - least - part >= leastBack ? least : tooBig(whole, value - whole) ? null : "all";
    const btc = (v) => (Number(v) / 1e8).toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
    return result(`the fee (${fee} sats at ${feeRate} sat/vB) would be more than ${+(maxFee * 100).toFixed(4)}% of what is committed. ${smallest === null ? "At this fee rate this lock holds too little to commit any of it. Choose a slower fee, or wait for fees to fall" : smallest === "all" ? "At this fee rate only the whole of it can be committed. Commit all of it, or choose a slower fee" : `At this fee rate the smallest commitment is about ${btc(smallest)} BTC. Commit at least that, or choose a slower fee`}`, true, smallest);
  }
  return result(null);
}

/**
 * The same for a lock on this phone, before anything is signed.
 *
 * @param {{ account: any, lock: any, value: number | bigint, destination: string, amount: bigint | "all", feeRate: number, maxFee?: number }} args
 */
export function commitmentCost({ account, lock, value, destination, amount, feeRate, maxFee }) {
  const terms = { ownerPubkey: account.publicKey, cosignerPubkey: lock.cosignerPubkey, locktime: lock.locktime };
  return splitCommitment({
    value: BigInt(value), amount, feeRate, maxFee,
    destinationScript: baddress.toOutputScript(String(destination).trim(), account.network),
    backScript: baddress.toOutputScript(lockAddressOf(terms, account.network.bech32), account.network),
    scriptLength: lockScriptOf(terms).length,
  });
}

/** The size the finished payment will have, given the commitment as recorded (the co-signer's signature still to come). */
function completedVsize(tx) {
  return Math.ceil((tx.weight() + SIGNATURE_BYTES) / 4);
}

/**
 * The owner's half of a purchase: one coin of one lock, spent down the
 * purchase branch to the proposal's destination, signed by the owner only.
 * Nothing is broadcast and nothing moves. Without the co-signer's signature
 * this transaction can never be valid, so the record can be published freely.
 *
 * `coin` is one confirmed coin of the lock ({ txid, vout, value }); a
 * commitment spends exactly one. `amount` is what reaches the destination
 * (BigInt sats), or "all": the whole coin less the fee. Committing part of a
 * coin sends the rest straight back to the same lock — same owner, same
 * co-signer, same date — which is the one remainder the spec always accepts.
 *
 * The library's own signers do the signing (backup words here, or the Ledger
 * on the device). The library can't finish this transaction, because it is
 * half of one, so the witness is laid out here in the commitment format's
 * fixed shape — [co-signer's slot (empty), branch selector (empty, the
 * purchase branch), owner's signature, script] — exactly as
 * method/lock/commitment.mjs lays it out and the co-signer later completes.
 *
 * @param {{ account: any, chain: any, lock: any, coin: { txid: string, vout: number, value: number }, proposalHash: string, destination: string, amount: bigint | "all", feeRate: number, maxFee?: number }} args
 * @returns {Promise<{ record: any, fee: bigint, committed: bigint, remainder: bigint }>}
 */
export async function buildCommitment({ account, chain, lock, coin, proposalHash, destination, amount, feeRate, maxFee = 0.01 }) {
  const net = account.network;
  if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > 1000) {
    throw new Error("fee rate must be between 1 and 1000 sats per vbyte");
  }
  if (!/^[0-9a-f]{64}$/.test(String(proposalHash ?? ""))) throw new Error("that is not a proposal's hash");
  const check = lockFor({ account, cosignerPubkey: lock.cosignerPubkey, locktime: lock.locktime });
  if (check.address !== lock.address) throw new Error("those lock terms do not make that address — refusing");

  // The library describes the input (script, coin, key path). Given both
  // keys it would still pick the cheaper going-home branch, which needs the
  // date (method/lock/library-check found this on 28 October), so the
  // transaction's date is set to none below, before anything is signed: the
  // owner then signs the purchase spend, which declares no date.
  const descriptor = lockDescriptor(account, check.cosignerPubkey, lock.locktime, lock.cosignerXpub);
  const out = new Output({
    descriptor, network: net,
    signersPubKeys: [fromHex(account.publicKey), fromHex(check.cosignerPubkey)],
  });
  let dest;
  try { dest = new Output({ descriptor: `addr(${String(destination).trim()})`, network: net }); }
  catch { throw new Error("the proposal's destination is not an address on this network"); }
  const back = new Output({ descriptor: lockDescriptor({ ...account, kind: "words" }, check.cosignerPubkey, lock.locktime), network: net });

  const value = BigInt(coin.value);
  const destinationScript = dest.getScriptPubKey();
  const lockScriptLength = out.getWitnessScript()?.length;
  if (!lockScriptLength) throw new Error("the lock's script is missing — refusing");
  const { fee, committed, remainder, problem } = splitCommitment({ value, amount, feeRate, maxFee, destinationScript, backScript: back.getScriptPubKey(), scriptLength: lockScriptLength });
  if (problem) throw new Error(problem);

  const psbt = new Psbt({ network: net });
  out.updatePsbtAsInput({ psbt, txHex: await coinSource(chain, coin), vout: coin.vout });
  dest.updatePsbtAsOutput({ psbt, value: committed });
  if (remainder > 0n) back.updatePsbtAsOutput({ psbt, value: remainder });
  // Last, the proposal itself, so that what is signed says what it is for.
  psbt.addOutput({ script: proposalMarker(proposalHash), value: 0n });
  psbt.setLocktime(0);
  if (psbt.locktime !== 0 || psbt.txInputs.length !== 1) throw new Error("a commitment spends one coin and declares no date — refusing");
  // The signature will cover these two, so nobody could put them right
  // afterwards: a version the network passes on, and no waiting period.
  if (psbt.version !== 1 && psbt.version !== 2) throw new Error("a commitment must be an ordinary version 1 or 2 transaction — refusing");
  if ((psbt.txInputs[0].sequence & 0x80000000) === 0) throw new Error("a commitment's input must set no waiting period — refusing");

  await signWith(account, psbt, [{ descriptor, name: lockPolicyName(lock.locktime) }]);

  const sigs = psbt.data.inputs[0].partialSig ?? [];
  const mine = sigs.find((p) => toHex(p.pubkey) === account.publicKey);
  if (!mine || sigs.length !== 1) throw new Error("the wallet did not sign this commitment as expected — refusing");
  const witnessScript = out.getWitnessScript();
  if (!witnessScript) throw new Error("the lock's script is missing — refusing");

  const tx = Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer());
  tx.setWitness(0, [new Uint8Array(0), new Uint8Array(0), mine.signature, witnessScript]);
  // The fee was worked out before anything was built. Check it against the
  // payment as built: never under what the network needs to pass it on.
  if (fee < BigInt(completedVsize(tx))) throw new Error("the fee came out below what the network needs — refusing");

  const record = {
    proposal: proposalHash,
    lock: { address: lock.address, owner_pubkey: account.publicKey, cosigner_pubkey: check.cosignerPubkey, locktime: lock.locktime },
    tx: tx.toHex(),
  };
  if (remainder > 0n) record.remainder = { owner_pubkey: account.publicKey, cosigner_pubkey: check.cosignerPubkey, locktime: lock.locktime };
  return { record, fee, committed, remainder };
}

/**
 * Check a commitment, as the co-signer and the proposal page must before
 * counting or completing it. The same checks, in the same order and with the
 * same verdicts, as verifyCommitment in method/lock/commitment.mjs — which runs
 * only in Node — and held to it by the chain tests.
 *
 * `proposal` is a checked proposal from method/js/proposals.mjs; `destinations`
 * the Crowdlock's destinations file. The coin's value, and whether it is still
 * unspent, come from the chain.
 *
 * `coin` in the answer is the coin the commitment spends ("txid:vout"), so a
 * caller adding up a pile can count each coin once: two commitments spending
 * the same coin can never both be paid.
 *
 * @returns {Promise<{ valid: boolean, reason: string, committedSats: number, fee: number, ownerPubkey?: string, coin?: string }>}
 */
export async function checkCommitment({ record, crowdlock, proposal, destinations, chain, network }) {
  const net = typeof network === "string" ? NETWORKS[network].network : (network.network ?? network);
  const hrp = net.bech32;
  const fail = (reason) => ({ valid: false, reason, committedSats: 0, fee: 0 });
  if (record?.proposal !== proposal.hash) return fail("record names a different proposal");
  const L = record.lock ?? {};
  let script, derived;
  try {
    const terms = { ownerPubkey: L.owner_pubkey, cosignerPubkey: L.cosigner_pubkey, locktime: L.locktime };
    script = lockScriptOf(terms); derived = lockAddressOf(terms, hrp);
  } catch (e) { return fail(`lock fields are not a valid lock: ${e.message}`); }
  if (derived !== L.address) return fail("lock address does not re-derive from the stated keys and locktime");
  if (!isCosignerOf(crowdlock, L.cosigner_pubkey)) return fail(`the lock's co-signer is not ${crowdlock.name}'s — this commitment belongs to a different Crowdlock, or to none`);
  // The lock must still be shut when the proposal's settling ends, or its
  // owner could take the money home first (method/lock/commitment.mjs).
  // A lock dated by block height is for a private test chain only: anywhere
  // else it may already be open.
  if (L.locktime < 500000000) {
    if (hrp !== "bcrt") return fail("the lock is dated by block height, which only a private test chain uses — on a real network it may already be open, so its money isn't committed");
  } else {
    const settles = Date.parse(proposal.settles_by ?? proposal.settlesBy ?? "");
    if (Number.isNaN(settles)) return fail("the proposal's settling date can't be read, so whether the lock outlasts it can't be checked");
    if (!(L.locktime > settles / 1000 + (hrp === "bcrt" ? 0 : SETTLE_MARGIN))) return fail("the lock opens before the proposal's settling ends, or within a week of it, so its owner could take the money home before the payment confirms");
  }

  let tx;
  try { tx = Transaction.fromHex(record.tx); } catch (e) { return fail(`transaction will not parse: ${e.message}`); }
  if (tx.ins.length !== 1) return fail(`${tx.ins.length} inputs, must be exactly 1`);
  // The input's own script must be empty: the owner's signature does not
  // cover it, and a lock's spend that has one is never mined (method/lock/commitment.mjs).
  if (tx.ins[0].script.length !== 0) return fail("its input carries a script, which a spend of a lock never does — the network would not take it");
  const w = tx.ins[0].witness;
  if (w.length !== 4) return fail(`witness has ${w.length} items, the purchase branch has 4`);
  if (w[0].length !== 0) return fail("the co-signer's slot is not empty — this is a completed spend, not a commitment");
  if (w[1].length !== 0) return fail("branch selector is not empty, so this takes the going-home branch");
  if (toHex(w[3]) !== toHex(script)) return fail("witness script is not the lock's script");

  // The coin it spends: its value (the signature covers it) and whether it is still there.
  const txid = toHex(Uint8Array.from(tx.ins[0].hash).reverse());
  const coin = (await chain.utxos(L.address)).find((u) => u.txid === txid && u.vout === tx.ins[0].index);
  // The owner's signature is checked whether or not the coin is still there.
  // A spent coin's value is read from the payment that made it. Otherwise
  // copies of a paid commitment with any signature at all would read as
  // "paid" again, and anyone could inflate the paid total.
  let value = coin ? BigInt(coin.value) : null;
  if (value === null) {
    try {
      const spent = await coinOnce(chain, txid, tx.ins[0].index);
      // The coin must have been a coin OF THIS LOCK. Otherwise a payment from
      // an ordinary wallet, dressed as a spend of a lock, would pass as a
      // commitment whose coin "has already been spent", and count as paid.
      if (spent && toHex(spent.script) !== toHex(lockOutputScript(script))) return fail("the coin it spends was never a coin of the lock it names, so this is not a spend of that lock");
      if (spent) value = BigInt(spent.value);
    } catch { /* below */ }
    if (value === null) return fail("the coin it spends can't be read from the chain just now, so its signature can't be checked");
  }
  {
    let sigOk = false;
    try {
      const decoded = bscript.signature.decode(w[2]);
      const sighash = tx.hashForWitnessV0(0, script, value, Transaction.SIGHASH_ALL);
      // Strict: a signature with a high S value is refused, as the network refuses to pass one on.
      sigOk = decoded.hashType === Transaction.SIGHASH_ALL && ecc.verify(sighash, fromHex(L.owner_pubkey), decoded.signature, true);
    } catch { sigOk = false; }
    if (!sigOk) return fail("the owner's signature does not verify over this transaction");
  }
  if (tx.locktime !== 0) return fail(`declares nLockTime ${tx.locktime}, must be 0`);
  // The owner's signature covers these two, so a commitment that gets them
  // wrong can never be put right by anyone else: it would count and never pay.
  if (tx.version !== 1 && tx.version !== 2) return fail(`is transaction version ${tx.version}, which the network does not pass on — must be 1 or 2`);
  if ((tx.ins[0].sequence & 0x80000000) === 0) return fail("its sequence number sets a waiting period before it could be mined — it must set none");

  // The last output names this proposal, inside what the owner signed.
  if (tx.outs.length < 2 || tx.outs.length > 3) return fail(`${tx.outs.length} outputs, must be 2 or 3`);
  const marker = tx.outs[tx.outs.length - 1];
  if (toHex(marker.script) !== toHex(proposalMarker(proposal.hash)) || BigInt(marker.value) !== 0n) {
    return fail("the payment does not name this proposal inside it — it could have been signed for another");
  }
  let out0;
  try { out0 = baddress.fromOutputScript(tx.outs[0].script, net); } catch { return fail("output 0 is not a recognisable address"); }
  if (canonicalAddress(out0) !== canonicalAddress(proposal.destination)) return fail(`output 0 pays ${out0}, but the proposal names ${proposal.destination}`);
  // Only this Crowdlock's own co-signer key approves a destination, and the
  // list must be this Crowdlock's: never what a list says of itself.
  // Its age is counted from its stamp's block, read from the chain.
  const rules = approversOf(crowdlock, hrp);
  const entries = destinations?.entries ?? [];
  if (cancellationOf(proposal, destinations)) return fail("the co-signer has cancelled this proposal");
  const stamps = await stampsFor(entries, [out0], (id) => chain.tx(id));
  const permitted = destinationIsPermitted({
    address: out0, entries, opensAt: proposal.opens,
    minimumAgeDays: crowdlock.destination_wait_days, approvers: rules.approvers, retired: rules.retired, instance: rules.instance, hrp, stamps,
  });
  if (!permitted.permitted) return fail(`destination not permitted: ${permitted.reason}`);

  const committedSats = Number(tx.outs[0].value);
  if (BigInt(committedSats) < dustFor(tx.outs[0].script)) return fail(`commits ${committedSats} sats, too little for the network to pass on`);
  if (tx.outs.length === 3) {
    const r = record.remainder;
    if (!r) return fail("has a second output but no remainder lock declared to check it against");
    let back;
    try { back = lockAddressOf({ ownerPubkey: r.owner_pubkey, cosignerPubkey: r.cosigner_pubkey, locktime: r.locktime }, hrp); }
    catch (e) { return fail(`remainder lock is not a valid lock: ${e.message}`); }
    let out1 = null;
    try { out1 = baddress.fromOutputScript(tx.outs[1].script, net); } catch {}
    if (out1 !== back) return fail("output 1 does not pay the declared remainder lock");
    if (r.owner_pubkey !== L.owner_pubkey) return fail("remainder lock has a different owner — this would move coins out of the owner's hands");
    if (r.locktime < L.locktime) return fail("remainder lock expires earlier than the lock being spent — an early escape");
    if (!isCosignerOf(crowdlock, r.cosigner_pubkey)) return fail("remainder lock is co-signed by a different Crowdlock");
    if (BigInt(tx.outs[1].value) < dustFor(tx.outs[1].script)) return fail(`returns ${Number(tx.outs[1].value)} sats to the lock, too little for the network to pass on`);
  }
  if (!coin) return fail("the coin has already been spent, so this commitment is void");
  // A coin that hasn't confirmed can be replaced by its sender and vanish, so
  // it counts toward nothing.
  if (!coin.confirmed) return fail("the coin it spends hasn't confirmed yet, so it counts toward nothing");
  // A coin a miner paid itself in its own block can't be spent until 100
  // blocks have followed: confirmed, but not yet money.
  if (Number.isInteger(coin.height) && typeof chain.tipHeight === "function" && typeof chain.tx === "function") {
    let maturing = false;
    try {
      const funding = await chain.tx(coin.txid);
      if (!funding) throw new Error("the explorer can't show where it came from");
      if (funding.vin?.[0]?.is_coinbase) maturing = (await chain.tipHeight()) - coin.height + 1 < 100;
    } catch (e) { return fail(`whether the coin it spends can be spent yet couldn't be checked (${String(e?.message ?? e)})`); }
    if (maturing) return fail("the coin it spends is a new block's reward, which can't be spent until 100 blocks have followed it");
  }
  const fee = coin.value - tx.outs.reduce((n, o) => n + Number(o.value), 0);
  if (fee < 0) return fail("outputs exceed the input");
  const feeLimit = Math.min(crowdlock.max_commitment_fee, 0.05); // never more than 5%, whatever the file says
  if (fee > committedSats * feeLimit) {
    return fail(`fee of ${fee} sats is more than ${feeLimit * 100}% of the ${committedSats} committed — refusing in case of a client bug`);
  }
  const least = completedVsize(tx);
  if (fee < least) return fail(`fee of ${fee} sats is below the ${least} the network needs to pass this payment on`);
  return { valid: true, reason: "", committedSats, fee, rate: fee / least, ownerPubkey: L.owner_pubkey, coin: `${txid}:${tx.ins[0].index}` };
}

// Working out a signature takes a phone a few hundredths of a second, so a
// flood of junk could keep it busy for minutes. One reading spends this long on
// new ones and says the rest are still to do; what it has worked out is
// remembered while the app is open, so each reading gets further and the whole
// flood is got through.
export const SIGNATURE_TIME = 20000; // milliseconds
const MOST_REMEMBERED = 50000;
const workedOut = new Map(); // what was signed, by whom, and the signature -> is it theirs?

/**
 * Which of these records did their lock's owner sign? For readPile (`screen`):
 * one answer each, in order, { ok: true, id, record } | { ok: false, reason } |
 * { unknown: true, reason }.
 *
 * Anybody can post a record naming anybody's lock, so this comes before any
 * limit on how many are looked at, and costs the chain one question a lock
 * (a few more if a coin has been spent since), however many records name it.
 *
 * `record` is the commitment in its one standard form. The owner's signature
 * covers the payment and nothing beside it, so a stranger can post a member's
 * payment again with another remainder lock written next to it, or the same
 * payment written another way. The first is refused here, because the payment's
 * own output says which lock is right; the second comes out identical.
 */
export async function signedByOwners({ records, chain, network, time = SIGNATURE_TIME, known = workedOut }) {
  const net = typeof network === "string" ? NETWORKS[network].network : (network.network ?? network);
  const no = (reason) => ({ ok: false, reason });
  const low = (x) => String(x ?? "").toLowerCase();
  const started = Date.now();
  let worked = 0;
  const answers = new Array(records.length);
  const byLock = new Map();
  records.forEach((r, i) => {
    try {
      const T = r.lock;
      const L = { owner_pubkey: low(T.owner_pubkey), cosigner_pubkey: low(T.cosigner_pubkey), locktime: T.locktime };
      L.address = lockAddressOf({ ownerPubkey: L.owner_pubkey, cosignerPubkey: L.cosigner_pubkey, locktime: L.locktime }, net.bech32);
      if (L.address !== low(T.address)) { answers[i] = no("its lock's address is not the one its terms make"); return; }
      const script = lockScriptOf({ ownerPubkey: L.owner_pubkey, cosignerPubkey: L.cosigner_pubkey, locktime: L.locktime });
      const tx = Transaction.fromHex(r.tx);
      if (tx.ins.length !== 1 || tx.ins[0].script.length !== 0) { answers[i] = no("it does not spend exactly one coin of a lock"); return; }
      const w = tx.ins[0].witness;
      if (w.length !== 4 || w[0].length !== 0 || w[1].length !== 0 || toHex(w[3]) !== toHex(script)) { answers[i] = no("it is not a commitment from the lock it names"); return; }
      const last = tx.outs[tx.outs.length - 1];
      if (tx.outs.length < 2 || tx.outs.length > 3 || toHex(last.script) !== toHex(proposalMarker(r.proposal)) || BigInt(last.value) !== 0n) { answers[i] = no("its payment does not name this proposal inside it"); return; }
      const record = { proposal: r.proposal, lock: L, tx: tx.toHex() };
      if (tx.outs.length === 3) {
        const R = { owner_pubkey: low(r.remainder?.owner_pubkey), cosigner_pubkey: low(r.remainder?.cosigner_pubkey), locktime: r.remainder?.locktime };
        let back = null;
        try { back = baddress.toOutputScript(lockAddressOf({ ownerPubkey: R.owner_pubkey, cosignerPubkey: R.cosigner_pubkey, locktime: R.locktime }, net.bech32), net); } catch {}
        if (!back || toHex(back) !== toHex(tx.outs[1].script)) { answers[i] = no("its payment does not return the remainder to the lock the record names"); return; }
        record.remainder = R;
      }
      const coin = `${toHex(Uint8Array.from(tx.ins[0].hash).reverse())}:${tx.ins[0].index}`;
      if (!byLock.has(L.address)) byLock.set(L.address, []);
      byLock.get(L.address).push({ i, tx, script, coin, record, sig: w[2] });
    } catch { answers[i] = no("it cannot be read"); }
  });
  for (const [address, list] of byLock) {
    // Every coin the lock holds, and, if one of these names a coin that isn't
    // among them, every coin it has ever held.
    let values;
    try {
      values = new Map((await chain.utxos(address)).map((u) => [`${u.txid}:${u.vout}`, u.value]));
      if (list.some((x) => !values.has(x.coin))) {
        const h = await readHistory(() => chain.txs(address), (last) => chain.txsAfter(address, last));
        for (const t of h.txs) (t.vout ?? []).forEach((o, n) => { if (String(o?.scriptpubkey_address ?? "").toLowerCase() === address.toLowerCase()) values.set(`${t.txid}:${n}`, o.value); });
      }
    } catch (e) { for (const x of list) answers[x.i] = { unknown: true, reason: String(e?.message ?? e) }; continue; }
    for (const x of list) {
      if (!values.has(x.coin)) { answers[x.i] = no("it does not spend a coin that lock has held"); continue; }
      const value = BigInt(values.get(x.coin));
      // Everything the answer depends on: the payment with its signature, the
      // lock's keys and date, and what the coin holds.
      const key = `${x.record.tx} ${address} ${value}`;
      let ok = known.get(key);
      if (ok === undefined) {
        if (worked > 0 && Date.now() - started > time) { answers[x.i] = { unknown: true, reason: "a great many were posted for this proposal, and there are more to look at" }; continue; }
        worked++;
        ok = false;
        try {
          const decoded = bscript.signature.decode(x.sig);
          const sighash = x.tx.hashForWitnessV0(0, x.script, value, Transaction.SIGHASH_ALL);
          ok = decoded.hashType === Transaction.SIGHASH_ALL && ecc.verify(sighash, fromHex(x.record.lock.owner_pubkey), decoded.signature, true);
        } catch {}
        if (known.size >= MOST_REMEMBERED) known.clear();
        known.set(key, ok);
        if (worked % 10 === 0) await new Promise((r) => setTimeout(r, 0)); // let the screen breathe
      }
      answers[x.i] = ok ? { ok: true, id: x.tx.getId(), record: x.record } : no("the lock's owner has not signed it");
    }
  }
  return answers;
}

/**
 * The co-signer's failure notice, signed with the co-signer key these words
 * make, for a proposal that did not reach its target. Returns { address,
 * signature } to publish; checked by noticeIsGenuine in method/js/proposals.mjs.
 */
export function signNoticeWith({ words, crowdlock, statement, network }) {
  const tidy = tidyWords(words);
  if (!wordsAreValid(tidy)) throw new Error("those are not valid backup words — check the spelling and the order");
  const node = BIP32.fromSeed(mnemonicToSeedSync(tidy), networks.bitcoin).derivePath(COSIGNER_PATH);
  const pub = toHex(node.publicKey);
  const keys = crowdlock.cosigner_keys ?? [];
  if (!keys.includes(pub)) throw new Error("these words don't make this Crowdlock's co-signer key");
  // Only the newest key speaks for proposals (noticeIsGenuine).
  if (pub !== keys[keys.length - 1]) throw new Error("these words make an older co-signer key; a notice must be signed with the newest one");
  const net = typeof network === "string" ? NETWORKS[network].network : (network.network ?? network);
  const address = memberAddressForOwnerKey(pub, net.bech32);
  const { signature, recoveryId } = ecc.signRecoverable(messageHash(statement), node.privateKey);
  const out = new Uint8Array(65);
  out[0] = 39 + recoveryId; // a native segwit address's signature
  out.set(signature, 1);
  const sig = toBase64(out);
  if (!verifyMembership({ address, signature: sig, message: statement, hrp: net.bech32 }).valid) throw new Error("the notice did not verify — refusing");
  return { address, signature: sig };
}

/** A Bitcoin Signed Message by the co-signer key these words make, over `line`. */
function cosignerSigns(words, line) {
  const tidy = tidyWords(words);
  if (!wordsAreValid(tidy)) throw new Error("those are not valid backup words — check the spelling and the order");
  const node = BIP32.fromSeed(mnemonicToSeedSync(tidy), networks.bitcoin).derivePath(COSIGNER_PATH);
  const { signature, recoveryId } = ecc.signRecoverable(messageHash(line), node.privateKey);
  const out = new Uint8Array(65);
  out[0] = 39 + recoveryId; // a native segwit address's signature
  out.set(signature, 1);
  return { key: toHex(node.publicKey), signature: toBase64(out) };
}

/** A count of a very large Crowdlock (method/js/tally.mjs), signed by its newest co-signer key: the text to post. */
export function signCount({ words, crowdlock, count }) {
  const body = JSON.stringify(count), { key, signature } = cosignerSigns(words, countLine(crowdlock.declaration.sha256, body));
  if (key !== signerOf(crowdlock)) throw new Error("those words don't make this Crowdlock's current co-signer key");
  const content = JSON.stringify({ type: "count", body, address: memberAddressForOwnerKey(key, NETWORKS[crowdlock.network].network.bech32), signature });
  if (!readCount(content, crowdlock)) throw new Error("the count did not check — refusing");
  return content;
}

/**
 * A new destination, approved by the newest co-signer key: the entry with that
 * key's signature on it, ready to be stamped on the chain.
 */
export function approveDestination({ words, crowdlock, entry, network = crowdlock.network }) {
  const { key, signature } = cosignerSigns(words, attestationStatement(entry));
  if (key !== signerOf(crowdlock)) throw new Error("those words don't make this Crowdlock's current co-signer key");
  const net = typeof network === "string" ? NETWORKS[network].network : (network.network ?? network);
  return { ...entry, attestations: [{ address: memberAddressForOwnerKey(key, net.bech32), signature }] };
}

/**
 * The next signed revision of a Crowdlock's file (spec/signed-file.md).
 *   file          the rules to publish, without a revision
 *   previous      the signed file this phone has, or null for the first
 *   anchor        the co-signer key authority starts from (ANCHORS, or previous's signer)
 *   declarations  { sha256: text } for the declaration and every version
 *   words         the newest co-signer key's words
 *   oldWords      the words of the key it replaces, when the newest key has
 *                 changed since the last signed file (or since the anchor)
 * Returns the bundle, already checked as any reader would check it.
 */
export function signFileWith({ file, previous, anchor, declarations, words, oldWords = null }) {
  const revision = (previous?.file?.revision ?? 0) + 1;
  const next = { ...file, revision };
  const signer = signerOf(next);
  const fp = next.declaration.sha256;
  const handovers = [...(previous?.handovers ?? [])];
  const from = String(previous ? signerOf(previous.file) : anchor).toLowerCase();
  if (from !== signer) {
    if (!oldWords) throw new Error(`the co-signer key has changed since the last signed file, so the old key (${from.slice(0, 10)}…) must hand over to the new one: its words are needed too`);
    const h = cosignerSigns(oldWords, handoverLine(next.network, fp, from, signer, revision));
    if (h.key !== from) throw new Error(`those words make ${h.key.slice(0, 10)}…, not the key handing over (${from.slice(0, 10)}…)`);
    handovers.push({ from, to: signer, revision, signature: h.signature });
  }
  const { key, signature } = cosignerSigns(words, fileLine(next.network, fp, revision, fileHash(next)));
  if (key !== signer) throw new Error(`those words make ${key.slice(0, 10)}…, but the file's newest co-signer key is ${signer.slice(0, 10)}…: only that key can sign it`);
  const bundle = { file: next, signature, handovers, declarations };
  const check = checkSigned(bundle, { anchor, fingerprint: fp });
  if (!check.ok) throw new Error(`the signed file did not check — refusing: ${check.problems[0]}`);
  return bundle;
}

/** The coin a commitment spends, as "txid:vout", or null if it won't read. */
export function commitmentCoin(record) {
  try {
    const tx = Transaction.fromHex(record.tx);
    return tx.ins.length === 1 ? `${toHex(Uint8Array.from(tx.ins[0].hash).reverse())}:${tx.ins[0].index}` : null;
  } catch { return null; }
}

/**
 * Which of these commitments the co-signer keys these words make can
 * complete, and what they add up to. A Crowdlock may list more than one
 * co-signer key, and a commitment can only be completed with the key its own
 * lock names: `words` is one key's, or a list, one entry for each key.
 * Those the typed words cannot complete are left out of the sum
 * BEFORE anything is signed: counted, then skipped, they would leave honest
 * members' money paid towards a purchase that stays short.
 *
 * Returns { ok, still, total, problems }: `ok` only if `total` (what is
 * already paid plus what `still` commits) reaches the proposal's target.
 */
export async function commitmentsToComplete({ words, records, crowdlock, register = null, proposal, destinations, chain, network, alreadyPaid = 0 }) {
  const keys = [words].flat().map((w) => cosignerKeyFromWords(w).publicKey);
  // `records` come in the order they were submitted. They are taken in that
  // order until the target is met, and no further: anything past it is held
  // in reserve, and a reserve one is used only if one ahead of it no longer
  // passes its check.
  const still = [], problems = [];
  let total = alreadyPaid;
  for (const record of records) {
    if (total >= proposal.target_sats) break;
    if (!keys.includes(String(record?.lock?.cosigner_pubkey ?? "").toLowerCase())) {
      problems.push("A commitment's lock names a co-signer key these words don't make, so they can't complete it and it isn't counted.");
      continue;
    }
    // Given the register, only a commitment that may back this proposal counts.
    if (register) {
      const e = commitmentEligible(record, { crowdlock, register, proposal });
      if (!e.ok) { problems.push(`A commitment can't back this proposal: ${e.reason}`); continue; }
    }
    try {
      const v = await checkCommitment({ record, crowdlock, proposal, destinations, chain, network });
      if (v.valid) { still.push(record); total += v.committedSats; } else problems.push(`A commitment no longer passes its check: ${v.reason}`);
    } catch (e) { problems.push(String(e?.message ?? e)); }
  }
  return { ok: total >= proposal.target_sats, still, total, problems };
}

/**
 * A coin that may have been spent: { value, script }, or null if there was never
 * one there. Read from the payment that made it, whose id proves what it says.
 * Our own Bitcoin node says it outright (`coinHeld`): it checked the block the
 * coin was spent in, and may no longer hold the payment that made it.
 */
async function coinOnce(chain, txid, vout) {
  if (typeof chain.coinHeld === "function") return chain.coinHeld(txid, vout);
  const src = Transaction.fromHex(String(await chain.txHex(txid)).trim());
  return src.getId() === txid ? src.outs[vout] ?? null : null;
}

/** The output script of a lock: segwit v0, the SHA-256 of its witness script. */
function lockOutputScript(witnessScript) {
  return Uint8Array.from([0x00, 0x20, ...bcrypto.sha256(Uint8Array.from(witnessScript))]);
}

/** The id of a commitment's payment, which a completed one shares (the id leaves out the signatures). Null if it won't read. */
export function commitmentTxid(record) {
  try { return Transaction.fromHex(record.tx).getId(); } catch { return null; }
}

/**
 * Has this commitment been paid? A completed commitment has the same txid as
 * the commitment itself (the txid leaves out the signatures), so if that txid
 * is in a block, the co-signer completed it and it was sent. Returns the sats
 * it paid the destination, or 0. One the network has seen but no block holds
 * yet is not paid.
 *
 * The id says which coin was spent and where the money went, and nothing
 * about who signed. So this asks the chain what that coin was: it counts as
 * paid only if the coin was a coin of the lock the record names. Without
 * that, an ordinary payment from anybody's wallet to the seller, carrying
 * the proposal's marker, would read as a paid commitment.
 * Such a coin can only have been spent this way with the co-signer's
 * signature: the payment declares no date, so the lock's going-home exit
 * refuses it.
 */
export async function commitmentPaid({ record, chain }) {
  const p = await commitmentPayment({ record, chain });
  return p?.confirmed ? p.sats : 0;
}

/**
 * The payment a commitment became, if the co-signer completed it and it was
 * sent: { sats, confirmed }, or null. `confirmed` is false while the network
 * has it and no block holds it yet.
 *
 * A payment waiting for a block is not "paid", and must not be forgotten
 * either: read as void, the total would fall once the co-signer had sent the
 * first commitments, the reserve would seem to reach the target by itself,
 * and pressing the button again would pay the seller twice.
 */
export async function commitmentPayment({ record, chain, crowdlock = null, proposal = /** @type {any} */ (null), network = /** @type {any} */ (null) }) {
  let tx;
  try { tx = Transaction.fromHex(record.tx); } catch { return null; }
  if (tx.ins.length !== 1) return null;
  // Asked about a proposal: only a payment for it counts, read from the
  // payment itself, which nobody can change once it is in a block. It names
  // the proposal in its last output, pays the proposal's destination, and
  // spends a lock this Crowdlock co-signs. Nothing else is asked: rules that
  // came in later, or a destination revoked since, can't unmake a payment.
  if (proposal) {
    const marker = tx.outs[tx.outs.length - 1];
    if (tx.outs.length < 2 || toHex(marker.script) !== toHex(proposalMarker(proposal.hash)) || BigInt(marker.value) !== 0n) return null;
    const nets = network ? [typeof network === "string" ? NETWORKS[network].network : (network.network ?? network)] : Object.values(NETWORKS).map((n) => n.network);
    const pays = nets.some((n) => { try { return toHex(baddress.toOutputScript(canonicalAddress(proposal.destination), n)) === toHex(tx.outs[0].script); } catch { return false; } });
    if (!pays) return null;
    if (crowdlock && !isCosignerOf(crowdlock, record.lock?.cosigner_pubkey)) return null;
  }
  // A lookup that fails is not an answer: read as "never paid", a payment on
  // its way could be overlooked and a reserve completed in its place, paying
  // twice. It comes back { unknown: true }, and the co-signer's screen won't
  // go on.
  const unknown = (e) => ({ unknown: true, reason: String(e?.message ?? e) });
  let spent;
  try {
    const L = record.lock ?? {};
    const script = lockScriptOf({ ownerPubkey: L.owner_pubkey, cosignerPubkey: L.cosigner_pubkey, locktime: L.locktime });
    const from = toHex(Uint8Array.from(tx.ins[0].hash).reverse());
    try { spent = await coinOnce(chain, from, tx.ins[0].index); } catch (e) { return unknown(e); }
    if (!spent || toHex(spent.script) !== toHex(lockOutputScript(script))) return null;
  } catch { return null; }
  // A payment counts only if it kept to the fee limit its commitment had to
  // keep to while it waited: otherwise its value is not a lawful payment.
  if (crowdlock) {
    const fee = Number(spent.value) - tx.outs.reduce((a, o) => a + Number(o.value), 0);
    if (fee > Number(tx.outs[0].value) * Math.min(crowdlock.max_commitment_fee, 0.05)) return null;
  }
  let seen;
  try {
    seen = await chain.tx(tx.getId());
    // Not there. If its coin still is, it was never sent. If the coin has
    // gone, the lock's history says what took it: this payment, seen by one
    // explorer and not yet by the other, or something else.
    if (!seen && typeof chain.txs === "function") {
      const coin = commitmentCoin(record), address = record.lock.address;
      if ((await chain.utxos(address)).some((u) => `${u.txid}:${u.vout}` === coin)) return null;
      const h = await readHistory(() => chain.txs(address), (last) => chain.txsAfter(address, last));
      const took = h.txs.find((t) => (t.vin ?? []).some((v) => `${v.txid}:${v.vout}` === coin));
      if (!took) return unknown("its coin has gone, and what took it can't be seen yet");
      if (took.txid !== tx.getId()) return null;
      seen = took;
    }
  } catch (e) { return unknown(e); }
  if (!seen) return null;
  return { sats: Number(tx.outs[0].value), confirmed: !!seen.status?.confirmed };
}

/**
 * The co-signer's half, at settlement: complete a checked commitment with the
 * co-signer key these words make (m/84'/0'/0'/0/0, as everywhere). The
 * signature is the library's, over the library's sighash; the witness is laid
 * out in the commitment format's fixed shape. `words` may be a list, one entry
 * for each co-signer key: the one this lock names is used. Returns the finished
 * transaction's hex, ready to broadcast. The words are not kept.
 */
export async function completeCommitmentWith({ words, record, chain }) {
  return (await completerFor(words))({ record, chain });
}

/** The same for many commitments: the keys are made from the words once. */
export async function completerFor(words) {
  const nodes = [words].flat().map((w) => {
    const tidy = tidyWords(w);
    if (!wordsAreValid(tidy)) throw new Error("those are not valid backup words — check the spelling and the order");
    return BIP32.fromSeed(mnemonicToSeedSync(tidy), networks.bitcoin).derivePath(COSIGNER_PATH);
  });
  return ({ record, chain }) => completeWith(nodes, record, chain);
}

async function completeWith(nodes, record, chain) {
  const node = nodes.find((n) => toHex(n.publicKey) === String(record.lock.cosigner_pubkey).toLowerCase());
  if (!node) {
    throw new Error("these words don't make this lock's co-signer key");
  }
  const L = record.lock;
  const script = lockScriptOf({ ownerPubkey: L.owner_pubkey, cosignerPubkey: L.cosigner_pubkey, locktime: L.locktime });
  const tx = Transaction.fromHex(record.tx);
  if (tx.ins.length !== 1 || tx.ins[0].script.length !== 0) throw new Error("its input carries a script, which a spend of a lock never does — the network would not take it");
  const txid = toHex(Uint8Array.from(tx.ins[0].hash).reverse());
  const coin = (await chain.utxos(L.address)).find((u) => u.txid === txid && u.vout === tx.ins[0].index);
  if (!coin) throw new Error("the coin has already been spent, so this commitment is void");
  if (!coin.confirmed) throw new Error("the coin this commitment spends hasn't confirmed yet — refusing");
  const sighash = tx.hashForWitnessV0(0, script, BigInt(coin.value), Transaction.SIGHASH_ALL);
  const sig = bscript.signature.encode(node.sign(sighash), Transaction.SIGHASH_ALL);
  const w = tx.ins[0].witness;
  tx.setWitness(0, [sig, w[1], w[2], w[3]]);
  return tx.toHex();
}

/**
 * Is this completed payment really this commitment, completed: both signatures
 * on it, the owner's and the co-signer's? A payment's id doesn't cover its
 * signatures, so a copy with false ones has the same id. Uses no key.
 */
export async function completedIsSigned({ hex, record, chain }) {
  try {
    const tx = Transaction.fromHex(hex), L = record.lock;
    if (tx.getId() !== commitmentTxid(record) || tx.ins.length !== 1 || tx.ins[0].script.length !== 0) return false;
    const script = lockScriptOf({ ownerPubkey: L.owner_pubkey, cosignerPubkey: L.cosigner_pubkey, locktime: L.locktime });
    const w = tx.ins[0].witness;
    if (w.length !== 4 || w[1].length !== 0 || toHex(w[3]) !== toHex(script)) return false;
    const from = toHex(Uint8Array.from(tx.ins[0].hash).reverse());
    const src = Transaction.fromHex(String(await chain.txHex(from)).trim());
    if (src.getId() !== from) return false;
    const sighash = tx.hashForWitnessV0(0, script, BigInt(src.outs[tx.ins[0].index].value), Transaction.SIGHASH_ALL);
    return [[w[0], L.cosigner_pubkey], [w[2], L.owner_pubkey]].every(([sig, key]) => {
      const d = bscript.signature.decode(sig);
      return d.hashType === Transaction.SIGHASH_ALL && ecc.verify(sighash, fromHex(key), d.signature, true);
    });
  } catch { return false; }
}

// A large purchase is sent a batch at a time, with a short wait between, so
// it neither floods the block explorer nor fills the network's waiting list at
// once. When the explorer is busy, or doesn't answer, it is given a minute.
export const SEND_BATCH = 25;
const BETWEEN_BATCHES = 15000, WAIT_FOR_EXPLORER = 60000, MOST_WAITS = 5;
const willPass = (e) => /is busy|didn't answer|couldn't reach|answered 5\d\d/.test(String(e?.message ?? e));

/**
 * Complete these commitments and send every one of them, however many there
 * are. `records` are the ones commitmentsToComplete chose, in order.
 *
 * It stops at the first that can't be sent: a later payment must not go while
 * an earlier one hasn't, or money is paid toward a purchase that stays short.
 * Those already sent can't be recalled. Nothing is lost by stopping, or by the
 * phone going off part way: the pile counts what has been sent, so doing it
 * again goes on from there and never sends one twice (it is the same payment).
 *
 *   publish(hex)     tell the relays, so members see it. A failure is no matter:
 *                    the network has the payment.
 *   late()           has the settling time ended? Asked before every signature
 *   onProgress({ sent, of, waiting })
 *   batch, pause     how many at a time, and how long between (milliseconds)
 *
 * Returns { sent, of, stopped }: `stopped` is null, or why it stopped.
 */
export async function completeAndSend({ words, records, chain, publish = /** @type {(hex: string) => Promise<any>} */ (async () => {}), late = () => false, onProgress = /** @type {(p: { sent: number, of: number, waiting: boolean }) => void} */ (() => {}), batch = SEND_BATCH, pause = BETWEEN_BATCHES, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const of = records.length;
  let sent = 0;
  const patiently = async (job) => {
    for (let waits = 0; ; waits++) {
      try { return await job(); }
      catch (e) {
        if (!willPass(e) || waits >= MOST_WAITS || late()) throw e;
        onProgress({ sent, of, waiting: true });
        await sleep(WAIT_FOR_EXPLORER);
      }
    }
  };
  for (const record of records) {
    if (sent > 0 && sent % batch === 0) { onProgress({ sent, of, waiting: true }); await sleep(pause); }
    if (late()) return { sent, of, stopped: "its settling time ended part way" };
    onProgress({ sent, of, waiting: false });
    try {
      const hex = await patiently(() => completeCommitmentWith({ words, record, chain }));
      const id = commitmentTxid(record);
      await patiently(async () => {
        if (late()) throw new Error("its settling time ended part way");
        try { await chain.broadcast(hex); }
        catch (e) {
          // It may have gone all the same: an answer lost on the way back.
          let there = null;
          try { there = await chain.tx(id); } catch {}
          if (!there) throw e;
        }
      });
      sent++;
      try { await publish(hex); } catch {}
    } catch (e) { return { sent, of, stopped: String(e?.message ?? e) }; }
  }
  onProgress({ sent, of, waiting: false });
  return { sent, of, stopped: null };
}
