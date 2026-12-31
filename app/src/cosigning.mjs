// The co-signer's jobs, with no screen: writing a proposal, adding up what is
// committed to one, and completing it. The app's screens and the command-line
// tool (method/tool) both do them through this file, so the two can't differ.
// Keys are only ever touched by the wallet module, which this calls.

import {
  checkCommitment, commitmentPayment, signedByOwners, commitmentsToComplete, completeAndSend, commitmentCoin, commitmentTxid, completedIsSigned, xpubForKey,
} from "./wallet/core.mjs";
import { readPile, planFor } from "../../method/js/pile.mjs";
import { readHistory } from "../../method/js/release.mjs";
import { canonicalAddress, memberAddressForOwnerKey } from "../../method/js/verify.mjs";
import { currentVersion, declarationHash, canonicalise } from "../../method/js/crowdlock.mjs";
import { proposalHash, fieldsOf, destinationIsPermitted, approversOf, chainIsIntact, approvalIsValid, settleMargin, nextDestination, cancellationOf, phaseOf } from "../../method/js/proposals.mjs";
import { hrpFor } from "../../method/js/lockrecord.mjs";
import { fetchCommitments, postCommitment } from "./relays.mjs";
import { destinationsOf, rulesWithDestinations, locksOnRegister, lookInCount, registerOf, shortId } from "./crowdlocks.mjs";
import { NO_RETURNS } from "./start.mjs";

/** An amount typed in BTC, in sats, or null if it isn't one. */
export function parseBtc(text) {
  const t = String(text).trim().replace(",", ".");
  if (!/^\d*\.?\d{0,8}$/.test(t) || t === "" || t === ".") return null;
  const [w, f = ""] = t.split(".");
  return BigInt(w || "0") * 100000000n + BigInt((f + "00000000").slice(0, 8));
}

const isoOf = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

/**
 * The destinations a proposal opening now may pay: each address once, by its
 * newest entry, approved, stamped and past its waiting period.
 */
export function usableDestinations(loaded, stamps, now = Date.now()) {
  const entries = loaded.destinations?.entries ?? [];
  return entries.filter((e) => e.op === "add")
    .filter((e, i, all) => !all.slice(i + 1).some((x) => canonicalAddress(x.address) === canonicalAddress(e.address)))
    .filter((e) => destinationIsPermitted({
      address: e.address, entries, opensAt: isoOf(now), minimumAgeDays: loaded.crowdlock.destination_wait_days,
      ...approversOf(loaded.crowdlock, hrpFor(loaded.crowdlock.network)), stamps: stamps ?? {},
    }).permitted);
}

/**
 * A proposal from what somebody typed: { p }, or { problem, page } where
 * `page` is which question it is about (0 what, 1 where, 2 how much, 3 how long).
 * It opens now.
 * @returns {{ p?: any, problem?: string, page?: number }}
 */
export function draftProposal(crowdlock, { title, text, destination, target, gatherDays, settleDays }, now = Date.now()) {
  if (!title.trim()) return { problem: "Give it a title.", page: 0 };
  if (!text.trim()) return { problem: "Say what is being bought, from whom, and why.", page: 0 };
  if (!destination) return { problem: "Choose a destination.", page: 1 };
  const sats = parseBtc(target);
  if (!sats || sats <= 0n) return { problem: "Give the target in BTC, like 5 or 0.25.", page: 2 };
  const g = Number(gatherDays), st = Number(settleDays);
  if (!Number.isInteger(g) || g < 1 || g > crowdlock.gathering_window_max_days) return { problem: `Gathering is 1 to ${crowdlock.gathering_window_max_days} days.`, page: 3 };
  if (!Number.isInteger(st) || st < 0 || st > crowdlock.settlement_window_max_days) return { problem: `Settling is 0 to ${crowdlock.settlement_window_max_days} days.`, page: 3 };
  const opens = isoOf(now), closes = isoOf(Date.parse(opens) + g * 86400000), settles_by = isoOf(Date.parse(closes) + st * 86400000);
  const p = /** @type {any} */ ({ title: title.trim(), text: text.trim(), destination, target_sats: Number(sats), opens, closes, settles_by });
  // Published under the current version of the declaration; only members who
  // signed it may commit. Version 1 is left unsaid, as it always was.
  const v = currentVersion(crowdlock).version;
  if (v !== crowdlock.declaration.version) p.declaration_version = v;
  try { p.hash = proposalHash(fieldsOf(p, crowdlock.declaration.sha256)); } catch (e) { return { problem: e.message, page: 0 }; }
  return { p };
}

