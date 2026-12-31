// Completing a purchase with your own Bitcoin node (crowdlock complete --node),
// as published, against a pretend Bitcoin Core: what counts, what it does when
// the node isn't fit, when coins move, when fees rise, when the node goes away
// and when it is stopped dead part way. Size itself was tried apart, on a real
// Bitcoin Core on a private network: 100,000 commitments and 50,000 forged ones.
//
// Run: node large.test.mjs   (needs no chain, no network)

import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { Transaction, address as baddress, networks } from "bitcoinjs-lib";
import { newWords, newCosignerWords, cosignerKeyFromWords, accountFromWords, signStatement, signFileWith, lockFor, lockRecordFor, buildCommitment, approveDestination } from "../src/wallet/core.mjs";
import { fileEventTemplate } from "../../method/js/rulebook.mjs";
import { recordEventTemplate } from "../../method/js/records.mjs";
import { membershipStatement } from "../../method/js/crowdlock.mjs";
import { commitmentEventTemplate, nextDestination, stampScript } from "../../method/js/proposals.mjs";
import { draftProposal, rulesWithDestination } from "../src/cosigning.mjs";
import { destinationsOf, rulesWithProposal } from "../src/crowdlocks.mjs";
import { declarationSkeleton } from "../src/start.mjs";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(76)} ${ok ? "" : detail}`); };
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "crowdlock-large-")), NET = join(dir, "net.json"), net = networks.testnet;
const now = Math.floor(Date.now() / 1000), DAY = 86400;
const read = () => JSON.parse(readFileSync(NET, "utf8")), write = (s) => writeFileSync(NET, JSON.stringify(s));

// --- A Crowdlock whose co-signer key was changed ten days ago -------------------------
const oldWords = newCosignerWords(), words = newCosignerWords(), old = cosignerKeyFromWords(oldWords), key = cosignerKeyFromWords(words);
const ownerWords = newWords(), owner = accountFromWords(ownerWords, "testnet4"), seller = accountFromWords(newWords(), "testnet4");
const text = declarationSkeleton("THE LARGE DECLARATION").replace(/\[Write it here[^\]]*\]/, "We are trying it."), fp = createHash("sha256").update(text).digest("hex");
const rules = { ...JSON.parse(readFileSync(here("../../crowdlocks/kop-fund-testnet4.json"), "utf8")), name: "The Large One", cosigner_keys: [old.publicKey, key.publicKey], cosigner_xpubs: [old.xpub, key.xpub],
  cosigner_retired: { [old.publicKey]: now - 10 * DAY }, destination_wait_days: 0, max_commitment_fee: 0.05, declaration: { title: "THE LARGE DECLARATION", version: 1, file: "d.txt", sha256: fp }, relays: ["wss://one.example"], spare_relays: [] };
for (const k of ["declaration_versions", "attestor_keys", "attestor_threshold", "register"]) delete rules[k];
let salt = 0;
const txTo = (script, value) => { const t = new Transaction(); t.version = 2; t.addInput(Buffer.alloc(32, 9), ++salt); t.addOutput(script, BigInt(value)); return t; };
const events = [], txs = [];
const list = destinationsOf(rules), entry = approveDestination({ words, crowdlock: rules, entry: nextDestination(list, { address: seller.address, text: "the seller", now: new Date((now - 5 * DAY) * 1000) }).entry });
const stamp = txTo(Buffer.from(stampScript(entry), "hex"), 0);
entry.stamp = stamp.getId(); list.entries.push(entry);
txs.push({ hex: stamp.toHex(), confirmed: true, height: 100 });
const { p } = draftProposal({ ...rules, destinations: list }, { title: "The big one", text: "All of it.", destination: seller.address, target: "0.0210", gatherDays: "1", settleDays: "5" }, (now - 2 * DAY) * 1000);
const signed = (file, previous) => signFileWith({ file, previous, anchor: old.publicKey, declarations: { [fp]: text }, words, oldWords });
const first = signed(rulesWithProposal({ ...rules, destinations: list }, p), null);
const post = (template) => finalizeEvent(template, generateSecretKey());
events.push(post(fileEventTemplate(first, now - 3 * DAY)));
events.push(post(recordEventTemplate({ type: "join", address: owner.address, signature: signStatement(owner, membershipStatement(first.file, 1)) }, fp, now - 4 * DAY)));
const opens = Date.parse(p.opens) / 1000, coins = [];
/** A lock, its coin and its commitment. */
async function commit(i, { co = key, time = now - 20 * DAY, feeRate = 3 } = {}) {
  const lock = lockFor({ account: owner, cosignerPubkey: co.publicKey, locktime: now + 300 * DAY + i }), fund = txTo(baddress.toOutputScript(lock.address, net), 60000);
  txs.push({ hex: fund.toHex(), confirmed: true, height: 100, time });
  events.push(post(recordEventTemplate(lockRecordFor(owner, first.file, { address: lock.address, cosigner_pubkey: co.publicKey, locktime: lock.locktime }), fp, now - 4 * DAY)));
  const { record } = await buildCommitment({ account: owner, chain: { txHex: async () => fund.toHex() }, lock, coin: { txid: fund.getId(), vout: 0, value: 60000 }, proposalHash: p.hash, destination: p.destination, amount: "all", feeRate, maxFee: 0.05 });
  events.push(post(commitmentEventTemplate({ type: "commitment", proposal: p.hash, record }, fp, opens + 10 + i)));
  coins.push({ txid: fund.getId(), record });
  return record;
}
for (let i = 0; i < 40; i++) await commit(i, i < 4 ? { co: old } : i === 5 ? { feeRate: 1.2 } : {});
await commit(90, { co: old, time: now - 6 * DAY }); // locked under the old key after it was retired
{ // The first one again, forged a few ways, and dated earlier.
  const r = coins[0].record;
  for (let i = 0; i < 20; i++) { const t = Transaction.fromHex(r.tx), s = Buffer.from(t.ins[0].witness[2]); s[20] ^= i + 1; t.ins[0].witness[2] = s; events.push(post(commitmentEventTemplate({ type: "commitment", proposal: p.hash, record: { ...r, tx: t.toHex() } }, fp, opens + 1))); }
}
const START = { events, txs, tip: 200 };
write(START);

// --- A pretend Bitcoin Core --------------------------------------------------------------
const knobs = { chain: "testnet4", index: true, pruned: 0, floor: 1, refuse: null, down: false, takes: Infinity, behind: 0, asked: 0, rise: false };
const fresh = { ...knobs };
const shaped = (t) => { const tx = Transaction.fromHex(t.hex); return { ...t, tx, id: tx.getId(), height: t.confirmed ? t.height ?? 100 : null }; };
const spends = (t, txid, vout) => t.tx.ins.some((i) => Buffer.from(i.hash).reverse().toString("hex") === txid && i.index === vout);
const spk = (script) => { let address; try { address = baddress.fromOutputScript(script, net); } catch {} return { hex: Buffer.from(script).toString("hex"), ...(address ? { address } : {}) }; };
const hashAt = (h) => h.toString(16).padStart(64, "0");
const fail = (message, code = -26) => { throw Object.assign(new Error(message), { code }); };
const rate = (t, all) => { const o = all.find((x) => x.id === Buffer.from(t.ins[0].hash).reverse().toString("hex"))?.tx.outs[t.ins[0].index]; return o ? (Number(o.value) - t.outs.reduce((n, x) => n + Number(x.value), 0)) / t.virtualSize() : fail("bad-txns-inputs-missingorspent", -25); };
const takes = (hex, all) => {
  const t = Transaction.fromHex(hex);
  if (all.some((x) => x.id === t.getId())) return;
  if (all.some((x) => spends(x, Buffer.from(t.ins[0].hash).reverse().toString("hex"), t.ins[0].index))) fail("txn-mempool-conflict");
  if (rate(t, all) < knobs.floor) fail("mempool min fee not met, 200 < 900");
};
const answer = {
  getblockchaininfo: (s) => ({ chain: knobs.chain, blocks: s.tip, headers: s.tip + knobs.behind, initialblockdownload: false, verificationprogress: 0.973, pruned: knobs.pruned > 0, pruneheight: knobs.pruned }),
  getindexinfo: () => (knobs.index ? { "basic block filter index": { synced: true } } : {}),
  getblockhash: (_s, _a, h) => hashAt(h), getbestblockhash: (s) => hashAt(s.tip), getblockcount: (s) => s.tip,
  getblockheader: (s, _a, hash) => { const h = parseInt(hash.slice(-8), 16); if (hash.slice(0, 8) !== "00000000") return { time: now - 5 * DAY }; return { mediantime: now - (s.tip - h) * 3600, time: h === 100 ? null : now }; },
  scanblocks: (_s, all, _start, [d], from) => ({ completed: true, relevant_blocks: [...new Set(all.filter((t) => t.confirmed && t.height >= from && t.tx.outs.some((o) => `addr(${spk(o.script).address})` === d)).map((t) => hashAt(t.height)))] }),
  getblock: (_s, all, hash) => { const height = parseInt(hash.slice(-8), 16); return { height, time: now, tx: all.filter((t) => t.height === height).map((t) => ({ txid: t.id, vout: t.tx.outs.map((o) => ({ value: Number(o.value) / 1e8, scriptPubKey: spk(o.script) })),
    vin: t.tx.ins.map((i) => { const txid = Buffer.from(i.hash).reverse().toString("hex"), o = all.find((x) => x.id === txid)?.tx.outs[i.index]; return { txid, vout: i.index, ...(o ? { prevout: { value: Number(o.value) / 1e8, scriptPubKey: spk(o.script) } } : {}) }; }) })) }; },
  gettxout: (s, all, txid, vout, mempool = true) => { const t = all.find((x) => x.id === txid && x.confirmed); return !t || all.some((x) => (mempool || x.confirmed) && spends(x, txid, vout)) ? null : { value: Number(t.tx.outs[vout].value) / 1e8, confirmations: s.tip - t.height + 1, coinbase: false, scriptPubKey: spk(t.tx.outs[vout].script) }; },
  gettxspendingprevout: (_s, all, [{ txid, vout }]) => { const by = all.find((x) => !x.confirmed && spends(x, txid, vout)); return [{ txid, vout, ...(by ? { spendingtxid: by.id } : {}) }]; },
  testmempoolaccept: (_s, all, [hex]) => { if (knobs.rise) setImmediate(() => { knobs.floor = 50; }); try { takes(hex, all); return [{ allowed: true }]; } catch (e) { return [{ allowed: false, "reject-reason": e.message }]; } },
  sendrawtransaction: (s, all, hex) => {
    if (knobs.refuse && knobs.refuse(hex)) fail("bad-txns-inputs-missingorspent", -25);
    takes(hex, all);
    if (!s.txs.some((t) => t.hex === hex)) { if (knobs.takes-- <= 0) { knobs.takes = 0; knobs.down = true; throw new Error("gone"); } s.txs.push({ hex, confirmed: false }); s.changed = true; }
    return "ok";
  },
  getmempoolinfo: () => ({ mempoolminfee: knobs.floor / 1e5, minrelaytxfee: 0.000001 }),
  scantxoutset: (_s, all, _start, list) => ({ success: true, unspents: all.filter((t) => t.confirmed).flatMap((t) => t.tx.outs.map((o, vout) => ({ t, o, vout, desc: `addr(${spk(o.script).address})#x` })))
    .filter((x) => list.includes(x.desc.slice(0, -2)) && !all.some((y) => y.confirmed && spends(y, x.t.id, x.vout))).map((x) => ({ txid: x.t.id, vout: x.vout, desc: x.desc, amount: Number(x.o.value) / 1e8, height: x.t.height })) }),
  verifytxoutproof: (_s, _a, proof) => [proof.slice(160)],
};
const core = http.createServer((req, res) => {
  const parts = [];
  req.on("data", (d) => parts.push(d));
  req.on("end", () => {
    if (knobs.down) { req.socket.destroy(); return; }
    if (req.headers.authorization !== `Basic ${Buffer.from("me:pass").toString("base64")}`) { res.statusCode = 401; res.end(); return; }
    knobs.asked++;
    const q = JSON.parse(Buffer.concat(parts).toString()), s = read(), all = s.txs.map(shaped);
    const one = ({ id, method, params }) => { try { return { id, result: answer[method](s, s.changed ? s.txs.map(shaped) : all, ...params), error: null }; } catch (e) { return { id, result: null, error: { code: e.code ?? -1, message: e.message } }; } };
    const out = Array.isArray(q) ? q.map(one) : one(q);
    if (s.changed) { delete s.changed; write(s); }
    if (knobs.down) { req.socket.destroy(); return; }
    res.end(JSON.stringify(out));
  });
});
await new Promise((ok) => core.listen(0, "127.0.0.1", ok));
const NODE = `http://me:pass@127.0.0.1:${/** @type {any} */ (core.address()).port}`;

