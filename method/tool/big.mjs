// Completing a purchase of any size, from a computer with its own Bitcoin node
// (node.mjs) and every core it has (cores.mjs). What counts, and in what order,
// is decided by the same code as on a phone (readPile, planFor). What differs is
// where the answers come from, and how the payments are sent: signed all at once,
// kept on this computer, then handed to the node at a steady pace over days.
//
// Kept beside the tool's own file, none of it secret: a copy of every commitment
// that passed (relays drop posts), what was found in each block, and payments
// signed and not yet sent. A signed payment can only ever pay the seller.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, createReadStream, openSync, writeSync, closeSync, fsyncSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { pileOf } from "../../app/src/cosigning.mjs";
import { completerFor, commitmentTxid, signCount } from "../../app/src/wallet/core.mjs";
import { fetchCommitments, fetchCounts, fetchRecords, connectOwnPosts, postCount } from "../../app/src/relays.mjs";
import { membershipStatement, versionsOf } from "../js/crowdlock.mjs";
import { keepVerified, isVerified, canonicalAddress, memberAddressForOwnerKey, verifyMembership } from "../js/verify.mjs";
import { hrpFor, lockLine } from "../js/lockrecord.mjs";
import { retiredAt } from "../js/counted.mjs";
import { signerOf } from "../js/rulebook.mjs";
import { readHistory } from "../js/release.mjs";
import { plausibleCommitments, stampsFor, phaseOf, noticeIsGenuine } from "../js/proposals.mjs";
import { newestRevision, committedTotal, shortId } from "../../app/src/crowdlocks.mjs";
import { pagesOf, newestCount, isLarge, LARGE } from "../js/tally.mjs";
import { findNode, nodeClient, checkNode, gather, chainFrom, readRecord, stampFrom, sendAll, feeFloor, coinsAt } from "./node.mjs";
import { startCores, verifyAll, checksOnCores } from "./cores.mjs";

const LEAST_AN_HOUR = 1500;   // payments, when nobody says otherwise
const MINUTE = 60000;
const PAUSED = "Network fees have risen above what some of these pay, so all of them are waiting for fees to fall. It looks again every minute, and carries on by itself.";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lower = (x) => String(x ?? "").trim().toLowerCase();
const n = (x) => x.toLocaleString("en-GB");

/** Write a file whole or not at all, and have it on the disk before going on. */
function writeWhole(path, pieces) {
  const f = openSync(`${path}.new`, "w");
  try { for (const x of pieces) writeSync(f, x); fsyncSync(f); } finally { closeSync(f); }
  renameSync(`${path}.new`, path);
}
async function readLines(path) {
  const out = [];
  if (!existsSync(path)) return out;
  for await (const l of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) if (l) { try { out.push(JSON.parse(l)); } catch {} }
  return out;
}

/** Signed files' `records`, `loadRegister` and the rest, for a Crowdlock of any size. `file(fp)`: its newest rules. */
export function bigRecords(t, cores, file) {
  keepVerified(5000000);
  const at = (fp) => join(t.folder(), `register-${fp.slice(0, 16)}.json`);
  return {
    mostRecords: Infinity,
    loadRegister: async (fp) => (existsSync(at(fp)) ? JSON.parse(readFileSync(at(fp), "utf8")) : null),
    saveRegister: async (fp, r) => writeWhole(at(fp), [JSON.stringify(r)]),
    records: async (fp, relays) => {
      const got = await fetchRecords(fp, relays, 12000, { deep: true });
      if (got.length > 1000) t.say(`Read ${n(got.length)} records of members and locks. Checking their signatures…`);
      const c = file(fp);
      if (!c) return got;
      // The very questions the register will ask (rebuild.mjs), asked first on every core.
      const hrp = hrpFor(c.network), joins = got.filter((x) => x.record.type === "join").map(({ record: r }) => ({ address: lower(r.address), signature: r.signature.trim(), hrp }));
      const locks = got.filter((x) => x.record.type === "lock" && x.record.owner_signature).flatMap(({ record: r }) => {
        try {
          const lock = { address: lower(r.address), owner_pubkey: lower(r.owner_pubkey), cosigner_pubkey: lower(r.cosigner_pubkey), locktime: r.locktime };
          return [{ address: memberAddressForOwnerKey(lock.owner_pubkey, hrp), signature: r.owner_signature, message: lockLine(c.declaration.sha256, lock), hrp }];
        } catch { return []; }
      });
      await verifyAll(cores, locks);
      let left = joins;
      for (const v of versionsOf(c)) {
        const message = membershipStatement(c, v.version);
        const asked = left.map((q) => ({ address: q.address, signature: q.signature, message, hrp }));
        await verifyAll(cores, asked);
        left = left.filter((_, i) => isVerified(asked[i]) && !verifyMembership(asked[i]).valid);
      }
      return got;
    },
  };
}

