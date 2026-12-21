// The proposals file, and the browser-safe proposal hash held to the
// reference code's bytes. Run: node method/js/proposals.test.mjs
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  targetSats,
  proposalLine, proposalHash, documentHash, fieldsOf, checkProposals, phaseOf, pilePath, checkPileShape,
  PROPOSALS_FORMAT, PILE_FORMAT, destinationLine, destinationHash, attestationStatement, attestationsAreValid,
  chainIsIntact, destinationIsPermitted, attestorsOf, nextDestination, stampLine, stampHash, stampScript, stampedAt, stampsFor, ZERO_PREV, commitmentEventTemplate, commitmentFromEvent,
  stillTakingCommitments, noticeStatement, noticeIsGenuine, commitmentEligible,
} from "./proposals.mjs";
import { memberAddressForOwnerKey } from "./verify.mjs";
import bitcoinMessage from "../lock/node_modules/bitcoinjs-message/index.js";
import { ECPair } from "../lock/lock.mjs";
import * as bitcoin from "../lock/node_modules/bitcoinjs-lib/src/index.js";
import * as ref from "../lock/commitment.mjs";
import { checkCrowdlock, membershipStatement } from "./crowdlock.mjs";
import { lockAddress } from "./lockrecord.mjs";

let failures = 0;
const check = (name, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const throws = (fn, part) => { try { fn(); return false; } catch (e) { return e.message.includes(part); } };

const crowdlock = JSON.parse(readFileSync(new URL("../../crowdlocks/kop-fund-testnet4.json", import.meta.url)));
const instance = crowdlock.declaration.sha256;
const text = "Buy the test stake.\nA second line, and an accent: café.";
const p = {
  title: "Test purchase", text, destination: "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",
  requires: 12345, currency: "GBP",
  opens: "2026-11-11T00:00:00Z", closes: "2026-11-25T00:00:00Z", settles_by: "2026-12-02T00:00:00Z",
  target: { sats: 187045, rate: "1 BTC = 66000.00 GBP", at: "2026-11-10T22:00:00Z" },
};
const fields = fieldsOf(p, instance);
const hash = proposalHash(fields);

// The same bytes as the reference code, for several proposals.
const cases = [fields, { ...fields, currency: "EUR", requiresMinor: 1 }, { ...fields, document: documentHash("Ünïcödé, decomposed: é") }];
check("The browser-safe line and hash are the reference code's, byte for byte",
  cases.every((f) => proposalLine(f) === ref.proposalLine(f) && proposalHash(f) === ref.proposalHash(f)));
check("The document is the SHA-256 of the prose, taken after NFC", documentHash("é") === documentHash("é"));
check("A lower-case currency is refused, not upper-cased", throws(() => proposalHash({ ...fields, currency: "gbp" }), "capitals"));

const file = { format: PROPOSALS_FORMAT, instance, proposals: [{ ...p, hash }] };
const ok = checkProposals(file, crowdlock);
check("A well-formed proposals file passes, and each hash is recomputed", ok.ok && ok.proposals[0].hash === hash, ok.problems.join("; "));
check("A proposal whose text was changed after its hash is refused",
  checkProposals({ ...file, proposals: [{ ...p, hash, text: text + " " }] }, crowdlock).problems.some((x) => x.includes("hash")));
check("A proposal whose price was changed after its hash is refused",
  !checkProposals({ ...file, proposals: [{ ...p, hash, requires: 12346 }] }, crowdlock).ok);
check("A proposals file from another Crowdlock is refused", !checkProposals({ ...file, instance: "0".repeat(64) }, crowdlock).ok);
check("A proposal gathering longer than the Crowdlock allows is refused",
  (() => { const q = { ...p, closes: "2027-01-30T00:00:00Z", settles_by: "2027-02-01T00:00:00Z" }; return !checkProposals({ ...file, proposals: [{ ...q, hash: proposalHash(fieldsOf(q, instance)) }] }, crowdlock).ok; })());
check("The same proposal listed twice is refused", !checkProposals({ ...file, proposals: [{ ...p, hash }, { ...p, hash }] }, crowdlock).ok);
check("A target without its rate and moment is refused",
  !checkProposals({ ...file, proposals: [{ ...p, hash, target: { sats: 1 } }] }, crowdlock).ok);
{
  const withTarget = (target) => checkProposals({ ...file, proposals: [{ ...p, hash, target: { ...p.target, ...target } }] }, crowdlock);
  check("A target matching what the proposal requires at its stated rate is accepted", withTarget({}).ok, withTarget({}).problems?.[0]);
  check("A target cut to a tenth, at the same stated rate, is refused", /not what it requires/.test(withTarget({ sats: Math.round(p.target.sats / 10) }).problems?.[0] ?? ""));
  check("A target in another currency's rate is refused", /must read/.test(withTarget({ rate: "1 BTC = 66000.00 USD" }).problems?.[0] ?? ""));
  check("A rate of zero is refused, though it made any target \"match\"", /real, positive price/.test(withTarget({ sats: 1, rate: "1 BTC = 0 GBP" }).problems?.[0] ?? ""));
  check("…and so is one too long to be a number", /real, positive price/.test(withTarget({ sats: 1, rate: "1 BTC = " + "9".repeat(310) + " GBP" }).problems?.[0] ?? ""));
  check("A rate in words the reader can't check is refused", /must read/.test(withTarget({ rate: "about 66k" }).problems?.[0] ?? ""));
  check("Sats are worked out from minor units: pence, whole yen, thousandths",
    targetSats(16500, "GBP", 66000) === 250000 && targetSats(1650, "JPY", 66000) === 2500000 && targetSats(16500, "KWD", 66000) === 25000);
}

check("Phases: soon, gathering, settling, over",
  phaseOf(p, Date.parse("2026-11-10T00:00:00Z")) === "soon" && phaseOf(p, Date.parse("2026-11-12T00:00:00Z")) === "gathering"
    && phaseOf(p, Date.parse("2026-11-26T00:00:00Z")) === "settling" && phaseOf(p, Date.parse("2026-12-03T00:00:00Z")) === "over");
check("A pile lives beside the proposals file", pilePath("crowdlocks/test/proposals.json", hash) === `crowdlocks/test/commitments/${hash}.json`
  && pilePath("proposals.json", hash) === `commitments/${hash}.json`);
check("A pile's shape is checked before anything in it is trusted",
  checkPileShape({ format: PILE_FORMAT, proposal: hash, commitments: [] }, hash).ok
    && !checkPileShape({ format: PILE_FORMAT, proposal: "1".repeat(64), commitments: [] }, hash).ok
    && !checkPileShape({ format: PILE_FORMAT, proposal: hash, commitments: [{ submitted: "x", record: {} }] }, hash).ok);

check("A Crowdlock file may name its proposals file",
  checkCrowdlock({ ...crowdlock, register: { ...crowdlock.register, proposals: "crowdlocks/test/proposals.json" } }).ok);
check("…but not as anything other than a .json file",
  !checkCrowdlock({ ...crowdlock, register: { ...crowdlock.register, proposals: 7 } }).ok);

// The destinations list: the same answers as the reference code.
const NET = bitcoin.networks.testnet;
const key = ECPair.makeRandom({ network: NET }), outsider = ECPair.makeRandom({ network: NET });
const addrOf = (k) => bitcoin.payments.p2wpkh({ pubkey: Buffer.from(k.publicKey), network: NET }).address;
const sign = (entry, k) => ({ address: addrOf(k), signature: bitcoinMessage.sign(attestationStatement(entry), Buffer.from(k.privateKey), true, { segwitType: "p2wpkh" }).toString("base64") });
const dfile = { instance, entries: [] };
// Each entry is dated by its stamp on the chain: a payment carrying the
// entry and its attestations, as an explorer describes it (/tx/<txid>).
const STAMPS = {};
const stampOf = (entry, when) => {
  const txid = createHash("sha256").update(`${stampScript(entry)}|${when}`).digest("hex");
  STAMPS[txid] = { txid, status: { confirmed: true, block_time: Date.parse(when) / 1000 }, vout: [{ scriptpubkey: stampScript(entry), value: 0 }] };
  return txid;
};
const signedAt = (d, k, when) => { const e = { ...d, attestations: [sign(d, k)] }; return { ...e, stamp: stampOf(e, when) }; };
const { entry: d1, at: s1 } = nextDestination(dfile, { address: addrOf(outsider), text: "Test seller", now: new Date("2026-11-01T12:00:00.123Z") });
const e1 = signedAt(d1, key, s1);
const { entry: d2 } = nextDestination({ instance, entries: [e1] }, { address: addrOf(key), text: "Second", now: new Date("2026-11-20T00:00:00Z") });
const e2 = signedAt(d2, outsider, "2026-11-20T00:00:00Z");
const list = [e1, e2];
const rules = { attestors: [addrOf(key)], threshold: 1, hrp: "tb", instance, stamps: STAMPS };
check("A new entry chains to the one before it, with whole-second times", d1.prev === ZERO_PREV && d2.prev === ref.destinationHash(e1) && s1 === "2026-11-01T12:00:00Z");
{
  const fast = [{ ...e1, stamp: stampOf(e1, "2026-11-21T01:30:00Z") }];
  const args = { address: addrOf(outsider), entries: fast, opensAt: "2026-11-21T00:00:00Z", ...rules };
  check("No waiting period: a stamp in a block counts even if its block's clock ran fast, as in the reference",
    destinationIsPermitted({ ...args, minimumAgeDays: 0 }).permitted && ref.destinationIsPermitted({ ...args, minimumAgeDays: 0 }).permitted
      && !destinationIsPermitted({ ...args, minimumAgeDays: 1 }).permitted && !ref.destinationIsPermitted({ ...args, minimumAgeDays: 1 }).permitted);
}
check("A stamp is the reference code's: the same line, hash and script",
  list.every((e) => stampLine(e) === ref.stampLine(e) && stampHash(e) === ref.stampHash(e) && stampScript(e) === ref.stampScript(e) && /^6a20[0-9a-f]{64}$/.test(stampScript(e))));
check("…and the same date, or the same refusal",
  stampedAt(e1, STAMPS[e1.stamp]).at === ref.stampedAt(e1, STAMPS[e1.stamp]).at
    && stampedAt(e1, STAMPS[e2.stamp]).reason === ref.stampedAt(e1, STAMPS[e2.stamp]).reason && !stampedAt(e1, STAMPS[e2.stamp]).ok
    && stampedAt({ ...e1, stamp: undefined }, null).reason === ref.stampedAt({ ...e1, stamp: undefined }, null).reason);
{
  const asked = [];
  const got = await stampsFor(list, [addrOf(outsider), "tb1qnotonthelist"], async (txid) => { asked.push(txid); return STAMPS[txid]; });
  const failed = await stampsFor(list, [addrOf(key)], async () => { throw new Error("explorer down"); });
  check("stampsFor reads only the stamps a check needs, and an unreadable one as nothing",
    asked.length === 1 && got[e1.stamp] === STAMPS[e1.stamp] && failed[e2.stamp] === null);
}
check("Destination lines, hashes and statements are the reference code's",
  list.every((e) => destinationLine(e) === ref.destinationLine(e) && destinationHash(e) === ref.destinationHash(e) && attestationStatement(e) === ref.attestationStatement(e)));
check("Attestations: the same verdicts as the reference code (a real one, an outsider's)",
  attestationsAreValid(e1, rules).ok === ref.attestationsAreValid(e1, rules).ok && attestationsAreValid(e1, rules).ok
    && attestationsAreValid(e2, rules).ok === ref.attestationsAreValid(e2, rules).ok && !attestationsAreValid(e2, rules).ok);
check("The chain: the same verdicts, intact and tampered",
  chainIsIntact(list).ok && ref.chainIsIntact(list).ok && !chainIsIntact([{ ...e1, text: "x" }, e2]).ok && !ref.chainIsIntact([{ ...e1, text: "x" }, e2]).ok);
const ask = (address, opensAt, minimumAgeDays) => [destinationIsPermitted({ address, entries: list, opensAt, minimumAgeDays, ...rules }), ref.destinationIsPermitted({ address, entries: list, opensAt, minimumAgeDays, ...rules })];
const agree = (pair) => pair[0].permitted === pair[1].permitted && pair[0].reason === pair[1].reason;
check("Permitted or not: the same answer and reason as the reference code, in every case",
  agree(ask(addrOf(outsider), "2026-11-10T00:00:00Z", 7)) && ask(addrOf(outsider), "2026-11-10T00:00:00Z", 7)[0].permitted
    && agree(ask(addrOf(outsider), "2026-11-05T00:00:00Z", 7)) && !ask(addrOf(outsider), "2026-11-05T00:00:00Z", 7)[0].permitted
    && agree(ask(addrOf(outsider), "2026-11-01T12:00:00Z", 0)) && ask(addrOf(outsider), "2026-11-01T12:00:00Z", 0)[0].permitted
    && agree(ask(addrOf(key), "2026-12-30T00:00:00Z", 7)) && !ask(addrOf(key), "2026-12-30T00:00:00Z", 7)[0].permitted
    && agree(ask("tb1qnotonthelist", "2026-12-30T00:00:00Z", 7)));
// Found by review, 17 November 2026: the list must be this Crowdlock's own,
// and its attestors the ones the Crowdlock's file names.
{
  const other = "9".repeat(64);
  const { entry: x1, at } = nextDestination({ instance: other, entries: [] }, { address: addrOf(outsider), text: "Test seller", now: new Date("2026-11-01T12:00:00Z") });
  const elsewhere = [signedAt(x1, key, at)];
  const here = (extra = {}) => [destinationIsPermitted, ref.destinationIsPermitted].map((f) => f({ address: addrOf(outsider), entries: elsewhere, opensAt: "2026-11-10T00:00:00Z", minimumAgeDays: 7, ...rules, ...extra }));
  check("An entry the same attestor signed for another Crowdlock is refused here (and so says the reference code)",
    here().every((r) => !r.permitted && /different instance/.test(r.reason)) && here({ instance: other }).every((r) => r.permitted));
  const bare = (args) => [destinationIsPermitted, ref.destinationIsPermitted].map((f) => f({ address: addrOf(outsider), entries: list, opensAt: "2026-11-10T00:00:00Z", minimumAgeDays: 7, ...args }));
  check("A check given no fingerprint, or no attestors, is refused rather than waved through",
    bare({ attestors: rules.attestors, threshold: 1, hrp: "tb" }).every((r) => !r.permitted) && bare({ hrp: "tb", instance }).every((r) => !r.permitted));
  const pub = (k) => Buffer.from(k.publicKey).toString("hex");
  const a = attestorsOf({ network: "testnet4", attestor_keys: [pub(key)], attestor_threshold: 1, declaration: { sha256: instance } });
  check("A Crowdlock's attestors are the keys its own file names, as addresses",
    JSON.stringify(a.attestors) === JSON.stringify([addrOf(key)]) && a.threshold === 1 && a.instance === instance && a.hrp === "tb");
}
check("A destination text with a | is refused", throws(() => nextDestination(dfile, { address: addrOf(key), text: "a|b" }), "may not contain"));

// Commitments on the relays.
const rec = { proposal: hash, lock: { address: "x" }, tx: "00ff" };
const ev = { ...commitmentEventTemplate({ type: "commitment", proposal: hash, record: rec }, instance, 1800000000) };
check("A commitment event reads back as the same record", commitmentFromEvent(ev, instance, hash)?.record?.tx === "00ff");
check("…and not for another proposal or Crowdlock", commitmentFromEvent(ev, instance, "1".repeat(64)) === null && commitmentFromEvent(ev, "2".repeat(64), hash) === null);
const done = commitmentEventTemplate({ type: "completed", proposal: hash, tx: "abcd" }, instance, 1800000000);
check("A completed transaction event reads back", commitmentFromEvent(done, instance, hash)?.tx === "abcd");

// Who may back a proposal: a real lock, by a member whose own signature checks.
{
  const ownerK = ECPair.makeRandom({ network: bitcoin.networks.testnet });
  const ownerPub = Buffer.from(ownerK.publicKey).toString("hex");
  const coPub = crowdlock.cosigner_keys.at(-1);
  const lock = { address: lockAddress({ ownerPubkey: ownerPub, cosignerPubkey: coPub, locktime: 1800000000 }, "tb"), owner_pubkey: ownerPub, cosigner_pubkey: coPub, locktime: 1800000000 };
  const memberAddr = memberAddressForOwnerKey(ownerPub, "tb");
  const register = { members: [{ n: 1, address: memberAddr, signature: bitcoinMessage.sign(membershipStatement(crowdlock, crowdlock.declaration.version), Buffer.from(ownerK.privateKey), true, { segwitType: "p2wpkh" }).toString("base64"), signed: "2026-11-01" }], locks: [{ ...lock, member: memberAddr }] };
  const prop = { ...p, hash };
  const record = { proposal: hash, lock, tx: "aa" };
  const may = (r, over = {}) => commitmentEligible(r, { crowdlock, register, proposal: prop, ...over });
  // The member's own signature is checked, not the register's say-so.
  const forged = { ...register, members: [{ ...register.members[0], signature: "x" }] };
  check("A member with a real lock may back the proposal", may(record).ok, may(record).reason);
  check("…not one whose signature on the declaration doesn't check", !may(record, { register: forged }).ok && /has not signed version/.test(may(record, { register: forged }).reason));
  check("…nor one who signed only an earlier version than the proposal needs", !may(record, { proposal: { ...prop, declaration_version: 2 } }).ok);
  check("A lock whose terms don't make its address may not back it", !may({ ...record, lock: { ...lock, address: "tb1qnotregistered" } }).ok);
  const closes = Date.parse(prop.closes) / 1000;
  check("A commitment first seen more than an hour after closing is too late", stillTakingCommitments(prop, closes + 600) && !stillTakingCommitments(prop, closes + 6 * 3600));
}

// The co-signer's notice that a proposal is dead.
{
  const cosignerKey = ECPair.makeRandom({ network: NET });
  const cl = { ...crowdlock, cosigner_keys: [Buffer.from(cosignerKey.publicKey).toString("hex")] };
  const args = { crowdlock: cl, hash, hrp: "tb", addressOf: memberAddressForOwnerKey };
  const signNotice = (k) => ({ address: addrOf(k), signature: bitcoinMessage.sign(noticeStatement(hash), Buffer.from(k.privateKey), true, { segwitType: "p2wpkh" }).toString("base64") });
  check("The notice is a fixed sentence naming the proposal", noticeStatement(hash) === `I declare proposal ${hash} dead: it did not reach its target, and I will complete none of its commitments.`);
  check("A notice signed by the co-signer is genuine; one signed by anyone else is not",
    noticeIsGenuine(signNotice(cosignerKey), args).ok && !noticeIsGenuine(signNotice(key), args).ok);
  // The co-signer key replaced: the old one stays listed for the locks made
  // with it, but no longer speaks for proposals.
  const newKey = ECPair.makeRandom({ network: NET });
  const rotated = { ...args, crowdlock: { ...cl, cosigner_keys: [...cl.cosigner_keys, Buffer.from(newKey.publicKey).toString("hex")] } };
  check("Once the key is replaced, a notice signed by the old one is not genuine; the new one's is",
    !noticeIsGenuine(signNotice(cosignerKey), rotated).ok && noticeIsGenuine(signNotice(newKey), rotated).ok);
}

{
  // One address, one spelling (OpenAI review M-02).
  const { canonicalAddress } = await import("./verify.mjs");
  check("A bech32 address in capitals is the same address in small letters",
    canonicalAddress("TB1Q63ZJU9HPVFQHU8MW4WR8FQQ800ZT9JYCX97LSZ") === "tb1q63zju9hpvfqhu8mw4wr8fqq800zt9jycx97lsz");
  check("…mixed case is left alone (it is not an address), and so is an old-style address, whose case matters",
    canonicalAddress("tb1Q63zju9") === "tb1Q63zju9" && canonicalAddress("1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2") === "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2");
  const next = nextDestination({ instance: "3a".repeat(32), entries: [] }, { address: " TB1Q63ZJU9HPVFQHU8MW4WR8FQQ800ZT9JYCX97LSZ ", text: "seller" });
  check("A destination typed in capitals is added in its one spelling", next.entry.address === "tb1q63zju9hpvfqhu8mw4wr8fqq800zt9jycx97lsz");
}

console.log(failures === 0 ? "Proposals behave as spec/proposal-and-settlement.md describes." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
