// The shared pile reader (pile.mjs), with everything it asks for faked: the
// app and the website both add a pile up through it, so this is what both do.
//
// Run: node method/js/pile.test.mjs

import { readFileSync } from "node:fs";
import { readPile, planFor, PER_LOCK } from "./pile.mjs";
import { oncePerRecord } from "./proposals.mjs";
import { lockAddress } from "./lockrecord.mjs";
import { membershipStatement } from "./crowdlock.mjs";
import { messageHash, memberAddressForOwnerKey } from "./verify.mjs";
import { signAsync, getPublicKey, utils } from "./vendor/noble-secp256k1.js";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(72)} ${detail}`); };

const crowdlock = JSON.parse(readFileSync(new URL("../../crowdlocks/kop-fund-testnet4.json", import.meta.url)));
const HASH = "ef".repeat(32);
const proposal = { hash: HASH, opens: "2027-01-01T00:00:00Z", closes: "2027-01-29T00:00:00Z", settles_by: "2027-02-12T00:00:00Z", target: { sats: 100000 } };
const NOW = Date.parse("2027-02-01T00:00:00Z"); // settling

const priv = utils.randomSecretKey ? utils.randomSecretKey() : utils.randomPrivateKey();
const pub = Buffer.from(getPublicKey(priv, true)).toString("hex");
const member = memberAddressForOwnerKey(pub, "tb");
const g = await signAsync(messageHash(membershipStatement(crowdlock, crowdlock.declaration.version)), priv);
const signature = Buffer.concat([Buffer.from([39 + g.recovery]), Buffer.from(g.toCompactRawBytes())]).toString("base64");
const lockOf = (n) => { const l = { owner_pubkey: pub, cosigner_pubkey: crowdlock.cosigner_keys.at(-1), locktime: 1900000000 + n }; return { ...l, address: lockAddress({ ownerPubkey: l.owner_pubkey, cosignerPubkey: l.cosigner_pubkey, locktime: l.locktime }, "tb") }; };
const locks = [lockOf(1), lockOf(2), lockOf(3)];
const register = { members: [{ n: 1, address: member, signature, signed: "2026-12-01" }], locks: locks.map((l) => ({ ...l, member })) };
const rec = (i, tx) => ({ proposal: HASH, lock: locks[i], tx });
const at = (iso) => Date.parse(iso) / 1000;
const post = (record, when) => ({ type: "commitment", record, at: typeof when === "number" ? when : at(when) });
const T0 = at("2027-01-02T00:00:00Z");

/**
 * Read a pile with fakes. `records` are posted a second apart in the order
 * given, `relay` holds posts with times of their own. `signed` says which the
 * lock's owner signed; `results` what each full check comes to; `payments`
 * what each became.
 */
const read = (records, { results = {}, payments = {}, relay = [], complete = true, signed = (r) => !String(r.tx).startsWith("bad"), checked = [], now = NOW, reg = register } = {}) => readPile({
  crowdlock, register: reg, proposal,
  relayItems: async () => ({ items: [...records.map((r, i) => post(r, T0 + i)), ...relay], complete }),
  screen: async (rs) => rs.map((r) => { const v = signed(r); return v === "unknown" ? { unknown: true, reason: "timed out" } : v ? { ok: true, id: `id-${r.tx}`, record: r } : { ok: false, reason: "not signed" }; }),
  check: async (r) => { checked.push(r.tx); return results[r.tx] ?? { valid: true, committedSats: 40000, coin: `${r.tx}:0`, ownerPubkey: pub }; },
  payment: async (r) => payments[r.tx] ?? null,
  ownerPubkey: pub, now,
});

let p = await read([rec(0, "aa"), rec(1, "bb"), rec(2, "cc")]);
check("Every waiting commitment is counted, earliest first", p.count === 3 && p.sats === 120000 && p.good.map((x) => x.record.tx).join() === "aa,bb,cc");
check("…and the plan takes the oldest up to the target, the rest held in reserve", planFor(p, 100000).take.map((x) => x.record.tx).join() === "aa,bb,cc" && planFor(p, 80000).take.length === 2);
p = await read([], { relay: [post(rec(1, "dd"), "2027-01-05T00:00:00Z"), post(rec(0, "a1"), "2027-01-03T00:00:00Z")] });
check("…in the order they carry, whatever order the relays gave them in", p.good.map((x) => x.record.tx).join() === "a1,dd");

// What was found on 21 December 2026: a limit of twenty a lock, applied before
// asking who signed, let a stranger's junk shut a member's commitment out.
for (const n of [20, 500]) {
  const checked = [];
  p = await read([], { checked, relay: [...Array.from({ length: n }, (_, i) => post(rec(0, `bad${i.toString(16)}`), T0 + i)), post(rec(0, "aa"), "2027-01-20T00:00:00Z")] });
  check(`${n} junk commitments naming a member's lock, dated earlier, don't hide the member's own`, p.count === 1 && p.good[0].record.tx === "aa" && p.mine.length === 1, `${p.count} counted`);
  check("…and none of the junk reaches the full check", checked.join() === "aa", `${checked.length} checked`);
}
{
  const checked = [];
  p = await read(Array.from({ length: PER_LOCK + 30 }, (_, i) => rec(0, `f${i.toString(16)}`)), { checked });
  check("An owner's own flood of signed commitments from one lock is still cut off", checked.length === PER_LOCK, `${checked.length} checked`);
}
{
  // The same payment posted again by somebody else, dated before the proposal
  // opened: it must not take the member's own out with it.
  p = await read([], { relay: [post(rec(0, "aa"), "2026-12-31T00:00:00Z"), post(rec(0, "aa"), "2027-01-10T00:00:00Z")] });
  check("A copy of a member's commitment dated before the proposal opened doesn't take the real one out", p.count === 1);
  check("…nor one dated after it closed", (await read([], { relay: [post(rec(0, "aa"), "2027-01-10T00:00:00Z"), post(rec(0, "aa"), "2027-01-30T00:00:00Z")] })).count === 1);
  check("Posts already gathered from the relays are kept once each, at their earliest time in the window",
    (() => { const o = oncePerRecord([post(rec(0, "aa"), "2026-12-31T00:00:00Z"), post(rec(0, "aa"), "2027-01-12T00:00:00Z"), post(rec(0, "aa"), "2027-01-10T00:00:00Z")], proposal); return o.length === 1 && o[0].at === at("2027-01-10T00:00:00Z"); })());
}