/**
 * What `complete` works with when it is given a node.
 *   t        the tool's kit (say, yes, Stop, wordsFor, folder…)
 *   options  { node, explorer, perHour }
 */
export async function bigPurchases(t, { crowdlock, options, cores, explorerChain, explorer }) {
  const network = crowdlock.network;
  const node = nodeClient(findNode(options.node, network));
  const paths = (p) => Object.fromEntries(["posts", "blocks", "payments"].map((k) => [k, join(t.folder(), `${k}-${p.hash.slice(0, 16)}.json`)]));
  const data = new Map(); // proposal hash -> what the node last said

  const look = async (c, p, records) => {
    const from = await checkNode(node, { network, opens: p.opens });
    const at = paths(p).blocks;
    let seen = {};
    try { seen = JSON.parse(readFileSync(at, "utf8")); } catch {}
    const got = await gather(node, { records, destination: canonicalAddress(p.destination), from, seen, times: Object.keys(c.crowdlock.cosigner_retired ?? {}).length > 0,
      onProgress: (i, of) => { if (i === 1 || i % 50 === 0) t.say(`  Looking for payments already made: block ${i} of ${of}`); } });
    writeWhole(at, [JSON.stringify(got.blocks)]);
    const entries = c.destinations?.entries ?? [];
    let trouble = null;
    got.stamps = await stampsFor(entries, [p.destination], async (id) => { try { return await stampFrom(node, id, network, explorer); } catch (e) { trouble = e; throw e; } });
    if (trouble) throw new t.Stop(`The destination's stamp couldn't be checked just now (${trouble.message}). Nothing was done. Try again in a few minutes.`);
    return got;
  };

  /** What is committed to a proposal, as pileOf gives it. */
  const pile = async (c, p) => {
    const kept = await readLines(paths(p).posts);
    connectOwnPosts(async () => kept);
    t.say(`  ${p.title}: reading every commitment from the relays…`);
    const found = await fetchCommitments(c.crowdlock, p, { deep: true });
    const records = plausibleCommitments(found.items, { crowdlock: c.crowdlock, register: c.register, proposal: p }).map((x) => x.record);
    t.say(`  ${n(found.items.length)} posts, ${n(records.length)} naming a member's lock. Asking Bitcoin Core about each coin…`);
    const got = await look(c, p, records);
    data.set(p.hash, got);
    const chain = { ...chainFrom(got), feeFloor: () => feeFloor(node) };
    let told = 0;
    const checks = checksOnCores(cores, { data: got, network, crowdlock: c.crowdlock, proposal: p, destinations: c.destinations,
      onProgress: (what, i, of) => { if (of > 2000 && (i === of || Date.now() - told > 30000)) { told = Date.now(); t.say(`  Checked ${n(i)} of ${n(of)} ${what}`); } } });
    const keyOf = new Map(records.map((r) => [r.lock.address, r.lock.cosigner_pubkey]));
    const r = await pileOf({ loaded: c, proposal: p, chain, network, fetch: async () => found, ...checks,
      history: async (address) => {
        // Asked only for a lock under a retired key. If a coin it holds today came
        // in time, that settles it. If not, an earlier one may have: the node can't
        // say, so the explorer is asked for the lock's whole history.
        const own = await chain.txs(address), by = retiredAt(c.crowdlock, keyOf.get(address));
        if (own.some((x) => x.status.confirmed && Number.isFinite(x.status.block_time) && x.status.block_time <= by)) return { txs: own, complete: false };
        return readHistory(() => explorerChain.txs(address), (last) => explorerChain.txsAfter(address, last));
      } });
    // Relays drop posts, and some would drop these before settling ends.
    const posts = new Map(kept.map((e) => [e.id, e]));
    for (const k of r.keep) if (k.event && !posts.has(k.event.id)) posts.set(k.event.id, k.event);
    if (posts.size > kept.length) writeWhole(paths(p).posts, lines(posts.values()));
    return r;
  };
  function* lines(list) { for (const x of list) yield `${JSON.stringify(x)}\n`; }

  /** Payments signed earlier for this proposal, and those the network hasn't got: { all, left }, or null. */
  const waiting = async (p) => {
    const all = await readLines(paths(p).payments);
    if (!all.length) return null;
    const coins = await node.many("gettxout", all.map((x) => [x.txid, x.vout, true]));
    if (coins.some((x) => x.error)) throw new t.Stop("Bitcoin Core couldn't say which payments have been sent. Try again.");
    return { all, left: all.filter((_, i) => coins[i].result !== null) };
  };

  /** Payments signed for a purchase that is over or cancelled are of no more use. */
  const forget = (p) => rmSync(paths(p).payments, { force: true });

  /** Has the co-signer published a failure notice for it, since it closed? */
  const declaredDead = async (c, p) => {
    if (phaseOf(p) !== "settling") return false;
    const hrp = hrpFor(network), { items } = await fetchCommitments(c.crowdlock, p, { members: [memberAddressForOwnerKey(c.crowdlock.cosigner_keys.at(-1), hrp)] });
    return items.some((x) => x.type === "notice" && noticeIsGenuine(x.notice, { crowdlock: c.crowdlock, hash: p.hash, hrp, addressOf: memberAddressForOwnerKey }).ok);
  };

  /**
   * Hand signed payments to the node, a minute's worth at a time. If fees rise
   * above what any of those left pays, all of it waits: sending only those that
   * pay enough could leave the purchase part paid.
   */
  const send = async (c, p, all, left) => {
    const ends = Date.parse(p.settles_by), late = () => Date.now() > ends;
    const hours = (ends - Date.now()) / 3600000;
    const perHour = options.perHour ?? Math.max(LEAST_AN_HOUR, Math.ceil(left.length / Math.max(hours / 2, 0.1)));
    const batch = Math.max(1, Math.ceil(perHour / 60));
    t.say(`\nSending ${n(left.length)} payment${left.length === 1 ? "" : "s"}, about ${n(batch * 60)} an hour${left.length > batch ? `: about ${howLong(left.length / (batch * 60))}` : ""}. Leave this window and Bitcoin Core open, and stop the computer going to sleep. If it stops part way, run the same command again: it carries on without the co-signer's words, and nothing is paid twice.`);
    const queue = [...left], rates = left.map((x) => x.rate).filter(Number.isFinite), lowest = rates.length ? Math.min(...rates) : 0;
    let told = 0, complained = null, paused = false;
    const tell = (text) => { if (complained !== text) { complained = text; t.say(text); } };
    while (queue.length) {
      if (late()) throw new t.Stop(`Its settling time has ended, so nothing more was sent. ${n(all.length - queue.length)} of ${n(all.length)} payments had gone.`);
      // Paused, only one is tried until it goes.
      const now = queue.slice(0, paused ? 1 : batch);
      let answers;
      try {
        if (await feeFloor(node) > lowest && lowest) { paused = true; tell(PAUSED); await wait(MINUTE); continue; }
        // After a pause its rules may have changed: it could have been cancelled if nothing had gone.
        if (paused && queue.length === all.length) {
          const revision = await newestRevision(c.crowdlock.declaration.sha256);
          if (revision !== null && revision !== c.signed.revision) throw new t.Stop("Stopped: its rules have changed since these were signed. Nothing was sent. Run this again.");
        }
        answers = await sendAll(node, now.map((x) => x.hex));
      }
      catch (e) {
        if (!e.lost) throw e;
        tell("Bitcoin Core isn't answering. Trying again every minute.");
        await wait(MINUTE); continue;
      }
      // All of these were offered. Those taken are done. Any paying too little for
      // now stay at the front, and everything waits for them.
      const refused = answers.findIndex((a) => a.refused);
      const again = now.filter((_, i) => answers[i] !== "sent");
      queue.splice(0, now.length, ...again);
      if (refused >= 0) {
        renameSync(paths(p).payments, `${paths(p).payments}.stopped-${Date.now()}`);
        throw new t.Stop(`Stopped: the network refused a payment (${answers[refused].refused}). ${n(all.length - queue.length)} of ${n(all.length)} have been sent. Run this again: it checks everything afresh and uses the reserve in place of any that can't be paid.`);
      }
      paused = again.length > 0;
      if (paused) tell(PAUSED);
      else { complained = null; if (!queue.length || Date.now() - told > 10 * MINUTE) { told = Date.now(); t.say(`  Sent ${n(all.length - queue.length)} of ${n(all.length)}`); } }
      if (queue.length) await wait(MINUTE);
    }
    t.say(`\nAll ${n(all.length)} payments have been sent. Keep Bitcoin Core running until they are in blocks. Run this again to see how many are.`);
  };

  /** Sign the plan somebody has just said yes to, and send it. */
  const finish = async (c, p, take) => {
    const needed = [...new Set(take.map((g) => lower(g.record.lock.cosigner_pubkey)))], words = [];
    for (const k of needed) words.push(await t.wordsFor([k], needed.length > 1 ? `The words of co-signer key ${k}` : undefined));
    t.say("Checking once more that nothing has changed…");
    const revision = await newestRevision(c.crowdlock.declaration.sha256);
    if (revision !== c.signed.revision) throw new t.Stop(revision === null ? "Nothing was completed: its rules couldn't be read again just now." : "Nothing was completed: its rules have changed since they were read. Run this again.");
    if (Date.now() > Date.parse(p.settles_by)) throw new t.Stop("Nothing was completed: its settling time has ended.");
    const records = take.map((g) => g.record), got = await look(c, p, records);
    const coins = records.map((r) => { const x = readRecord(r); return { ...x, key: `${x.txid}:${x.vout}` }; });
    if (coins.some((x) => !got.coins[x.key] || got.leaving[x.key])) throw new t.Stop("Nothing was completed: some of these coins have moved since you looked. Run this again.");
    const chain = chainFrom(got), complete = await completerFor(words);
    const payments = [];
    for (const [i, record] of records.entries()) {
      payments.push({ id: commitmentTxid(record), txid: coins[i].txid, vout: coins[i].vout, rate: take[i].rate, hex: await complete({ record, chain }) });
      if (records.length > 2000 && (i + 1) % 20000 === 0) t.say(`  Signed ${n(i + 1)} of ${n(records.length)}`);
    }
    // Would the network take each one? Asked of all of them before any is sent.
    const tried = await node.many("testmempoolaccept", payments.map((x) => [[x.hex], 0]), 50);
    const bad = tried.filter((x) => x.error || !x.result?.[0]?.allowed);
    if (bad.length) throw new t.Stop(`Nothing was sent: the network would refuse ${n(bad.length)} of these payments today (${String(bad[0].error?.message ?? bad[0].result?.[0]?.["reject-reason"])}).`);
    writeWhole(paths(p).payments, lines(payments));
    await send(c, p, payments, payments);
  };

  /**
   * Count the whole Crowdlock, sign what was found and post it, for members'
   * phones to go by (method/js/tally.mjs). A phone checks its own entries in it and
   * picks others at random, so it can't quietly be wrong.
   */
  const count = async (c) => {
    if (c.incomplete) throw new t.Stop(`It can't be counted: ${c.incomplete}.`);
    const relays = [...new Set([...(c.crowdlock.relays ?? []), ...(c.crowdlock.spare_relays ?? [])])], hrp = hrpFor(network);
    const before = newestCount(await fetchCounts(c.crowdlock.declaration.sha256, relays), c.crowdlock)?.count ?? null;
    const pages = new Map(), add = (entries) => { const r = pagesOf(entries); for (const [k, v] of r.pages) pages.set(k, v); return r.root; };
    t.say(`Adding up ${n(c.register.locks.length)} locks. Bitcoin Core looks through every coin there is, which can take some minutes…`);
    await checkNode(node, { network, opens: new Date().toISOString() });
    const held = await coinsAt(node, [...new Set(c.register.locks.map((l) => lower(l.address)))]), locked = [];
    const chain = { ...explorerChain, utxos: async (a) => held.get(lower(a)) ?? [] };
    const total = await committedTotal(c, undefined, undefined, { chain, onLock: (l, sats) => locked.push([memberAddressForOwnerKey(l.owner_pubkey, hrp), shortId(l.address), Number(sats)]) });
    const result = { at: Math.floor(Date.now() / 1000), members: c.register.members.length, locks: total.locks, lockers: total.members, sats: Number(total.sats), root: add(locked), proposals: /** @type {any[]} */ ([]) };
    for (const p of c.proposals) {
      if (phaseOf(p) === "soon") continue;
      const old = before?.proposals.find((x) => x.hash === p.hash);
      // One long over is as it was last counted: the node has thrown its blocks away.
      if (phaseOf(p) === "over" && Date.now() > Date.parse(p.settles_by) + 7 * 86400000) { if (old) result.proposals.push(old); continue; }
      const x = await pile(c, p);
      if (x.unreadable || x.uncertain) throw new t.Stop(`${p.title} can't be counted just now: ${x.unreadable ?? "some commitments couldn't be checked"}. Nothing was posted. Try again in a few minutes.`);
      const root = add(x.keep.map((k) => [memberAddressForOwnerKey(k.record.lock.owner_pubkey, hrp), shortId(k.id), k.sats]));
      result.proposals.push({ hash: p.hash, count: x.count, sats: x.sats, sent: x.sent, sentCount: x.sentCount, paid: x.paid, paidCount: x.paidCount, root });
    }
    t.say(`\n${c.crowdlock.name}\n  Members: ${n(result.members)}\n  Locked and counted: ${t.btc(result.sats)} in ${n(result.locks)} locks, by ${n(result.lockers)} members${result.proposals.map((r) => { const p = c.proposals.find((x) => x.hash === r.hash); return `\n  ${p.title}: ${t.btc(r.sats + r.sent + r.paid)} of ${t.btc(p.target_sats)}, ${n(r.count + r.sentCount + r.paidCount)} commitments`; }).join("")}`);
    if (!isLarge(result)) throw new t.Stop(`Phones add this up for themselves, so it needs no count until it has ${n(LARGE)} members or locks. Nothing was posted.`);
    // Pages posted lately are still up, and are the same until what they say changes.
    const file = join(t.folder(), "pages-posted.json"), now = Date.now() / 1000;
    let up = {};
    try { up = JSON.parse(readFileSync(file, "utf8")); } catch {}
    const left = [...pages].filter(([k]) => !(up[k] > now - 14 * 86400));
    await t.yes(`\nSign this and post it to its relays, for members' phones to show? It goes in ${n(left.length + 1)} posts, about ${howLong(left.length / 3600)}.`);
    const content = signCount({ words: await t.wordsFor([signerOf(c.crowdlock)]), crowdlock: c.crowdlock, count: result });
    let told = Date.now();
    const r = await postCount(c.crowdlock.declaration.sha256, relays, left, content, { onProgress: (i, of) => { if (Date.now() - told > MINUTE) { told = Date.now(); t.say(`  Posted ${n(i)} of ${n(of)}`); } } });
    writeWhole(file, [JSON.stringify({ ...Object.fromEntries(Object.entries(up).filter(([k, at]) => pages.has(k) && at > now - 14 * 86400)), ...Object.fromEntries([...r.held].map((k) => [k, Math.floor(now)])) })]);
    if (!r.ok) throw new t.Stop(r.missing ? `No relay took ${n(r.missing)} of the posts, so the count wasn't published. Run this again: it posts only what is missing.` : "No relay took the count itself. Run this again.");
    t.say(`\nPosted. ${r.took} of ${relays.length} relays have it. Run this again whenever the figures should be brought up to date: once a day is plenty.`);
  };

  return { pile, waiting, forget, declaredDead, send, finish, count };
}

function howLong(hours) {
  return hours < 1.5 ? `${Math.max(1, Math.round(hours * 60))} minutes` : hours < 36 ? `${Math.round(hours)} hours` : `${(hours / 24).toFixed(1)} days`;
}

/** The folder these files live in. */
export function bigFolder(store) {
  const at = `${store.replace(/\.json$/, "")}-large`;
  mkdirSync(at, { recursive: true });
  return at;
}
export { startCores };
