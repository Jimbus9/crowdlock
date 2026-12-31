// The proposals file, and the browser-safe proposal hash held to the
// reference code's bytes. Run: node method/js/proposals.test.mjs
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  proposalLine, proposalHash, documentHash, fieldsOf, checkProposals, phaseOf,
  PROPOSALS_FORMAT, destinationLine, destinationHash, attestationStatement, approvalIsValid,
  chainIsIntact, destinationIsPermitted, approversOf, nextDestination, cancellationOf, stampLine, stampHash, stampScript, stampedAt, stampsFor, ZERO_PREV, commitmentEventTemplate, commitmentFromEvent,
  noticeStatement, noticeIsGenuine, commitmentEligible,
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
  target_sats: 187045,
  opens: "2026-11-11T00:00:00Z", closes: "2026-11-25T00:00:00Z", settles_by: "2026-12-02T00:00:00Z",
};
const fields = fieldsOf(p, instance);
const hash = proposalHash(fields);

// The same bytes as the reference code, for several proposals.
const cases = [fields, { ...fields, targetSats: 1 }, { ...fields, declarationVersion: 2 }, { ...fields, document: documentHash("Title", "Ünïcödé, decomposed: é") }];
check("The browser-safe line and hash are the reference code's, byte for byte",
  cases.every((f) => proposalLine(f) === ref.proposalLine(f) && proposalHash(f) === ref.proposalHash(f)));
check("The document is the SHA-256 of the title, an empty line and the text, taken after NFC",
  documentHash("T", "\u00e9") === documentHash("T", "e\u0301") && documentHash("T", "x") === createHash("sha256").update("T\n\nx").digest("hex"));
check("A target that isn't whole sats, or is more than there will ever be, is refused, here and in the reference",
  [0, -1, 1.5, "5", 21e14 + 1, undefined].every((targetSats) => [proposalHash, ref.proposalHash].every((f) => throws(() => f({ ...fields, targetSats }), "the target"))));

const file = { format: PROPOSALS_FORMAT, instance, proposals: [{ ...p, hash }] };
const ok = checkProposals(file, crowdlock);
check("A well-formed proposals file passes, and each hash is recomputed", ok.ok && ok.proposals[0].hash === hash, ok.problems.join("; "));
check("A proposal whose text was changed after its hash is refused",
  checkProposals({ ...file, proposals: [{ ...p, hash, text: text + " " }] }, crowdlock).problems.some((x) => x.includes("hash")));
check("A proposal whose target or title was changed after its hash is refused",
  !checkProposals({ ...file, proposals: [{ ...p, hash, target_sats: 187046 }] }, crowdlock).ok && !checkProposals({ ...file, proposals: [{ ...p, hash, title: "Another" }] }, crowdlock).ok);
check("A title of two lines is refused: the text could be passed off as part of it",
  /more than one line/.test(checkProposals({ ...file, proposals: [{ ...p, hash, title: "a\nb" }] }, crowdlock).problems[0]));
{
  const old = checkProposals({ format: "crowdlock-proposals/1", instance, proposals: [{ title: "Old" }] }, crowdlock);
  check("A list in the first format, with prices, is passed over without a word", old.ok && old.proposals.length === 0 && old.problems.length === 0);
}
check("A proposals file from another Crowdlock is refused", !checkProposals({ ...file, instance: "0".repeat(64) }, crowdlock).ok);
check("A proposal gathering longer than the Crowdlock allows is refused",
  (() => { const q = { ...p, closes: "2027-01-30T00:00:00Z", settles_by: "2027-02-01T00:00:00Z" }; return !checkProposals({ ...file, proposals: [{ ...q, hash: proposalHash(fieldsOf(q, instance)) }] }, crowdlock).ok; })());
