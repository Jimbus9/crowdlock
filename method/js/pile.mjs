// Adding up a proposal's pile: every commitment found for it, each checked, and
// what has been paid. The app and a website both read it through this, so they
// always agree. Every network question is handed in, so this file asks nothing
// itself and a test can stand in for all of it.
//
// A pile lives on the relays and nowhere else: what was posted while the
// proposal was gathering (spec/proposal-and-settlement.md, "Where the pile
// lives"). Anybody can post there, so the order of the questions matters:
//
//   1. what costs nothing: a real lock on the register, a member who may back
//      the proposal, posted in time (plausibleCommitments);
//   2. `screen`: did the lock's owner sign it? One question to the chain a
//      lock, however many records name it;
//   3. only then a limit on how many are looked at for one lock (PER_LOCK),
//      and `check`, the full check, for each.
//
// Until 21 December 2026 the limit came before the signature. Twenty junk
// records naming a member's lock then used up its places, and the member's own
// commitment was never looked at on any phone, the co-signer's included.

import { noticeIsGenuine, plausibleCommitments, phaseOf, cancellationOf } from "./proposals.mjs";
import { memberAddressForOwnerKey } from "./verify.mjs";
import { hrpFor, listedAt } from "./lockrecord.mjs";
import { keyWasInUse } from "./counted.mjs";

/** How many commitments signed by its owner are looked at for one lock. */
export const PER_LOCK = 100;
/** How many junk notices are checked before the rest are left. */
const MOST_NOTICES = 200;

/**
 *   relayItems   async () => { items, complete }: everything posted for the
 *                proposal (commitmentFromEvent's results). `complete` false:
 *                more was posted than could be read
 *   screen       async (records) => one answer each, in order:
 *                { ok: true, id, record } signed by the lock's owner: the
 *                payment's id, and the record in its one standard form;
 *                { ok: false }; or { unknown: true } if it couldn't be asked
 *   check        async (record) => the full check's verdict
 *   payment      async (record) => what it became, if it was paid
 *   history      async (address) => { txs, complete }: asked only for a lock
 *                naming a retired co-signer key (counted.mjs)
 *
 * An item may carry `event`, the relay post it came in. The pile's `keep` then
 * lists the post each commitment that counts, or was paid, stands on (and
 * `noticeEvent` the notice's), for a reader that gives relays back what they
 * have dropped.
 */