/**
 * What is committed to a proposal and what has been paid, read from the relays
 * and the chain. `screen`, `check` and `history` are readPile's: a computer hands in
 * its own, which ask the same functions on several cores (method/tool/big.mjs).
 */
export async function pileOf({ loaded, proposal, chain, network, ownerPubkey = /** @type {any} */ (null), fetch = fetchCommitments, screen = /** @type {any} */ (null), check = /** @type {any} */ (null), history = /** @type {any} */ (null) }) {
  if (loaded.count) throw new Error("this Crowdlock is too large to add up here"); // countedPile, or a computer
  const { crowdlock, register, destinations } = loaded;
  let found = /** @type {any} */ (null);
  const pile = await readPile({
    crowdlock, register, proposal,
    relayItems: async () => (found = await fetch(crowdlock, proposal)),
    screen: screen ?? ((records) => signedByOwners({ records, chain, network })),
    check: check ?? ((record) => checkCommitment({ record, crowdlock, proposal, destinations, chain, network })),
    payment: (record) => commitmentPayment({ record, chain, crowdlock, proposal, network }),
    history: history ?? ((a) => readHistory(() => chain.txs(a), (last) => chain.txsAfter(a, last))),
    ownerPubkey,
  });
  // A commitment from a member who is missing would be left out.
  if (loaded.incomplete) pile.unreadable ??= `the register can't be read whole: ${loaded.incomplete}`;
  // What the network takes today matters only once there is enough to send.
  const met = pile.sats + pile.paid + pile.sent >= proposal.target_sats;
  return { ...pile, found, floor: met ? await chain.feeFloor().catch(() => null) : null };
}

/**
 * A proposal's pile in a very large Crowdlock (`loaded.count`), where a phone
 * can't read a hundred thousand commitments. The figures are the co-signer's
 * signed count's. Checked here, in full: this member's own commitments, and a few
 * of the counted ones picked at random. As pileOf gives it, and also `counted`:
 *   { at, found (is this proposal in the count?), picked, held, wrong, mine }
 * `held`: how many of those picked passed. `wrong`: the list doesn't fit what was
 * signed. `mine`: how many of our own commitments the count has.
 */
export async function countedPile({ loaded, proposal, chain, network, ownerPubkey = /** @type {any} */ (null), fetch = fetchCommitments, picks = 3, random = Math.random }) {
  const { crowdlock, count } = loaded, hrp = hrpFor(crowdlock.network);
  const e = count.proposals.find((x) => x.hash === proposal.hash) ?? null;
  const member = ownerPubkey ? memberAddressForOwnerKey(ownerPubkey, hrp) : null;
  let looked = { mine: /** @type {any[]} */ ([]), picked: /** @type {any[]} */ ([]) }, wrong = false, unread = false;
  try { looked = await lookInCount(loaded, e?.root ?? null, { member, picks, random }); } catch (x) { wrong = x?.wrong === true; unread = true; }
  const who = [...new Set([...(member ? [member] : []), ...looked.picked.map((x) => x[0])])];
  const register = who.length ? await registerOf(loaded, who) : loaded.register;
  // The co-signer's own label too: that is where a failure notice is.
  const members = [...who, memberAddressForOwnerKey(crowdlock.cosigner_keys.at(-1), hrp)];
  const pile = await pileOf({ loaded: { ...loaded, register, count: null }, proposal, chain, network, ownerPubkey, fetch: (c, p) => fetch(c, p, { members }) });
  const passed = ([, id, sats]) => pile.keep.some((k) => shortId(k.id) === id && k.sats === sats);
  const ids = new Set(looked.mine.map((x) => x[1]));
  const own = pile.keep.filter((k) => ownerPubkey && k.record.lock.owner_pubkey === ownerPubkey);
  const figures = e ?? { count: 0, sats: 0, sent: 0, sentCount: 0, paid: 0, paidCount: 0 };
  return { ...pile, count: figures.count, sats: figures.sats, sent: figures.sent, sentCount: figures.sentCount, paid: figures.paid, paidCount: figures.paidCount,
    // Nothing is ever completed from this: the list isn't here.
    good: [], refused: [], uncertain: 0, floor: null, unreadable: null,
    noticeContradicted: !!pile.notice && figures.sats + figures.paid + figures.sent >= proposal.target_sats,
    counted: { at: count.at, found: !!e, picked: looked.picked.length, held: looked.picked.filter(passed).length, wrong, unread, mine: own.filter((k) => ids.has(shortId(k.id))).length } };
}