check("The same proposal listed twice is refused", !checkProposals({ ...file, proposals: [{ ...p, hash }, { ...p, hash }] }, crowdlock).ok);
check("Phases: soon, gathering, settling, over",
  phaseOf(p, Date.parse("2026-11-10T00:00:00Z")) === "soon" && phaseOf(p, Date.parse("2026-11-12T00:00:00Z")) === "gathering"
    && phaseOf(p, Date.parse("2026-11-26T00:00:00Z")) === "settling" && phaseOf(p, Date.parse("2026-12-03T00:00:00Z")) === "over");
// The destinations list: the same answers as the reference code.
const NET = bitcoin.networks.testnet;
const key = ECPair.makeRandom({ network: NET }), outsider = ECPair.makeRandom({ network: NET });
const addrOf = (k) => bitcoin.payments.p2wpkh({ pubkey: Buffer.from(k.publicKey), network: NET }).address;
const sign = (entry, k) => ({ address: addrOf(k), signature: bitcoinMessage.sign(attestationStatement(entry), Buffer.from(k.privateKey), true, { segwitType: "p2wpkh" }).toString("base64") });
const dfile = { instance, entries: [] };
// Each entry is dated by its stamp on the chain: a payment carrying the
// entry and its approval, as an explorer describes it (/tx/<txid>).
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
const rules = { approvers: [addrOf(key)], hrp: "tb", instance, stamps: STAMPS };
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
check("Approval: the same verdicts as the reference code (a real one, an outsider's)",
  approvalIsValid(e1, rules).ok === ref.approvalIsValid(e1, rules).ok && approvalIsValid(e1, rules).ok
    && approvalIsValid(e2, rules).ok === ref.approvalIsValid(e2, rules).ok && !approvalIsValid(e2, rules).ok);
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
// and approved by the Crowdlock's own co-signer key.
{
  const other = "9".repeat(64);
  const { entry: x1, at } = nextDestination({ instance: other, entries: [] }, { address: addrOf(outsider), text: "Test seller", now: new Date("2026-11-01T12:00:00Z") });
  const elsewhere = [signedAt(x1, key, at)];
  const here = (extra = {}) => [destinationIsPermitted, ref.destinationIsPermitted].map((f) => f({ address: addrOf(outsider), entries: elsewhere, opensAt: "2026-11-10T00:00:00Z", minimumAgeDays: 7, ...rules, ...extra }));
  check("An entry the same key signed for another Crowdlock is refused here (and so says the reference code)",
    here().every((r) => !r.permitted && /different instance/.test(r.reason)) && here({ instance: other }).every((r) => r.permitted));
  const bare = (args) => [destinationIsPermitted, ref.destinationIsPermitted].map((f) => f({ address: addrOf(outsider), entries: list, opensAt: "2026-11-10T00:00:00Z", minimumAgeDays: 7, ...args }));
  check("A check given no fingerprint, or nobody to approve, is refused rather than waved through",
    bare({ approvers: rules.approvers, hrp: "tb" }).every((r) => !r.permitted) && bare({ hrp: "tb", instance }).every((r) => !r.permitted));
  const pub = (k) => Buffer.from(k.publicKey).toString("hex");
  const file = { network: "mainnet", cosigner_keys: [pub(outsider), pub(key)], cosigner_retired: { [pub(outsider)]: 5 }, attestor_keys: [pub(outsider)], declaration: { sha256: instance } };
  const bc = (k) => memberAddressForOwnerKey(pub(k), "bc"), a = approversOf(file);
  check("A Crowdlock's destinations are approved by its co-signer keys, with when an older one was retired",
    JSON.stringify(a) === JSON.stringify({ approvers: [bc(outsider), bc(key)], retired: { [bc(outsider)]: 5 }, instance, hrp: "bc" }));
  const old = { ...file, cosigner_keys: [pub(key)], cosigner_retired: undefined };
  check("Old attestor keys count on a test Crowdlock, and never on real bitcoin",
    approversOf(old).approvers.length === 1 && approversOf({ ...old, network: "testnet4" }).approvers.includes(addrOf(outsider)));
  const late = (extra) => [destinationIsPermitted, ref.destinationIsPermitted].map((f) => f({ address: addrOf(outsider), entries: list, opensAt: "2026-11-10T00:00:00Z", minimumAgeDays: 7, ...rules, ...extra }));
  const when = STAMPS[e1.stamp].status.block_time;
  check("A key approves nothing stamped over a day after it was retired, here and in the reference",
    late({ retired: { [addrOf(key)]: when - 86401 } }).every((r) => !r.permitted && /retired/.test(r.reason)) && late({ retired: { [addrOf(key)]: when - 86400 } }).every((r) => r.permitted));
}
// Listed twice, withdrawn, and cancelling a purchase that way.
{
  const revokeOf = (entries, when) => { const { entry } = nextDestination({ instance, entries }, { address: addrOf(outsider), op: "revoke", now: new Date(when) }); return { ...entry, attestations: [sign(entry, key)] }; };
  const again = (entries, when) => { const { entry } = nextDestination({ instance, entries }, { address: addrOf(outsider), text: "Again", now: new Date(when) }); return signedAt(entry, key, when); };
  const both = (entries, opensAt) => [destinationIsPermitted, ref.destinationIsPermitted].map((f) => f({ address: addrOf(outsider), entries, opensAt, minimumAgeDays: 7, ...rules }));
  const same = ([a, b]) => a.permitted === b.permitted && a.reason === b.reason;
  // A second entry for a listed address, as an older app or another writer could add it.
  const twice = (() => { const d = { ...d1, index: 2, prev: destinationHash(e1), added: "2026-11-12T00:00:00Z", text: "Twice" }; return [e1, signedAt(d, key, "2026-11-12T00:00:00Z")]; })();
  const t = both(twice, "2026-11-13T00:00:00Z");
  check("An address listed a second time keeps its first date: a purchase already gathering isn't stopped", same(t) && t[0].permitted, t[0].reason);
  check("The app won't list one twice, or withdraw one that isn't listed",
    throws(() => nextDestination({ instance, entries: [e1] }, { address: addrOf(outsider), text: "x" }), "already on the list") && throws(() => nextDestination({ instance, entries: [e1] }, { address: addrOf(key), op: "revoke" }), "isn't on the list"));
  const r = revokeOf([e1], "2026-11-14T00:00:00Z"), gone = [e1, r], v = both(gone, "2026-11-13T00:00:00Z");
  check("Withdrawn, it is refused in both, even for a proposal that opened before", same(v) && !v[0].permitted && /revoked by entry 2/.test(v[0].reason));
  const back = [...gone, again(gone, "2026-11-15T00:00:00Z")], b1 = both(back, "2026-11-16T00:00:00Z"), b2 = both(back, "2026-11-23T00:00:00Z");
  check("Listed again after that, it waits its whole time from the new stamp", same(b1) && same(b2) && !b1[0].permitted && b2[0].permitted, b1[0].reason);
  const mine = { ...p, destination: addrOf(outsider) }, d = (entries) => ({ entries });
  check("A purchase open when its address was withdrawn is cancelled, and stays so if it is listed again",
    cancellationOf(mine, d(gone))?.index === 2 && cancellationOf(mine, d(back))?.index === 2 && cancellationOf(mine, d([e1])) === null && cancellationOf(p, d(gone)) === null && cancellationOf(mine, null) === null);
  check("…but not one that opened later, or had already ended",
    cancellationOf({ ...mine, opens: "2026-11-24T00:00:00Z" }, d(back)) === null && cancellationOf({ ...mine, settles_by: "2026-11-13T00:00:00Z" }, d(gone)) === null);
}
check("A destination text with a | is refused", throws(() => nextDestination(dfile, { address: addrOf(key), text: "a|b" }), "may not contain"));