export async function readPile({ crowdlock, register, proposal: p, relayItems, screen, check, payment, history, ownerPubkey = /** @type {any} */ (null), now = Date.now() }) {
  const hrp = hrpFor(crowdlock?.network);
  const genuine = (n) => { try { return noticeIsGenuine(n, { crowdlock, hash: p.hash, hrp, addressOf: memberAddressForOwnerKey }).ok === true; } catch { return false; } };
  const { items: found, complete } = await relayItems();
  const pile = { sent: 0, sentCount: 0, count: 0, sats: 0, mine: [], good: [], completed: 0, refused: [], paid: 0, paidCount: 0, notice: null, cancelled: cancellationOf(p, crowdlock?.destinations), uncertain: 0, keep: [], noticeEvent: null,
    unreadable: complete ? null : "more has been posted for this proposal than could be read just now" };

  const notices = found.filter((x) => x.type === "notice");
  // More than anybody could mean to post: a few of them at random, so junk
  // dated early can't always be looked at first.
  if (notices.length > MOST_NOTICES) notices.sort(() => Math.random() - 0.5);
  const notice = notices.slice(0, MOST_NOTICES).find((x) => genuine(x.notice));
  if (notice) pile.noticeEvent = notice.event ?? null;
  if (notice) pile.notice = { ...notice.notice, published: new Date(notice.at * 1000).toISOString() };
  pile.completed = found.filter((x) => x.type === "completed").length;

  const plausible = plausibleCommitments(found, { crowdlock, register, proposal: p, hrp });
  const answers = plausible.length ? await screen(plausible.map((x) => x.record)) : [];
  // One payment is one commitment, however many times and ways it was posted.
  const byId = new Map(), unasked = new Set();
  plausible.forEach((it, i) => {
    const a = answers[i];
    if (a?.unknown) { unasked.add(it.record.lock.address); return; }
    if (!a?.ok) return;
    const had = byId.get(a.id);
    if (!had || had.at > it.at) byId.set(a.id, { id: a.id, at: it.at, record: a.record, event: it.event });
  });
  // One that couldn't be asked about may be a payment already on its way, so
  // nothing is completed while that isn't known.
  for (const address of unasked) { pile.uncertain++; pile.refused.push(`some commitments naming the lock ${address.slice(0, 12)}… couldn't be checked just now`); }

  // Earliest first, by the time each carries, ties by payment id: the same
  // order on every phone, whatever order the relays answered in.
  const items = [...byId.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const perLock = new Map();
  // One coin, one commitment: of two commitments spending the same coin only
  // one could ever be paid, so the earlier stands (spec/commitment-format.md,
  // "Counting the pile").
  const counted = new Set();
  for (const it of items) {
    const n = perLock.get(it.record.lock.address) ?? 0;
    if (n >= PER_LOCK) continue;
    perLock.set(it.record.lock.address, n + 1);
    let v;
    try {
      v = await check(it.record);
      if (v.valid) {
        const on = listedAt(register?.locks, it.record.lock.address);
        if (!(await keyWasInUse(on, { crowdlock, register, hrp, now: Math.floor(now / 1000), history }))) v = { valid: false, reason: "its lock was made with a co-signer key that had already been retired" };
      }
    }
    catch (e) { pile.uncertain++; pile.refused.push(`a commitment couldn't be checked just now (${String(e?.message ?? e)})`); continue; }
    if (!v.valid) {
      // One that doesn't count now may still be one the co-signer completed
      // and sent: then it was paid, not refused, whatever is refused it now.
      // A destination revoked since, or a rule brought in since, can't unmake
      // a payment already made. `payment` reads it from the payment itself:
      // it must name this proposal and pay its destination.
      const pay = await payment(it.record);
      // A lookup that failed is not "unpaid": it stops the co-signer.
      if (pay?.unknown) { pile.uncertain++; pile.refused.push(`whether a commitment was paid couldn't be checked just now (${pay.reason})`); continue; }
      if (pay && pay.sats > 0) {
        pile.keep.push({ id: it.id, record: it.record, event: it.event, paid: true, sats: pay.sats });
        if (pay.confirmed) { pile.paid += pay.sats; pile.paidCount++; } else { pile.sent += pay.sats; pile.sentCount++; }
        if (ownerPubkey && it.record.lock?.owner_pubkey === ownerPubkey) pile.mine.push({ sats: pay.sats, record: it.record, paid: pay.confirmed, sent: !pay.confirmed });
        continue;
      }
      pile.refused.push(v.reason); continue;
    }
    if (v.coin && counted.has(v.coin)) { pile.refused.push("an earlier commitment already spends the same coin, and only one can be paid"); continue; }
    if (v.coin) counted.add(v.coin);
    pile.count++; pile.sats += v.committedSats;
    pile.keep.push({ id: it.id, record: it.record, event: it.event, paid: false, sats: v.committedSats });
    pile.good.push({ record: it.record, at: it.at, sats: v.committedSats, rate: v.rate });
    if (ownerPubkey && v.ownerPubkey === ownerPubkey) pile.mine.push({ sats: v.committedSats, record: it.record });
  }
  // A notice says the proposal failed. While it is still gathering it can't
  // have, so a notice then is ignored. One against a pile that reaches its
  // target is shown for what it is: contradicted.
  const phase = phaseOf(p, now);
  if (pile.notice && (phase === "soon" || phase === "gathering")) pile.notice = null;
  if (pile.notice && pile.sats + pile.paid + pile.sent >= p.target_sats) pile.noticeContradicted = true;
  return pile;
}

/**
 * Which commitments, in order, take a pile to its target, counting what is
 * already paid or sent. The rest are the reserve.
 *
 * `floor`: the lowest fee rate the network takes today, once it matters (the
 * pile's own, set once there is enough to send). A commitment's fee is fixed when its
 * owner signs it. One paying less than the floor would be turned away, and the
 * payments already sent would then have paid part of a purchase that can't
 * happen. So those are left out of the plan before anything is sent (`low`), and
 * the reserve is used instead. It can't help if fees rise after sending starts.
 *
 * `keys`: the co-signer keys there are words for, or null for all. A lock can
 * only be completed with the key it names, and a Crowdlock whose key has been
 * changed has locks naming each. Those naming one there are no words for are
 * left out of the plan too (`without`), before anything is sent.
 *
 * Returns { settled, take, sum, ready, low, without, needs }: `ready` every one
 * that could be sent today, in order; `needs` the co-signer keys `take` names.
 */
export function planFor(pile, target, { floor = pile.floor ?? null, keys = /** @type {any} */ (null) } = {}) {
  const settled = pile.paid + pile.sent;
  const keyOf = (g) => String(g.record?.lock?.cosigner_pubkey ?? "").toLowerCase();
  const able = keys === null ? pile.good : pile.good.filter((g) => keys.includes(keyOf(g)));
  const ready = floor === null ? able : able.filter((g) => g.rate >= floor);
  const take = [];
  let sum = settled;
  for (const g of ready) { if (sum >= target) break; take.push(g); sum += g.sats; }
  return { settled, take, sum, ready, low: able.length - ready.length, without: pile.good.length - able.length, needs: [...new Set(take.map(keyOf))] };
}