/**
 * The relay posts a purchase stands on, to be given back to any relay that has
 * dropped them: [{ key, event, mine }], this member's own first. Only what
 * passed every check: each commitment that counts or was paid, a payment
 * carrying both its signatures, and the co-signer's notice. Nothing once
 * settling has ended. The posts are the originals, so each keeps its date, and
 * with it its place in the order; a new post would lose both.
 */
export async function postsToKeep({ pile, proposal, chain, ownerPubkey = /** @type {any} */ (null), now = Date.now() }) {
  if (now < Date.parse(proposal.opens) || now >= Date.parse(proposal.settles_by)) return [];
  const mine = [], rest = [];
  for (const k of pile.keep ?? []) if (k.event) (ownerPubkey && k.record.lock.owner_pubkey === ownerPubkey ? mine : rest).push(k.event);
  if (pile.notice && pile.noticeEvent) rest.push(pile.noticeEvent);
  const paid = new Map((pile.keep ?? []).filter((k) => k.paid).map((k) => [k.id, k.record])), tries = new Map();
  for (const x of pile.found?.items ?? []) {
    if (x.type !== "completed" || !x.event) continue;
    let id = null;
    try { id = commitmentTxid({ tx: x.tx }); } catch { continue; }
    // A few tries for one payment: junk can copy its id.
    if (!paid.has(id) || (tries.get(id) ?? 0) >= 5) continue;
    tries.set(id, (tries.get(id) ?? 0) + 1);
    if (await completedIsSigned({ hex: x.tx, record: paid.get(id), chain })) { rest.push(x.event); paid.delete(id); }
  }
  // The rest in no fixed order, so phones at it together share the work.
  const mixed = rest.map((event) => ({ event, r: Math.random() })).sort((a, b) => a.r - b.r).map((x) => x.event);
  return [...mine.map((event) => ({ key: event.id, event, mine: true })), ...mixed.map((event) => ({ key: event.id, event, mine: false }))];
}

/**
 * The rules with an approved destination added to the list, every check made
 * first: the list still chains, and this Crowdlock's co-signer key approved
 * it. Throws, saying why, if not.
 */
export function rulesWithDestination(previousFile, entry) {
  const hrp = hrpFor(previousFile.network), rules = approversOf(previousFile, hrp), list = destinationsOf(previousFile);
  const next = { ...list, updated: entry.added.slice(0, 10), entries: [...(list.entries ?? []), entry] };
  const chained = chainIsIntact(next.entries, rules.instance);
  const approved = approvalIsValid(entry, rules);
  if (!chained.ok || !approved.ok) throw new Error(`That would break the destinations list: ${[chained.reason, approved.reason].filter(Boolean).join("; ")}`);
  return rulesWithDestinations(previousFile, next);
}

/**
 * Cancelling a purchase: withdrawing the address it pays (cancellationOf in
 * method/js/proposals.mjs). Only while nothing has been sent, or members who
 * had paid would be left with part of a purchase. It stops every open proposal
 * paying that address, so each is asked about.
 *   pileFor  async (proposal) => its pile, from pileOf or our own node
 * Returns { problem }, or { entry, titles, stamp }: the revocation to approve,
 * what it cancels, and whether it needs a stamp on the chain. It does if
 * anything was ever paid there: undated, the revocation would make an earlier
 * purchase read as an early release.
 */