let store = 0, everything = "";
const link = `https://crowdlock.org/open/#c=${fp}&k=${old.publicKey}`;
/** Run it. `until`: stop it dead once it has printed this. `on`: do this then instead. */
const run = (typed, { args = [], until = null, on = null, node = NODE, env = {}, job = "complete" } = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, ["--import", pathToFileURL(here("./fake-net.mjs")).href, here("../../get/tool/crowdlock.mjs"), job, link, "--node", node, "--explorer", "https://explorer.example/api", ...args],
    { cwd: dir, env: { ...process.env, CROWDLOCK_STORE: join(dir, `store${store}.json`), FAKE_NET: NET, FAKE_MINUTE: "150", ...env } });
  let out = "", did = false;
  const more = (d) => { out += d; if (until && !did && until.test(out)) { did = true; if (on) on(); else p.kill("SIGKILL"); } };
  p.stdout.on("data", more); p.stderr.on("data", more);
  p.on("close", (code) => { everything += out; resolve({ code, out }); });
  p.stdin.end(typed.map((l) => `${l}\n`).join(""));
});
const startAgain = () => { store++; write(START); Object.assign(knobs, fresh); };
const paid = () => read().txs.filter((t) => { const x = Transaction.fromHex(t.hex); return x.ins[0].witness.length === 4 && baddress.fromOutputScript(x.outs[0].script, net) === seller.address; });
const once = () => new Set(paid().map((t) => Transaction.fromHex(t.hex)).map((t) => Buffer.from(t.ins[0].hash).toString("hex"))).size === paid().length;
const mine = () => { const s = read(); s.tip++; for (const t of s.txs) if (!t.confirmed) { t.confirmed = true; t.height = s.tip; } write(s); };
const files = () => readdirSync(join(dir, `store${store}-large`));