// Commitments on the relays.
const rec = { proposal: hash, lock: { address: "x" }, tx: "00ff" };
const ev = { ...commitmentEventTemplate({ type: "commitment", proposal: hash, record: rec }, instance, 1800000000) };
check("A commitment event reads back as the same record", commitmentFromEvent(ev, instance, hash)?.record?.tx === "00ff");
check("…and not for another proposal or Crowdlock", commitmentFromEvent(ev, instance, "1".repeat(64)) === null && commitmentFromEvent(ev, "2".repeat(64), hash) === null);
{
  // A small post: the payment alone, everything else worked out from it.
  const { lockScript, lockAddress } = await import("./lockrecord.mjs");
  const h = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""), terms = { ownerPubkey: "02" + "a1".repeat(32), cosignerPubkey: "03" + "b2".repeat(32), locktime: 1900000000 };
  const payment = (script, sig = "30" + "11".repeat(70)) => "02000000" + "0001" + "01" + "cc".repeat(32) + "01000000" + "00" + "fdffffff" + "02" + "1027000000000000" + "160014" + "dd".repeat(20) + "0000000000000000" + "226a20" + hash + "04" + "00" + "00" + (sig.length / 2).toString(16) + sig + (script.length / 2).toString(16).padStart(2, "0") + script + "00000000";
  const lock = (t, hrp = "tb") => ({ address: lockAddress(t, hrp), owner_pubkey: t.ownerPubkey, cosigner_pubkey: t.cosignerPubkey, locktime: t.locktime });
  const whole = { proposal: hash, lock: lock(terms), tx: payment(h(lockScript(terms))) }, post = (record) => commitmentEventTemplate({ type: "commitment", proposal: hash, record }, instance, 1800000000);
  const same = (record, hrp = "tb") => JSON.stringify(commitmentFromEvent(post(record), instance, hash, hrp)?.record) === JSON.stringify(record);
  check("A real commitment is posted small: its payment, and nothing that can be worked out from it", !/crowdlock|owner_pubkey/.test(post(whole).content) && post(whole).content.length < JSON.stringify(whole).length / 2, post(whole).content);
  check("…and reads back as exactly the same record", same(whole));
  check("…with a remainder", same({ ...whole, remainder: { owner_pubkey: terms.ownerPubkey, cosigner_pubkey: terms.cosignerPubkey, locktime: 1900000001 } }));
  for (const locktime of [1, 16, 17, 127, 128, 255, 256, 65535, 2147483647, 2147483648, 4294967295]) { const t = { ...terms, locktime }; const r = { ...whole, lock: lock(t), tx: payment(h(lockScript(t))) }; if (!same(r) || post(r).content.includes("owner_pubkey")) check(`…with a date of ${locktime}`, false); }
  check("One written the long way, as before 30 December 2026, still reads the same", JSON.stringify(commitmentFromEvent({ ...post(whole), content: JSON.stringify({ crowdlock: instance, type: "commitment", proposal: hash, record: whole }) }, instance, hash, "tb")?.record) === JSON.stringify(whole));
  const wrong = { ...whole, lock: { ...whole.lock, locktime: 1900000001 } };
  check("A record that says something else beside its payment is posted the long way, as it is", same(wrong) && post(wrong).content.includes("owner_pubkey"));
  const small = JSON.parse(post(whole).content).tx64, read = (tx64) => commitmentFromEvent({ ...post(whole), content: JSON.stringify({ type: "commitment", tx64 }) }, instance, hash, "tb");
  check("Junk in a small post reads as nothing, and never throws", [null, 5, "", "!!", "AAAA", small.slice(0, 40), small + "AAAA", btoa("\x00".repeat(300)), btoa("\xff".repeat(300))].every((x) => read(x) === null) && Array.from({ length: 300 }, (_, i) => { const b = Uint8Array.from(atob(small), (x) => x.charCodeAt(0)); b[i % b.length] ^= 1 + (i % 255); return btoa(String.fromCharCode(...b)); }).every((x) => { const r = read(x); return r === null || r.record.tx !== whole.tx; }));
}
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