export async function cancelPlan({ loaded, proposal, chain, pileFor, now = Date.now() }) {
  const same = (a) => canonicalAddress(a) === canonicalAddress(proposal.destination);
  const list = loaded.destinations ?? destinationsOf(loaded.crowdlock);
  if (cancellationOf(proposal, list)) return { problem: "This purchase has already been cancelled." };
  if (phaseOf(proposal, now) === "over") return { problem: "This proposal is over, so there is nothing to cancel." };
  const open = (loaded.proposals ?? []).filter((p) => same(p.destination) && phaseOf(p, now) !== "over" && !cancellationOf(p, list));
  for (const p of open) {
    if (phaseOf(p, now) === "soon") continue;
    const pile = await pileFor(p);
    if (pile.sent + pile.paid > 0) return { problem: `Payments for "${p.title}" have already been sent, so it can't be cancelled. Stopping now would leave some members paid and the purchase short.` };
    if (pile.unreadable || pile.uncertain) return { problem: `Whether anything has been sent for "${p.title}" couldn't be checked just now. Nothing was cancelled. Try again in a few minutes.` };
  }
  const { entry } = nextDestination(list, { address: proposal.destination, op: "revoke", now: new Date(now) });
  return { entry, titles: open.map((p) => p.title), stamp: (await chain.txs(entry.address)).length > 0 };
}

/** Why this can't be published as the next version of a declaration, or null. `versions`: those there are, as loadCrowdlock gives them. */
export function versionProblem(versions, text, reason) {
  const current = versions[versions.length - 1], sha = declarationHash(text);
  return !text.trim() ? "Write the new version."
    : versions.some((v) => v.sha256 === sha) ? "Change the words first: this is the same as a version already published."
    : !reason.trim() ? "Say in one line why it is changing. Every member reads this first."
    : /\n/.test(reason) || reason.trim().length > 300 ? "Keep the reason to one line, up to 300 characters."
    : current.text?.includes(NO_RETURNS) && !canonicalise(text).includes(NO_RETURNS) ? "The line saying nobody receives anything financial must stay, word for word."
    : null;
}

/**
 * The coins in a member's locks that can be committed to a proposal, largest
 * first: { coins: [{ lock, coin }], already }. A lock that opens before the
 * proposal's settling ends, or within a week after, can't back it: its owner
 * could take the money home first. A coin already committed to it can't be
 * committed to it again (`already` counts those).
 */
export async function coinsToCommit({ loaded, proposal: p, account, chain, network }) {
  const committed = new Set();
  try {
    const pile = await (loaded.count ? countedPile : pileOf)({ loaded, proposal: p, chain, network, ownerPubkey: account.publicKey, picks: 0 });
    for (const m of pile.mine) { const k = commitmentCoin(m.record); if (k) committed.add(k); }
  } catch {}
  const coins = [], now = Math.floor(Date.now() / 1000);
  let already = 0;
  for (const l of locksOnRegister(loaded.register, account.address, loaded.crowdlock)) {
    if (l.locktime <= now || l.locktime <= Date.parse(p.settles_by) / 1000 + settleMargin(loaded.crowdlock.network)) continue;
    for (const coin of (await chain.utxos(l.address)).filter((u) => u.confirmed)) {
      if (committed.has(`${coin.txid}:${coin.vout}`)) { already++; continue; }
      coins.push({ lock: { ...l, cosignerXpub: xpubForKey(loaded.crowdlock, l.cosignerPubkey) }, coin });
    }
  }
  coins.sort((a, b) => b.coin.value - a.coin.value);
  return { coins, already };
}

const btc = (sats) => `${(Number(sats) / 1e8).toFixed(8)} BTC`;

/** The most payments sent through a website's block explorer: past this it takes hours, and one refused question stops it part way. */
export const MOST_THIS_WAY = 500;
export const TOO_LARGE = "Nothing was completed. This purchase is too large to complete this way. Do it from a computer with Bitcoin Core: get the tool at crowdlock.org/get/tool, and run its \"complete\" command with --node.";

/**
 * Complete a funded proposal and send every payment, once somebody has seen the
 * plan and said yes.
 *
 * Everything is read again now, not taken from what they looked at: the
 * rules, the proposal and destinations, the pile, any failure notice and the
 * clock. If any of it changes what would be done, nothing is done.
 *
 *   load        async () => the Crowdlock, loaded afresh
 *   proposal    the proposal as it was shown
 *   take        the commitments confirmed (planFor(...).take)
 *   words       async (keys) => a list: the words of each of these co-signer
 *               keys, asked for only once everything else has checked
 *   keys        the co-signer keys there are words for, as the plan was made
 *               with (planFor), or null for all
 *
 * Returns { ok, sent, words, text }: `text` says what happened, in plain words.
 */