// --- A node that isn't fit ---------------------------------------------------------
let r;
for (const [what, change, says] of /** @type {[string, any, RegExp][]} */ ([
  ["running for another network", { chain: "main" }, /another network/],
  ["without its index", { index: false }, /blockfilterindex=1/],
  ["still catching up", { behind: 40 }, /still catching up: 97\.3% done/],
  ["that threw away blocks since the proposal opened", { pruned: 195 }, /already thrown away blocks/],
])) {
  startAgain(); Object.assign(knobs, change);
  r = await run(["yes", words]);
  check(`A node ${what} is refused, saying what to do`, r.code === 1 && says.test(r.out) && paid().length === 0, r.out.slice(-400));
}
startAgain();
r = await run(["yes"], { node: NODE.replace("pass", "wrong") });
check("The wrong password for it is said to be that", r.code === 1 && /refused this tool's password/.test(r.out), r.out.slice(-300));
r = await run(["yes"], { node: "http://me:pass@127.0.0.1:1" });
check("So is one that doesn't answer", r.code === 1 && /didn't answer/.test(r.out), r.out.slice(-300));

// --- The plan ---------------------------------------------------------------------------
startAgain();
r = await run(["yes", "yes", "no"]);
check("What counts: all forty, none of the forgeries, and not the lock made under a retired key", r.code === 1 && /To complete: 36 commitments/.test(r.out) && /Held in reserve: 4/.test(r.out), r.out.slice(-700));
check("No sends nothing and signs nothing", paid().length === 0 && !files().some((f) => f.startsWith("payments")));
r = await run(["yes", newCosignerWords(), newCosignerWords(), newCosignerWords()]);
check("Another key's words sign nothing", r.code === 1 && paid().length === 0 && !files().some((f) => f.startsWith("payments")), r.out.slice(-300));

// --- Stopped dead, then carried on ---------------------------------------------------------
r = await run(["yes", "yes", "yes", oldWords, words], { args: ["--per-hour", "600"], until: /Sent 10 of 36/, env: { FAKE_MINUTE: "3000" } });
check("Stopped dead after the first ten", paid().length === 10 && files().some((f) => f.startsWith("payments")), `${paid().length} ${r.out.slice(-500)}`);
mine();
r = await run(["no"]);
check("Run again it offers to carry on, and no does nothing", r.code === 1 && /26 of 36 payments you signed on this computer haven't been sent/.test(r.out) && paid().length === 10, r.out.slice(-300));
r = await run(["yes"], { args: ["--per-hour", "600"] });
check("Yes sends the rest without the words, and pays nothing twice", r.code === 0 && paid().length === 36 && once(), `${paid().length} ${r.out.slice(-400)}`);
r = await run(["yes", words]);
check("Then there is nothing left to do, some in a block and some not", r.code === 1 && /funded, 0\.02\d+ BTC sent/.test(r.out) && /nothing to complete/.test(r.out) && paid().length === 36, r.out.slice(-400));
{
  // The relays lose every post. This computer kept its own copies.
  const s = read(); s.events = s.events.filter((e) => !e.tags.some((t) => t[0] === "y")); write(s);
  r = await run(["yes"]);
  check("With every post gone from the relays, its own copies still say what was paid", /funded, 0\.02\d+ BTC sent/.test(r.out), r.out.slice(-400));
}

// --- Fees rise, the node goes away ------------------------------------------------------------
const all = ["yes", "yes", "yes", oldWords, words];
startAgain();
r = await run(all, { args: ["--per-hour", "600"], until: /Sent 10 of 36/, on: () => { knobs.floor = 2; setTimeout(() => { knobs.floor = 50; }, 700); setTimeout(() => { knobs.floor = 1; }, 1800); }, env: { FAKE_MINUTE: "400" } });
check("Fees rise part way: it waits, says so, and finishes when they fall", r.code === 0 && /Network fees have risen/.test(r.out) && paid().length === 36 && once(), `${paid().length} ${r.out.slice(-500)}`);
startAgain(); knobs.floor = 1;
{
  // Fees pass what the cheapest pays (1.2), and most of the others would still go.
  let during = null, before = null;
  r = await run(all, { args: ["--per-hour", "600"], until: /Sent 10 of 36/, on: () => { knobs.floor = 2; setTimeout(() => { before = paid().length; }, 700); setTimeout(() => { during = paid().length; knobs.floor = 1; }, 2200); }, env: { FAKE_MINUTE: "400" } });
  check("If fees pass what only one of them pays, all of them wait, not just that one", r.code === 0 && before === during && during < 36 && /all of them are waiting/.test(r.out) && paid().length === 36 && once(), `${before} ${during} ${paid().length} ${r.out.slice(-400)}`);
}
startAgain(); knobs.rise = true;
{
  // Signed, and fees rise before the first goes. While it waits, the co-signer cancels from elsewhere.
  const { entry: gone } = nextDestination(list, { address: seller.address, op: "revoke" });
  const cancelled = signFileWith({ file: rulesWithDestination(first.file, approveDestination({ words, crowdlock: first.file, entry: gone })), previous: first, anchor: old.publicKey, declarations: { [fp]: text }, words });
  r = await run(all, { args: ["--per-hour", "600"], until: /all of them are waiting/, on: () => { const s = read(); s.events.push(post(fileEventTemplate(cancelled, now))); write(s); knobs.rise = false; knobs.floor = 1; }, env: { FAKE_MINUTE: "400" } });
  check("Cancelled while it waited to send the first: it stops, and nothing goes", r.code === 1 && /its rules have changed since these were signed/.test(r.out) && paid().length === 0, r.out.slice(-500));
  check("…the signed payments are still on this computer", files().some((f) => f.startsWith("payments")));
  r = await run(["yes", "yes", "yes", oldWords, words]);
  check("…and run again it sends none of them, says it is cancelled, and deletes them", r.code === 1 && /cancelled by the co-signer/.test(r.out) && paid().length === 0 && !files().some((f) => f.startsWith("payments")), r.out.slice(-500));
}
startAgain(); knobs.floor = 2;
r = await run(all);
check("One paying less than the network takes today is left out, and the reserve used", r.code === 0 && /lower fee than the network takes today: 1/.test(r.out) && paid().length === 36, r.out.slice(-600));
startAgain(); knobs.takes = 15;
r = await run(all, { args: ["--per-hour", "600"], until: /isn't answering/, on: () => { knobs.takes = Infinity; knobs.down = false; } });
check("The node goes away half way through a batch: it waits for it and finishes, nothing twice", r.code === 0 && paid().length === 36 && once(), `${paid().length} ${r.out.slice(-500)}`);

// --- Coins that move --------------------------------------------------------------------------
/** The third member's coin, taken elsewhere. */
const take = () => { const t = new Transaction(); t.version = 2; t.addInput(Buffer.from(coins[6].txid, "hex").reverse(), 0); t.addOutput(baddress.toOutputScript(owner.address, net), 50000n); const s = read(); s.txs.push({ hex: t.toHex(), confirmed: false }); write(s); };
startAgain();
r = await run(all, { until: /To complete/, on: take });
check("A coin moved between looking and signing stops it before anything is sent", r.code === 1 && /some of these coins have moved/.test(r.out) && paid().length === 0, r.out.slice(-400));
r = await run(all);
check("…and run again the reserve takes its place", r.code === 0 && paid().length === 36, `${paid().length} ${r.out.slice(-400)}`);
startAgain();
{
  const bad = coins[30].txid; knobs.refuse = (hex) => Buffer.from(Transaction.fromHex(hex).ins[0].hash).reverse().toString("hex") === bad;
  r = await run(all);
  const had = paid().length;
  check("One refused for good stops the sending, says why, and sets the signed ones aside", r.code === 1 && /refused a payment \(bad-txns/.test(r.out) && had === 35 && files().some((f) => f.includes("stopped")), `${had} ${r.out.slice(-400)}`);
  knobs.refuse = null; const s = read(), t = new Transaction(); t.version = 2; t.addInput(Buffer.from(bad, "hex").reverse(), 0); t.addOutput(baddress.toOutputScript(owner.address, net), 50000n); s.txs.push({ hex: t.toHex(), confirmed: true, height: s.tip }); write(s);
  r = await run(["yes", words, oldWords]);
  check("Run again it sends only what is missing, from the reserve", r.code === 0 && paid().length === 36 && once(), `${paid().length} ${r.out.slice(-500)}`);
}

// --- The rules change while it waits for a yes ---------------------------------------------------
startAgain();
r = await run(all, { until: /To complete/, on: () => { const s = read(); s.events.push(post(fileEventTemplate(signFileWith({ file: { ...first.file, about: "Changed." }, previous: first, anchor: old.publicKey, declarations: { [fp]: text }, words }), now))); write(s); } });
check("Its rules changing meanwhile stops it before anything is sent", r.code === 1 && /its rules have changed/.test(r.out) && paid().length === 0, r.out.slice(-400));

// --- The count, for phones ---------------------------------------------------------------------
startAgain();
r = await run(["yes", words], { job: "count" });
check("Count adds up the whole Crowdlock, less the lock made under a retired key", /Locked and counted: 0\.02400000 BTC in 40 locks, by 1 members/.test(r.out) && /The big one: 0\.02378\d+ BTC of 0\.02100000 BTC, 40 commitments/.test(r.out), r.out.slice(-700));
check("…and posts nothing for one small enough for a phone", r.code === 1 && /it needs no count until it has 2,000/.test(r.out) && read().events.length === START.events.length, r.out.slice(-300));
r = await run([], { job: "dead" });
check("Dead with a node reads it the same way: this one reached its target", r.code === 1 && /nothing to declare dead/.test(r.out), r.out.slice(-300));

// A phone, given a count. The code is the app's own, the relays and explorer pretend.
process.env.FAKE_NET = NET;
await import("./fake-net.mjs");
(await import("nostr-tools/relay")).useWebSocketImplementation(globalThis.WebSocket);
const relays = await import("../src/relays.mjs"), app = await import("../src/crowdlocks.mjs"), { countedPile, pileOf, settleProposal } = await import("../src/cosigning.mjs");
const { pagesOf } = await import("../../method/js/tally.mjs"), { signCount, signNoticeWith, commitmentTxid } = await import("../src/wallet/core.mjs"), { esploraChain, askAfresh } = await import("../src/wallet/esplora.mjs");
const { noticeStatement } = await import("../../method/js/proposals.mjs");
const ALL = ["wss://one.example"], stranger = "tb1q" + "z".repeat(38);
let kept = null;
app.connectSignedFiles({ load: async () => null, save: async () => {}, fingerprintFor: async () => fp, fetch: relays.fetchSignedFiles, records: relays.fetchRecords, counts: relays.fetchCounts, page: relays.fetchPage,
  loadRegister: async () => kept, saveRegister: async (_fp, x) => { kept = x; }, loadAnchor: async () => old.publicKey });
app.noteOwnAddress(owner.address);
const held = coins.slice(0, 40), short = app.shortId;
const real = held.map((x) => [owner.address, short(commitmentTxid(x.record)), Number(Transaction.fromHex(x.record.tx).outs[0].value)]), lockList = held.map((x) => [owner.address, short(x.record.lock.address), 60000]);
const sum = (l) => l.reduce((n, x) => n + x[2], 0);
/** Post a count claiming these, and open the Crowdlock on a phone. */
async function given({ locks = lockList, piles = real, by = words, at = now, wreck = (x) => x, extra = {}, known = true, junk = 0 } = {}) {
  write({ ...START, events: [...START.events, ...Array.from({ length: junk }, (_, i) => post(recordEventTemplate({ type: "join", address: `tb1q${String(i).padStart(38, "q")}`, signature: "A".repeat(88) }, fp, now - 3600)))] }); kept = known ? { large: now - DAY } : null; askAfresh?.();
  const a = pagesOf(locks, 10), b = pagesOf(piles, 10);
  const count = { at, members: 5000, locks: locks.length, lockers: 1, sats: sum(locks), root: a.root, proposals: [{ hash: p.hash, count: piles.length, sats: sum(piles), sent: 0, sentCount: 0, paid: 0, paidCount: 0, root: b.root }], ...extra };
  const file = by === words ? first.file : { ...first.file, cosigner_keys: [cosignerKeyFromWords(by).publicKey] };
  const x = await relays.postCount(fp, ALL, wreck([...a.pages, ...b.pages]), signCount({ words: by, crowdlock: file, count }), { between: 0 });
  if (!x.ok) throw new Error("not posted");
  const c = await app.loadCrowdlock(app.idFor(fp));
  if (!c.ok) throw new Error(c.problems[0]);
  return c;
}
const chain = esploraChain("https://explorer.example/api");
const look = (c, more = {}) => countedPile({ loaded: c, proposal: p, chain, network: "testnet4", ownerPubkey: owner.publicKey, picks: 5, ...more });
// The co-signer's word alone: this Crowdlock has a few dozen records, not thousands.
let c = await given({ known: false });
check("A count saying a small Crowdlock is very large is ignored: the phone adds up for itself", !c.count && c.register.locks.length > 30 && kept && !kept.large, JSON.stringify([!!c.count, c.register.locks.length]));
c = await given();
check("A phone in a very large Crowdlock reads only its own records, and gets the count", c.count?.members === 5000 && c.register.members.length === 1 && c.register.members[0].address === owner.address);
let x = await look(c);
check("It shows the count's figures, its own commitments, and picks at random that all check", x.sats === sum(real) && x.mine.length === 40 && x.counted.mine === 40 && x.counted.picked > 0 && x.counted.held === x.counted.picked && !x.counted.wrong, JSON.stringify(x.counted));
let y = await app.sampleLocks(c, { picks: 5 });
check("…and locks picked at random hold what it says", y.picked > 0 && y.held === y.picked && !y.wrong, JSON.stringify(y));
check("The total is the count's, and says when it was made", await app.committedTotal(c).then((t) => t.sats === 2400000n && t.countedAt === now));
check("Nothing can be completed from it: a phone's own adding up refuses", await pileOf({ loaded: c, proposal: p, chain, network: "testnet4" }).then(() => false, () => true)
  && await settleProposal({ load: async () => c, proposal: p, take: [], words: async () => { throw new Error("asked for words"); }, chain, network: "testnet4" }).then((z) => !z.ok && /from a computer/.test(z.text)));
c = await given({ piles: real.slice(0, 39) });
check("A commitment left out of the count is noticed on its owner's phone", (await look(c)).counted.mine === 39);
c = await given({ piles: [...real, [stranger, "ab".repeat(16), 1e9]], locks: [...lockList, [stranger, "tb1qnothing", 1e9]] });
x = await look(c); y = await app.sampleLocks(c, { picks: 5 });
check("Money that isn't there is hit by the picks, and can't be confirmed", x.counted.held < x.counted.picked && y.held < y.picked, JSON.stringify([x.counted, y]));
c = await given({ piles: real.map((e, i) => (i === 7 ? [e[0], e[1], 5e8] : e)), locks: lockList.map((e, i) => (i === 7 ? [e[0], e[1], 5e8] : e)) });
x = await look(c); y = await app.sampleLocks(c, { picks: 5 });
check("So is a real one said to be larger than it is", x.counted.held < x.counted.picked && y.held < y.picked, JSON.stringify([x.counted, y]));
c = await given({ piles: [...real, [owner.address, short(commitmentTxid(coins[40].record)), 5e8]] });
check("…and a commitment that doesn't count", await look(c).then((z) => z.counted.held < z.counted.picked));
c = await given({ wreck: (l) => l.map(([k, v]) => [k, v.replace("60000", "60001")]) });
check("Pages that aren't what was signed are not taken", (await look(c)).counted.unread === false && (await app.sampleLocks(c)).picked === 0);
c = await given({ extra: { proposals: [] } });
check("A proposal not counted yet is said to be", await look(c).then((z) => z.counted.found === false && z.sats === 0 && z.mine.length === 40));
c = await given({ by: newCosignerWords() });
check("A count signed by anybody else is nothing, and the phone adds up for itself", !c.count && c.register.locks.length === 41 && (await pileOf({ loaded: c, proposal: p, chain, network: "testnet4" })).count === 40);
c = await given({ by: oldWords });
check("Nor does a retired co-signer key speak for it", !c.count);
c = await given({ at: now + 86400 * 30 }).catch((e) => e);
check("Nor one dated ahead, which would hide those after it", /did not check/.test(String(c.message)));
c = await given();
await relays.postCommitment(first.file, { type: "notice", proposal: p.hash, notice: signNoticeWith({ words, crowdlock: first.file, statement: noticeStatement(p.hash), network: "testnet4" }) });
check("The co-signer's failure notice still reaches the phone", await look(c).then((z) => !!z.notice && z.noticeContradicted === true));
{
  // Once known to be large it stays so with no relay answering: the count was kept.
  const s = read(); s.events = s.events.filter((e) => !e.tags.some((t) => t[0] === "c")); write(s);
  const again = await app.loadCrowdlock(app.idFor(fp));
  check("The last count is kept on the phone", again.ok && again.count?.members === 5000);
}

const secret = [words, oldWords].some((x) => { const w = x.split(" "); return w.slice(0, 10).some((_, i) => { const t = w.slice(i, i + 3).join(" "); return everything.includes(t) || readdirSync(dir, { recursive: true }).some((f) => { try { return readFileSync(join(dir, String(f)), "utf8").includes(t); } catch { return false; } }); }); });
check("The words are never printed or kept", !secret);
core.close();
console.log("-".repeat(84));
console.log(failures === 0 ? "A large purchase can be completed from a computer, and stopped or upset part way without harm." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
