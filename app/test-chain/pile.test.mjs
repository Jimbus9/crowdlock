// A proposal's pile, with real keys, real signatures and real payments, on a
// chain and relays that exist only in this file: that junk posted by strangers
// can't hide a member's commitment, and that a purchase of any size is sent.
//
// Run: node pile.test.mjs   (needs no chain, no network)

import { readFileSync } from "node:fs";
import { Transaction, address as baddress } from "bitcoinjs-lib";
import { newWords, accountFromWords, approveDestination, newCosignerWords, cosignerKeyFromWords, signStatement, lockFor, buildCommitment, commitmentCost, checkCommitment, commitmentPayment, commitmentTxid,
  commitmentsToComplete, signedByOwners, completeAndSend, NETWORKS } from "../src/wallet/core.mjs";
import { readPile, planFor } from "../../method/js/pile.mjs";
import { pileOf, postsToKeep, cancelPlan, rulesWithDestination, settleProposal } from "../src/cosigning.mjs";
import { connectSignedFiles, keepPileAlive } from "../src/crowdlocks.mjs";
import { membershipStatement } from "../../method/js/crowdlock.mjs";
import { nextDestination, stampScript } from "../../method/js/proposals.mjs";
import { readBack } from "../../method/js/readback.mjs";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(76)} ${detail}`); };

const NET = "testnet4", net = NETWORKS[NET].network;
const coWords = newCosignerWords(), coKey = cosignerKeyFromWords(coWords).publicKey;
const owner = accountFromWords(newWords(), NET), stranger = accountFromWords(newWords(), NET), seller = accountFromWords(newWords(), NET);
const base = JSON.parse(readFileSync(new URL("../../crowdlocks/kop-fund-testnet4.json", import.meta.url)));
const crowdlock = { ...base, cosigner_keys: [coKey], destination_wait_days: 0, max_commitment_fee: 0.02 };
const day = 86400, now = Math.floor(Date.now() / 1000), iso = (t) => new Date(t * 1000).toISOString().replace(".000Z", "Z");

// The chain.
const txs = new Map(), spent = new Set();
let asked = [];
const addressOf = (script) => { try { return baddress.fromOutputScript(script, net); } catch { return null; } };
const put = (tx, confirmed = true) => { for (const i of tx.ins) spent.add(`${Buffer.from(i.hash).reverse().toString("hex")}:${i.index}`); txs.set(tx.getId(), { tx, confirmed }); return tx.getId(); };
const shape = ({ tx, confirmed }) => ({ txid: tx.getId(), status: { confirmed, block_time: now - 5 * day, block_height: 100 }, vin: tx.ins.map((i) => ({ txid: Buffer.from(i.hash).reverse().toString("hex"), vout: i.index, prevout: null })), vout: tx.outs.map((o) => ({ value: Number(o.value), scriptpubkey: Buffer.from(o.script).toString("hex"), scriptpubkey_address: addressOf(o.script) })) });
const held = (address) => [...txs.values()].flatMap((t) => t.tx.outs.map((o, vout) => ({ o, vout, t }))).filter(({ o }) => addressOf(o.script) === address);
const chain = {
  utxos: async (a) => { asked.push(`utxos ${a}`); return held(a).filter(({ t, vout }) => !spent.has(`${t.tx.getId()}:${vout}`)).map(({ o, vout, t }) => ({ txid: t.tx.getId(), vout, value: Number(o.value), confirmed: t.confirmed })); },
  txs: async (a) => {
    asked.push(`txs ${a}`);
    const into = new Set(held(a).map(({ t }) => t)), coins = new Set(held(a).map(({ t, vout }) => `${t.tx.getId()}:${vout}`));
    for (const t of txs.values()) if (shape(t).vin.some((v) => coins.has(`${v.txid}:${v.vout}`))) into.add(t);
    return [...into].map(shape);
  },
  txsAfter: async () => [],
  txHex: async (id) => txs.get(id).tx.toHex(),
  tx: async (id) => (txs.has(id) ? shape(txs.get(id)) : null),
  broadcast: async (hex) => put(Transaction.fromHex(hex), false),
};
let salt = 0;
const fund = (address, value) => { const t = new Transaction(); t.version = 2; t.addInput(Buffer.alloc(32, ++salt % 256), salt); t.addOutput(baddress.toOutputScript(address, net), BigInt(value)); return { txid: put(t), vout: 0, value, confirmed: true }; };

// The Crowdlock: a member with locks, an approved destination, a proposal.
const list = { instance: crowdlock.declaration.sha256, entries: [] };
const { entry: drawn } = nextDestination(list, { address: seller.address, text: "the seller" });
let stampN = 9;
const stamped = (e) => { const t = new Transaction(); t.version = 2; t.addInput(Buffer.alloc(32, 9), stampN++); t.addOutput(Buffer.from(stampScript(e), "hex"), 0n); return { ...e, stamp: put(t) }; };
const entry = stamped(approveDestination({ words: coWords, crowdlock, entry: drawn }));
const destinations = { ...list, entries: [entry] };
const proposal = { hash: "ab".repeat(32), destination: seller.address, opens: iso(now - 3 * day), closes: iso(now - day), settles_by: iso(now + 10 * day), target_sats: 100000 };
const T0 = now - 2 * day;
const lockOf = (n) => lockFor({ account: owner, cosignerPubkey: coKey, locktime: now + 300 * day + n });
const regLock = (l) => ({ member: owner.address, address: l.address, owner_pubkey: l.ownerPubkey, cosigner_pubkey: l.cosignerPubkey, locktime: l.locktime });
const signature = signStatement(owner, membershipStatement(crowdlock, crowdlock.declaration.version));
const register = { members: [{ n: 1, address: owner.address, signature, signed: "2026-12-01" }], locks: [] };
const lock = lockOf(0); register.locks.push(regLock(lock));
const coin = fund(lock.address, 60000);
const commit = async (l, c, amount = "all") => (await buildCommitment({ account: owner, chain, lock: l, coin: c, proposalHash: proposal.hash, destination: proposal.destination, amount, feeRate: 1, maxFee: 0.02 })).record;
const real = await commit(lock, coin);
const post = (record, at) => ({ type: "commitment", record, at });
const read = async (items, extra = {}) => readPile({
  crowdlock, register, proposal, relayItems: async () => ({ items, complete: true }),
  screen: (records) => signedByOwners({ records, chain, network: NET, known: new Map(), ...extra }),
  check: (record) => checkCommitment({ record, crowdlock, proposal, destinations, chain, network: NET }),
  payment: (record) => commitmentPayment({ record, chain, crowdlock, proposal, network: NET }),
  ownerPubkey: owner.publicKey,
});

let p = await read([post(real, T0)]);
check("A member's commitment is counted", p.count === 1 && p.sats > 59000 && p.mine.length === 1, p.refused[0] ?? "");

// A stranger's junk: the member's own payment with the signature changed, so
// everything about it is right but who signed it.
const forge = (record, n) => { const tx = Transaction.fromHex(record.tx); const w = tx.ins[0].witness.map((x) => Buffer.from(x)); const sig = Buffer.from(w[2]); sig[10] ^= (n % 255) + 1; sig[45] ^= n >> 8; tx.setWitness(0, [w[0], w[1], sig, w[3]]); return { ...record, tx: tx.toHex() }; };
const junk = Array.from({ length: 400 }, (_, i) => post(forge(real, i), T0 - 1000 + i));
asked = [];
p = await read([...junk, post(real, T0)]);
check("400 forged copies naming the same lock, all dated earlier, don't hide it", p.count === 1 && p.good[0].record.tx === real.tx, `${p.count} counted`);
check("…and they cost the explorer one question about the lock's coins, not 400", asked.filter((x) => x.startsWith("utxos")).length <= 2, `${asked.length} questions`);
{
  // Too many to work out in one go: it says so, and the next reading gets further.
  const known = new Map();
  const first = await signedByOwners({ records: [...junk.map((x) => x.record), real], chain, network: NET, time: 0, known });
  check("A flood too big for one reading leaves the rest unknown, never called unsigned", first.at(-1).unknown === true && known.size === 1);
  let last = first, readings = 1;
  while (last.at(-1).unknown && readings < 1000) { last = await signedByOwners({ records: [...junk.map((x) => x.record), real], chain, network: NET, time: 5, known }); readings++; }
  check("…and each reading goes on from the last, until the real one is reached", last.at(-1).ok === true && readings > 1, `${readings} readings`);
}
{
  // The owner's signature covers the payment and nothing written beside it.
  const part = await commit(lock, coin, 30000n);
  const other = lockOf(77);
  const beside = { ...part, remainder: { ...part.remainder, locktime: other.locktime } };
  const shouted = { ...part, remainder: { ...part.remainder, owner_pubkey: part.remainder.owner_pubkey.toUpperCase() } };
  const [a, b, c] = await signedByOwners({ records: [beside, shouted, part], chain, network: NET, known: new Map() });
  check("The member's payment with another remainder lock written beside it is refused", a.ok === false && /remainder/.test(a.reason));
  check("…the same payment written another way comes out as the one payment", b.ok && c.ok && b.id === c.id && JSON.stringify(b.record) === JSON.stringify(c.record));
  p = await read([post(beside, T0 - 9), post(shouted, T0 - 8), post(part, T0)]);
  check("…so neither, posted first, takes the member's own out", p.count === 1 && p.sats === 30000, p.refused.join("; "));
  const [d] = await signedByOwners({ records: [{ ...part, proposal: "cd".repeat(32) }], chain, network: NET, known: new Map() });
  check("A commitment made for one proposal is not a signature on another", d.ok === false && /does not name this proposal/.test(d.reason));
}
{
  const mute = { ...chain, utxos: async () => { throw new Error("the block explorer didn't answer"); } };
  const [a] = await signedByOwners({ records: [real], chain: mute, network: NET, known: new Map() });
  check("When the explorer doesn't answer, the answer is unknown, not unsigned", a.unknown === true);
}

// Paid: the coin is gone from the lock, and the junk still can't count.
{
  const r = await completeAndSend({ words: coWords, records: [real], chain, sleep: async () => {} });
  check("The co-signer completes one and sends it", r.sent === 1 && r.stopped === null, r.stopped ?? "");
  p = await read([...junk, post(real, T0)]);
  check("A payment sent is still seen among the junk, once the coin has left the lock", p.sentCount === 1 && p.count === 0 && p.sent > 59000 && p.uncertain === 0, JSON.stringify([p.sentCount, p.count, p.uncertain]));
}

// What is given back to relays that drop it (30 December 2026): the posts the
// purchase stands on, once each has passed every check, and nothing else.
{
  const l = lockOf(900); register.locks.push(regLock(l));
  const waiting = await commit(l, fund(l.address, 50000)), loaded = { crowdlock, register, destinations };
  const ev = (id) => ({ id, created_at: T0 });
  const hexPaid = txs.get(commitmentTxid(real)).tx.toHex();
  const bad = (() => { const t = Transaction.fromHex(hexPaid), w = t.ins[0].witness.map((x) => Buffer.from(x)); w[0][12] ^= 1; t.setWitness(0, w); return t.toHex(); })();
  const items = [
    { ...post(forge(waiting, 3), T0 - 5), event: ev("forged") }, { ...post(waiting, T0), event: ev("waiting") }, { ...post(waiting, T0 + 50), event: ev("later copy") },
    { ...post(real, T0), event: ev("paid") },
    { type: "completed", tx: bad, at: T0, event: ev("false payment") }, { type: "completed", tx: hexPaid, at: T0, event: ev("payment") },
    { type: "notice", notice: { address: owner.address, signature: "junk" }, at: T0, event: ev("false notice") },
  ];
  const byRelay = [{ url: "wss://one.example", complete: true, posted: new Map([["paid", now]]) }];
  const pile = await pileOf({ loaded, proposal, chain: { ...chain, feeFloor: async () => 1 }, network: NET, ownerPubkey: owner.publicKey, fetch: async () => ({ items, complete: true, byRelay }) });
  const ids = (list) => list.map((x) => x.key).sort().join();
  const keep = await postsToKeep({ pile, proposal, chain, ownerPubkey: owner.publicKey });
  check("Kept on the relays: what counts, what was paid, and its payment; never junk or later copies", ids(keep) === "paid,payment,waiting", ids(keep));
  check("…a member's own first, marked as theirs", keep.slice(0, 2).every((x) => x.mine) && !keep[2].mine);
  check("…a stranger's phone keeps the same ones", ids(await postsToKeep({ pile, proposal, chain, ownerPubkey: stranger.publicKey })) === ids(keep));
  check("Nothing is kept once settling has ended, or before it opens", (await postsToKeep({ pile, proposal, chain, now: Date.parse(proposal.settles_by) })).length === 0 && (await postsToKeep({ pile, proposal, chain, now: Date.parse(proposal.opens) - 1 })).length === 0);
  const sent = [], own = [], noted = {};
  connectSignedFiles({ lastRepost: async (k) => noted[k] ?? null, setLastRepost: async (k, t) => { noted[k] = t; }, keepOwnPost: async (_p, e) => { own.push(e.id); },
    sendAgain: async (jobs, done, o) => { sent.push({ jobs, o }); for (const j of jobs) await done(j.url, j.items.length); } });
  const c2 = { ...crowdlock, relays: ["wss://one.example"], spare_relays: ["wss://two.example"] }, go = () => keepPileAlive(c2, proposal, pile.found, () => postsToKeep({ pile, proposal, chain, ownerPubkey: owner.publicKey }));
  await go();
  const to = Object.fromEntries(sent[0].jobs.map((j) => [j.url, ids(j.items)]));
  check("A relay is sent only what it lacks", to["wss://one.example"] === "payment,waiting" && !("paid" in to), JSON.stringify(to));
  check("…with settling's end as the latest moment, and the member's own kept on the phone", sent[0].o.until === Date.parse(proposal.settles_by) && own.sort().join() === "paid,waiting");
  await go();
  check("…and not again the same day", sent.length === 1);
  connectSignedFiles(null);
}

// A purchase backed by locks under two co-signer keys, because the key was
// changed after some were made. (Found 22 December 2026: with one key's words
// the other's commitments were skipped, the plan then differed from the one
// confirmed, and it could never be completed.)
{
  const newWords_ = newCosignerWords(), newKey = cosignerKeyFromWords(newWords_).publicKey;
  const retired = now - 20 * day;
  const changed = { ...crowdlock, cosigner_keys: [coKey, newKey], cosigner_retired: { [coKey]: retired } };
  // Its destination was approved by the key now in use: the old one, retired
  // before the stamp, could not.
  const destinations = { ...list, entries: [stamped(approveDestination({ words: newWords_, crowdlock: changed, entry: drawn }))] };
  const a = lockOf(501), b = lockFor({ account: owner, cosignerPubkey: newKey, locktime: now + 300 * day + 502 });
  register.locks.push(regLock(a), regLock(b));
  const commitWith = async (l, v) => (await buildCommitment({ account: owner, chain, lock: l, coin: fund(l.address, v), proposalHash: proposal.hash, destination: proposal.destination, amount: "all", feeRate: 1, maxFee: 0.02 })).record;
  const ra = await commitWith(a, 60000), rb = await commitWith(b, 60000);
  // The older lock's first bitcoin arrived 5 days ago on this chain; 30 days ago when `early`.
  const pileWith = (early) => readPile({
    crowdlock: changed, register, proposal, relayItems: async () => ({ items: [post(ra, T0), post(rb, T0 + 1)], complete: true }),
    screen: (records) => signedByOwners({ records, chain, network: NET, known: new Map() }),
    check: (record) => checkCommitment({ record, crowdlock: changed, proposal, destinations, chain, network: NET }),
    payment: (record) => commitmentPayment({ record, chain, crowdlock: changed, proposal, network: NET }),
    history: async (x) => ({ txs: (await chain.txs(x)).map((t) => (early ? { ...t, status: { ...t.status, block_time: now - 30 * day } } : t)), complete: true }),
  });
  const late = await pileWith(false), p2 = await pileWith(true);
  check("A commitment from a lock made after its co-signer key was retired isn't counted", late.count === 1 && late.good[0].record.tx === rb.tx && /already been retired/.test(late.refused.join()), late.refused.join("; "));
  check("One from a lock made before is, beside those under the new key", p2.count === 2);
  const plan = planFor(p2, 100000);
  check("The plan says which keys' words it needs", plan.needs.length === 2 && plan.needs.includes(coKey) && plan.needs.includes(newKey));
  const only = planFor(p2, 100000, { keys: [newKey] });
  check("Without one key's words, its commitments are left out before anything is sent", only.without === 1 && only.needs.join() === newKey && only.sum < 100000);
  const ask = (words) => commitmentsToComplete({ words, records: plan.ready.map((g) => g.record), crowdlock: changed, register, proposal, destinations, chain, network: NET });
  check("With one key's words alone it falls short, and nothing is done", (await ask(newWords_)).ok === false);
  const both = await ask([newWords_, coWords]);
  check("With both, the plan is exactly the one confirmed", both.ok && both.still.length === 2 && both.still.every((x) => plan.take.some((g) => g.record.tx === x.tx)), both.problems.join("; "));
  const r = await completeAndSend({ words: [newWords_, coWords], records: both.still, chain, sleep: async () => {} });
  check("…and every one is completed, each with its own lock's key", r.sent === 2 && r.stopped === null, r.stopped ?? "");
}

// A big purchase: more commitments than used to be sent at once.
{
  const records = [];
  for (let i = 1; i <= 60; i++) { const l = lockOf(i); register.locks.push(regLock(l)); records.push(await commit(l, fund(l.address, 60000))); }
  const items = records.map((r, i) => post(r, T0 + i));
  const big = { ...proposal, target_sats: 60 * 59000 };
  const p1 = await read(items);
  check("Sixty commitments are counted", p1.count === 60, `${p1.count}, ${p1.refused[0] ?? ""}`);
  const plan = await commitmentsToComplete({ words: coWords, records: planFor(p1, big.target_sats).take.map((g) => g.record), crowdlock, register, proposal: big, destinations, chain, network: NET });
  check("…and planned", plan.ok && plan.still.length > 25, plan.problems[0] ?? "");
  const waits = [], published = [], progress = [];
  let busy = 2;
  const patchy = { ...chain, broadcast: async (hex) => {
    // The 10th is refused twice because the explorer is busy; the 30th gets
    // through but its answer is lost.
    const n = published.length + 1;
    if (n === 10 && busy-- > 0) throw new Error("the block explorer is busy — wait a minute and try again — nothing was sent");
    await chain.broadcast(hex);
    if (n === 30) throw new Error("the block explorer didn't answer");
  } };
  const r = await completeAndSend({ words: coWords, records: plan.still, chain: patchy, publish: async (hex) => { published.push(hex); throw new Error("no relay"); }, sleep: async (ms) => { waits.push(ms); }, onProgress: (x) => progress.push(x) });
  const onNetwork = plan.still.filter((x) => txs.has(commitmentTxid(x))).length;
  check("Every one is sent, however many, with no relay needed", r.stopped === null && r.sent === plan.still.length && onNetwork === plan.still.length, `${r.sent} of ${r.of} ${r.stopped ?? ""}`);
  check("…in batches, with a wait between, and a longer one while the explorer is busy", waits.filter((w) => w === 15000).length === 2 && waits.filter((w) => w === 60000).length === 2, waits.join());
  check("…saying how far it has got", progress.at(-1).sent === r.of && progress.some((x) => x.waiting));
}

// Stopping part way, and carrying on.
{
  const records = [];
  for (let i = 101; i <= 106; i++) { const l = lockOf(i); register.locks.push(regLock(l)); records.push(await commit(l, fund(l.address, 60000))); }
  let n = 0;
  const refusing = { ...chain, broadcast: async (hex) => { if (++n === 3) throw new Error("the network refused it: min relay fee not met"); return chain.broadcast(hex); } };
  const r = await completeAndSend({ words: coWords, records, chain: refusing, sleep: async () => {} });
  check("The first the network refuses stops it: none after it is sent", r.sent === 2 && /refused/.test(r.stopped) && !txs.has(commitmentTxid(records[3])), `${r.sent} sent`);
  const p2 = await read(records.map((x, i) => post(x, T0 + i)));
  check("…the pile counts the two that went and the four still waiting", p2.sentCount === 2 && p2.count === 4, `${p2.sentCount} and ${p2.count}`);
  const again = await completeAndSend({ words: coWords, records: p2.good.map((g) => g.record), chain, sleep: async () => {} });
  check("…so doing it again sends the rest, and only the rest", again.sent === 4 && again.stopped === null);
  const l = lockOf(200); register.locks.push(regLock(l)); const last = await commit(l, fund(l.address, 60000));
  const late = await completeAndSend({ words: coWords, records: [last], chain, late: () => true, sleep: async () => {} });
  check("Nothing is signed once its settling time has ended", late.sent === 0 && /settling time/.test(late.stopped) && !txs.has(commitmentTxid(last)));
}

// A commitment that is refused, and was never sent. Its owner really signed it,
// so it gets as far as "was it paid?", and the explorer has never heard of the
// payment. That is an answer, "no", and not a question left open. (Until 21
// December 2026 it was left open, and one such commitment stopped the co-signer
// completing anybody's.)
{
  const l = lockOf(300), other = lockOf(301); register.locks.push(regLock(l), regLock(other));
  const good = await commit(l, fund(l.address, 60000));
  const dear = (await buildCommitment({ account: owner, chain, lock: other, coin: fund(other.address, 60000), proposalHash: proposal.hash, destination: proposal.destination, amount: "all", feeRate: 12, maxFee: 0.05 })).record;
  const p3 = await read([post(dear, T0), post(good, T0 + 1)]);
  check("One refused for its fee and never sent is refused, and stops nothing", p3.count === 1 && p3.refused.length === 1 && /fee of/.test(p3.refused[0]) && p3.uncertain === 0, p3.refused.join("; "));
  // Its coin taken by something else: void. Taken by what nobody can see: unknown.
  const [c] = await chain.utxos(l.address);
  const away = new Transaction(); away.version = 2; away.addInput(Buffer.from(c.txid, "hex").reverse(), c.vout); away.addOutput(baddress.toOutputScript(stranger.address, net), 59000n); put(away);
  const p4 = await read([post(good, T0)]);
  check("One whose coin went somewhere else is void, not paid and not open", p4.count === 0 && p4.paid === 0 && p4.uncertain === 0 && p4.refused.length === 1, p4.refused[0] ?? "");
  txs.delete(away.getId());
  const p5 = await read([post(good, T0)]);
  check("…and one whose coin has gone with nothing to show for it stays open, so nothing is completed", p5.uncertain === 1);
  const { esploraChain } = await import("../src/wallet/esplora.mjs");
  const none = esploraChain("https://none.example", async () => new Response("Transaction not found", { status: 404 }), 50);
  const down = esploraChain("https://down.example", async () => new Response("", { status: 500 }), 50, { retries: 0 });
  check("An explorer that has never heard of a payment says no; one that is broken says nothing", (await none.tx("ab".repeat(32))) === null && (await down.tx("ab".repeat(32)).then(() => "answered", () => "threw")) === "threw");
}

// Reading a relay to the end, not only its newest posts.
{
  const relay = (posts, most) => async ({ since, until = Infinity, limit }) => posts.filter((e) => e.created_at >= since && e.created_at <= until).sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(limit, most));
  const flood = Array.from({ length: 3000 }, (_, i) => ({ id: `j${i}`, created_at: 1000 + i }));
  const r = await readBack(relay([{ id: "real", created_at: 500 }, ...flood], 300), 100);
  check("3,000 newer posts on a relay that gives 300 at a time don't bury an older one", r.complete && r.events.some((e) => e.id === "real"), `${r.events.length} read`);
  const cut = await readBack(relay([{ id: "real", created_at: 500 }, ...flood], 300), 100, { maxPages: 3 });
  check("…and a reading that had to stop early says so", cut.complete === false);
  const stuck = await readBack(async () => flood.slice(0, 5), 100);
  check("A relay that ignores the dates it is asked for isn't called complete", stuck.complete === false);
  const same = Array.from({ length: 900 }, (_, i) => ({ id: `s${i}`, created_at: 700 }));
  check("Nor is one with more in a single second than it gives at once", (await readBack(relay(same, 300), 100)).complete === false);
  const none = await readBack(relay([], 300), 100);
  check("A relay with nothing is complete, and empty", none.complete && none.events.length === 0);
}

// --- Cancelling a purchase before anything is sent ---
{
  const other = accountFromWords(newWords(), NET), two = (await import("../../method/js/proposals.mjs")).nextDestination(destinations, { address: other.address, text: "another seller" }).entry;
  const listed = { ...destinations, entries: [...destinations.entries, stamped(approveDestination({ words: coWords, crowdlock, entry: two }))] };
  const mk = (n, title) => ({ ...proposal, hash: n.repeat(32), title, destination: other.address });
  const one_ = mk("c1", "One"), also = mk("c2", "Also"), sent = { ...proposal, title: "Sent" };
  const loaded = { ok: true, crowdlock: { ...crowdlock, destinations: listed }, register, destinations: listed, proposals: [one_, also, sent] };
  const l = lockOf(4000); register.locks.push(regLock(l));
  const c = fund(l.address, 120000), mine = (await buildCommitment({ account: owner, chain, lock: l, coin: c, proposalHash: one_.hash, destination: other.address, amount: "all", feeRate: 2, maxFee: 0.02 })).record;
  const slow = { ...chain, feeFloor: async () => 1 }, fetch = async (_c, x) => ({ items: x.hash === one_.hash ? [post(mine, T0)] : x.hash === sent.hash ? [post(real, T0)] : [], complete: true, byRelay: [] });
  const pileFor = (x) => pileOf({ loaded, proposal: x, chain: slow, network: NET, fetch });
  const plan = await cancelPlan({ loaded, proposal: one_, chain, pileFor });
  check("Cancelling names every open purchase paying that address, and needs no stamp for one never paid", plan.entry?.op === "revoke" && plan.titles.join() === "One,Also" && plan.stamp === false, plan.problem ?? "");
  check("One with payments already sent can't be cancelled", /already been sent/.test((await cancelPlan({ loaded, proposal: sent, chain, pileFor })).problem ?? ""));
  check("Nor one whose payments couldn't be checked", /couldn't be checked/.test((await cancelPlan({ loaded, proposal: one_, chain, pileFor: async () => ({ sent: 0, paid: 0, uncertain: 1, unreadable: null }) })).problem ?? ""));
  const file = rulesWithDestination({ ...crowdlock, revision: 1, destinations: listed }, approveDestination({ words: coWords, crowdlock, entry: plan.entry }));
  const after = { ...loaded, crowdlock: file, destinations: file.destinations };
  const gone = await pileOf({ loaded: after, proposal: one_, chain: slow, network: NET, ownerPubkey: owner.publicKey, fetch });
  check("Cancelled, its commitments stop counting, and every phone can say so", !!gone.cancelled && gone.count === 0 && /cancelled this proposal/.test(gone.refused[0]), gone.refused[0] ?? "");
  const was = await pileFor(one_);
  check("…it had counted until then", was.count === 1 && was.cancelled === null);
  const r = await settleProposal({ load: async () => after, proposal: one_, take: was.good, words: async () => { throw new Error("asked for words"); }, chain: slow, network: NET, fetch, post: async () => ({ ok: true }) });
  check("…and the co-signer's own phone won't send it, or ask for the words", !r.ok && r.sent === 0 && /has been cancelled/.test(r.text), r.text);
  check("It can't be cancelled twice", /already been cancelled/.test((await cancelPlan({ loaded: after, proposal: one_, chain, pileFor })).problem ?? ""));
  // A dishonest co-signer sends it all the same.
  await completeAndSend({ words: coWords, records: [mine], chain, sleep: async () => {} });
  const broken = await pileOf({ loaded: after, proposal: one_, chain: slow, network: NET, fetch });
  check("Sent after being cancelled, it shows as cancelled and as sent", !!broken.cancelled && broken.sentCount === 1 && broken.sent > 118000, JSON.stringify([broken.sentCount, broken.refused[0]]));
}

// --- The fee, said on the Commit page before anything is signed ---
{
  const l = lockOf(7000), c = fund(l.address, 200000);
  const cost = (amount, feeRate = 5, value = 200000, maxFee = 0.01) => commitmentCost({ account: owner, lock: l, value, destination: proposal.destination, amount, feeRate, maxFee });
  const sign = async (amount, feeRate = 5, coin = c, maxFee = 0.01) => { try { return await buildCommitment({ account: owner, chain, lock: l, coin, proposalHash: proposal.hash, destination: proposal.destination, amount, feeRate, maxFee }); } catch (e) { return String(e.message); } };
  const over = cost(100000n);
  check("Part of a lock whose fee is over the limit: said before signing", over.over && over.fee === 1130n && over.smallest === 113000n, over.problem);
  check("…and signing refuses it in the same words", (await sign(100000n)) === over.problem);
  const least = cost(over.smallest), made = await sign(over.smallest);
  check("…the smallest amount it names can be signed", least.problem === null && made.committed === over.smallest);
  check("…and a sat less than the limit's own figure can't", cost(112999n).over);
  check("What it says before is what is signed: seller, fee and the rest", made.fee === least.fee && made.remainder === least.remainder && least.committed + least.fee + least.remainder === 200000n);
  const all = cost("all"), signed = await sign("all");
  check("All of a lock: the fee comes out of what is committed", all.problem === null && all.remainder === 0n && all.committed + all.fee === 200000n && signed.committed === all.committed && signed.fee === all.fee);
  check("Where only the whole of a lock would do, it says so", cost(50000n, 5, 100000).smallest === "all" && cost("all", 5, 100000).problem === null);
  const never = cost("all", 5, 50000);
  check("Where no amount of a lock would do, it says that", never.over && never.smallest === null, never.problem);
  const much = cost(199999n);
  check("More than the lock holds after its fee isn't called a fee problem", !!much.problem && !much.over, much.problem);
}

console.log("-".repeat(84));
console.log(failures === 0 ? "Junk can't hide a commitment, and a purchase of any size is sent." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