export async function settleProposal({ load, proposal: p, take, keys = /** @type {any} */ (null), words: askWords, chain, network, fetch = fetchCommitments, post = postCommitment, onProgress = /** @type {any} */ (undefined), options = {} }) {
  const stop = (text) => ({ ok: false, sent: 0, words: null, text });
  if (take.length > MOST_THIS_WAY) return stop(TOO_LARGE);
  let fresh, fp, pile;
  try {
    fresh = await load();
    if (!fresh.ok) return stop(`Nothing was completed: this Crowdlock couldn't be read again just now (${fresh.problems?.[0] ?? "it didn't load"}).`);
    if (fresh.count) return stop(TOO_LARGE);
    fp = (fresh.proposals ?? []).find((x) => x.hash === p.hash);
    if (!fp) return stop("Nothing was completed: this proposal is no longer published.");
    pile = await pileOf({ loaded: fresh, proposal: fp, chain, network, fetch });
  } catch (e) { return stop(`Nothing was completed: ${String(e?.message ?? e)}`); }
  const late = () => Date.now() > Date.parse(fp.settles_by);
  if (late()) return stop("Nothing was completed: its settling time has ended.");
  if (pile.cancelled) return stop("Nothing was completed: this purchase has been cancelled.");
  if (pile.notice) return stop("Nothing was completed: the co-signer's failure notice for it has been published.");
  if (pile.unreadable) return stop(`Nothing was completed: ${pile.unreadable}.`);
  if (pile.uncertain) return stop("Nothing was completed: some commitments or payments couldn't be checked just now. Check again and try once more.");
  if (pile.floor === null && pile.sats + pile.paid + pile.sent >= fp.target_sats) return stop("Nothing was completed: the lowest fee the network takes today couldn't be read. Try again in a few minutes.");
  const { settled, ready, low } = planFor(pile, fp.target_sats, { keys });
  // The words now, once, for every signature below: those of each key the
  // confirmed plan needs.
  let words;
  try { words = await askWords([...new Set(take.map((g) => String(g.record.lock.cosigner_pubkey).toLowerCase()))]); } catch (e) { return stop(String(e?.message ?? e)); }
  // Every commitment checked again, with these words, in order; the total added
  // up again. Short of the target, nothing is done.
  let again;
  try {
    again = await commitmentsToComplete({ words, records: ready.map((g) => g.record), crowdlock: fresh.crowdlock, register: fresh.register, proposal: fp, destinations: fresh.destinations, chain, network, alreadyPaid: settled });
  } catch (e) { again = { ok: false, still: [], total: settled, problems: [String(e?.message ?? e)] }; }
  if (!again.ok) return stop(`Nothing was completed. Checked again just now, the commitments add up to ${btc(again.total)}, short of the ${btc(fp.target_sats)} target.${low ? ` ${low} more pay${low === 1 ? "s" : ""} a lower fee than the network takes today, so nothing was sent; fees may fall before settling ends.` : ""}${again.problems[0] ? ` ${again.problems[0]}` : ""}`);
  // The plan must be the one confirmed: the same commitments, nothing swapped in.
  const confirmed = new Set(take.map((g) => g.record.tx));
  if (again.still.length !== take.length || again.still.some((r) => !confirmed.has(r.tx))) {
    return stop(`Nothing was completed: what would be completed has changed since you confirmed (now ${again.still.length} commitment${again.still.length === 1 ? "" : "s"}). Look at the new plan and confirm again.`);
  }
  // Every one is completed and sent from here, a batch at a time, stopping at
  // the first that can't be sent. Members' phones are told of each, and see
  // it on the chain whether told or not.
  const r = await completeAndSend({
    words, records: again.still, chain, late, onProgress, ...options,
    publish: (hex) => post(fresh.crowdlock, { type: "completed", proposal: fp.hash, tx: hex }),
  });
  return r.stopped === null
    ? { ok: true, sent: r.sent, words, text: `Completed and sent all ${r.sent}. They'll confirm over the next blocks.` }
    : { ok: false, sent: r.sent, words, text: `Sent ${r.sent} of ${r.of}, then stopped: ${r.stopped}. ${late() ? "The rest can't be completed now." : "The rest are still waiting. Check again, then complete again: it goes on from here, and nothing is sent twice."}` };
}
