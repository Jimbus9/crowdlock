// Checks the shortest lock that counts (counted.mjs), against a pretend chain.
//
// Run:  node method/js/counted.test.mjs      (from the repo root; needs no installs)

import { runsLongEnough, keyWasInUse, shortestRun, ALLOWANCE, RETIRED_GRACE } from "./counted.mjs";
import { lockAddress } from "./lockrecord.mjs";
import { getPublicKey } from "./vendor/noble-secp256k1.js";

let failures = 0;
const check = (name, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(66)} ${detail}`); };
const hex = (b) => Buffer.from(b).toString("hex");
const key = (n) => hex(getPublicKey(Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? n : 0)), true));

const DAY = 86400, YEAR = 365.25 * DAY, NOW = 1800000000;
const cosigner = key(9);
const crowdlock = { network: "mainnet", cosigner_keys: [cosigner], lock_lengths_years: [3, 1] };
const lockOf = (n, locktime) => { const t = { owner_pubkey: key(n), cosigner_pubkey: cosigner, locktime }; return { ...t, address: lockAddress({ ownerPubkey: t.owner_pubkey, cosignerPubkey: cosigner, locktime }, "bc") }; };
const pay = (to, at, from = ["bc1qsomewhere"]) => ({ txid: `${to}${at}`, status: { confirmed: at !== null, block_time: at ?? undefined }, vin: from.map((a) => ({ prevout: { scriptpubkey_address: a } })), vout: [{ scriptpubkey_address: "bc1qother", value: 1 }, { scriptpubkey_address: to, value: 1 }] });
const run = async (lock, histories = {}, extra = {}) => {
  const asked = [];
  const history = async (a) => { asked.push(a); const h = histories[a]; if (h instanceof Error) throw h; return Array.isArray(h) ? { txs: h, complete: true } : h ?? { txs: [], complete: true }; };
  try { return { ok: await runsLongEnough(lock, { crowdlock, register: { members: [], locks: extra.locks ?? [lock] }, now: NOW, history, ...extra }), asked }; }
  catch (e) { return { threw: e.message, asked }; }
};

check("The least is the shortest length on offer, less a month", shortestRun(crowdlock) === YEAR - ALLOWANCE);
check("Test lengths of an hour or a day ask nothing", shortestRun({ network: "testnet4", lock_lengths_years: [1 / 8766, 1] }) === 0);

const fresh = lockOf(1, NOW + 1 * YEAR);
const r1 = await run(fresh);
check("A new one-year lock counts, and the chain isn't asked", r1.ok === true && r1.asked.length === 0);

const lastDay = lockOf(1, NOW + DAY);
const r2 = await run(lastDay, { [lastDay.address]: [pay(lastDay.address, NOW + DAY - YEAR)] });
check("A one-year lock on its last day still counts", r2.ok === true);
const r3 = await run(lastDay, {}, { arrived: NOW + DAY - YEAR });
check("…with nothing asked, when its first coin is still there", r3.ok === true && r3.asked.length === 0);

const week = lockOf(2, NOW + 7 * DAY);
check("A one-week lock made by hand does not count", (await run(week, { [week.address]: [pay(week.address, NOW)] }, { arrived: NOW })).ok === false);
const edge = lockOf(2, NOW + 200 * DAY);
const least = edge.locktime - shortestRun(crowdlock);
check("Coins that took up to a month to arrive are allowed for", (await run(edge, { [edge.address]: [pay(edge.address, least)] })).ok === true);
check("…and a second more is not", (await run(edge, { [edge.address]: [pay(edge.address, least + 1)] })).ok === false);

check("Topping up an old lock doesn't stop it counting", (await run(lastDay, { [lastDay.address]: [pay(lastDay.address, NOW - DAY), pay(lastDay.address, NOW + DAY - YEAR)] }, { arrived: NOW - DAY })).ok === true);
check("A payment still waiting proves nothing", (await run(week, { [week.address]: [pay(week.address, null), pay(week.address, NOW)] })).ok === false);
check("A chain that can't be read is an error, never an answer", (await run(week, { [week.address]: new Error("busy") })).threw === "busy");
check("…nor is an explorer that shows no payment at all", /no payment/.test((await run(week)).threw ?? ""));
check("A history too long to read never disqualifies a lock", (await run(week, { [week.address]: { txs: [pay(week.address, NOW)], complete: false } })).ok === true);

// What a purchase left over, in another lock of the same owner's.
const source = lockOf(3, NOW + 100 * DAY), rest = lockOf(3, NOW + 101 * DAY);
const made = pay(source.address, source.locktime - YEAR);
const purchase = pay(rest.address, NOW - DAY, [source.address]);
const both = { locks: [source, rest] };
check("What a purchase left over counts, in a new lock with months to run", (await run(rest, { [source.address]: [made, purchase], [rest.address]: [purchase] }, both)).ok === true);
check("…but not if the lock it came from was itself too short", (await run(rest, { [source.address]: [pay(source.address, NOW - 2 * DAY)], [rest.address]: [purchase] }, both)).ok === false);
check("…nor if that lock isn't on the register", (await run(rest, { [rest.address]: [purchase] }, { locks: [rest] })).ok === false);
const others = lockOf(4, NOW + 101 * DAY);
check("…nor if it was somebody else's", (await run(others, { [source.address]: [made], [others.address]: [pay(others.address, NOW - DAY, [source.address])] }, { locks: [source, others] })).ok === false);
check("…nor if ordinary bitcoin came in with it", (await run(rest, { [source.address]: [made], [rest.address]: [pay(rest.address, NOW - DAY, [source.address, "bc1qloose"])] }, both)).ok === false);
const opened = lockOf(5, NOW - 2 * DAY), again = lockOf(5, NOW + 7 * DAY);
check("A lock taken home and put back for a week does not count", (await run(again, { [opened.address]: [pay(opened.address, opened.locktime - YEAR)], [again.address]: [pay(again.address, NOW - DAY, [opened.address])] }, { locks: [opened, again] })).ok === false);

// A lock under a co-signer key since retired.
{
  const newer = key(8), OUT = NOW - 100 * DAY;
  const changed = { ...crowdlock, cosigner_keys: [cosigner, newer], cosigner_retired: { [cosigner]: OUT } };
  const inUse = async (lock, histories, extra = {}) => { const asked = []; return { ok: await keyWasInUse(lock, { crowdlock: extra.crowdlock ?? changed, register: { members: [], locks: extra.locks ?? [lock] }, now: NOW, history: async (a) => { asked.push(a); return { txs: histories[a] ?? [], complete: true }; } }), asked }; };
  const old = lockOf(11, OUT + YEAR);
  check("A lock made before its co-signer key was retired still counts", (await inUse(old, { [old.address]: [pay(old.address, OUT - DAY)] })).ok === true);
  check("…and one whose payment was already on its way", (await inUse(old, { [old.address]: [pay(old.address, OUT + RETIRED_GRACE)] })).ok === true);
  check("One first paid after that doesn't", (await inUse(old, { [old.address]: [pay(old.address, OUT + RETIRED_GRACE + 1)] })).ok === false);
  const mine = { ...lockOf(12, NOW + YEAR), cosigner_pubkey: newer };
  const r = await inUse(mine, {});
  check("A lock under the newest key asks nothing", r.ok === true && r.asked.length === 0);
  const r2 = await inUse(old, {}, { crowdlock: { ...changed, cosigner_retired: undefined } });
  check("With no retirement on record, nothing is asked and it counts", r2.ok === true && r2.asked.length === 0);
  const left = lockOf(11, OUT + YEAR + DAY), split = pay(left.address, NOW - DAY, [old.address]);
  check("What a purchase left over from an older lock still counts", (await inUse(left, { [old.address]: [pay(old.address, OUT - DAY), split], [left.address]: [split] }, { locks: [old, left] })).ok === true);
}

console.log(failures === 0 ? "\nA lock counts for as long as it was really made for, and a week's lock doesn't." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