p = await read([rec(0, "aa"), rec(1, "bb")], { results: { aa: { valid: false, reason: "the coin has already been spent" } }, payments: { aa: { sats: 40000, confirmed: true } } });
check("A spent commitment that was paid counts as paid, not refused", p.paid === 40000 && p.paidCount === 1 && p.count === 1);
p = await read([rec(0, "aa")], { results: { aa: { valid: false, reason: "the coin has already been spent" } }, payments: { aa: { unknown: true, reason: "timed out" } } });
check("One whose payment couldn't be looked up is uncertain, not unpaid", p.uncertain === 1 && p.paid === 0);
p = await read([rec(0, "aa"), rec(1, "bb")], { signed: (r) => (r.tx === "aa" ? "unknown" : true) });
check("One whose signature couldn't be asked about is uncertain, and the rest still count", p.uncertain === 1 && p.count === 1);

p = await read([rec(0, "aa"), rec(1, "aa2")], { results: { aa2: { valid: true, committedSats: 40000, coin: "aa:0", ownerPubkey: pub } } });
check("Two commitments spending one coin count once", p.count === 1);

p = await read([]);
check("No commitments yet is an empty pile, not an unreadable one", p.count === 0 && p.unreadable === null);
p = await read([rec(0, "aa")], { complete: false });
check("When the relays held more than could be read, it says so", /more has been posted/.test(p.unreadable ?? "") && p.count === 1);

p = await read([rec(0, "aa")], { reg: { ...register, members: [{ ...register.members[0], signature: "x" }] } });
check("A commitment from someone who may not back the proposal isn't counted", p.count === 0);
p = await read([rec(0, "aa")], { reg: { ...register, locks: register.locks.slice(1) } });
check("…nor one whose lock isn't on the register", p.count === 0);
p = await read([{ ...rec(0, "aa"), lock: { ...locks[0], locktime: locks[0].locktime + 1 } }]);
check("…nor one that changes the terms of a lock that is", p.count === 0);

p = await read([], { relay: [post(rec(1, "ee"), "2027-01-29T00:00:00Z")], now: Date.parse("2027-01-29T00:30:00Z") });
check("A commitment posted after closing doesn't count", p.count === 0);
p = await read([], { relay: [post(rec(1, "ef"), "2027-01-28T23:59:00Z")] });
check("…one posted a minute before closing does, and still does a week later", p.count === 1);
// A destination taken off the list after a payment was made to it.
p = await read([rec(0, "aa")], { results: { aa: { valid: false, reason: "destination not permitted: it was revoked" } }, payments: { aa: { sats: 40000, confirmed: true } } });
check("A payment made before its destination was revoked still counts as paid", p.paid === 40000 && p.paidCount === 1 && p.refused.length === 0);
// A rule brought in after a payment was made (the week after settling, 18 November).
p = await read([rec(0, "aa")], { results: { aa: { valid: false, reason: "the lock opens before the proposal's settling ends, or within a week of it" } }, payments: { aa: { sats: 99085, confirmed: true } } });
check("A payment made before a later rule still counts as paid", p.paid === 99085 && p.paidCount === 1 && p.refused.length === 0);
p = await read([rec(0, "aa")], { results: { aa: { valid: false, reason: "destination not permitted: it was revoked" } } });
check("…and a commitment to it never paid is refused, not counted", p.paid === 0 && p.count === 0 && p.refused.length === 1);

console.log("-".repeat(80));
{
  const g = (tx, sats, rate) => ({ record: { tx }, at: 1, sats, rate });
  const pile = { paid: 0, sent: 0, good: [g("a", 60, 1), g("b", 60, 5), g("c", 60, 3)] };
  const none = planFor(pile, 100), some = planFor({ ...pile, floor: 2 }, 100), all = planFor({ ...pile, floor: 4 }, 100);
  check("While gathering, fees don't change the plan", none.take.length === 2 && none.low === 0);
  check("One paying less than the network takes today is left out, and the reserve used", some.take.map((x) => x.record.tx).join() === "b,c" && some.low === 1 && some.sum === 120);
  check("…and if that leaves it short, the plan says so before anything is sent", all.sum === 60 && all.low === 2);
}
console.log(failures === 0 ? "A pile is added up the same way for the app and the website." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
