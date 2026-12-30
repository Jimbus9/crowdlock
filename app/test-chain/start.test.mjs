// Starting a Crowdlock: what it builds, checked by the method's own code, and
// a registration and a lock taken by it. Signing the rules and opening the
// result from relays is in signedfiles.test.mjs.
//
// Run: node start.test.mjs

import { buildCrowdlock, declarationSkeleton, NO_RETURNS } from "../src/start.mjs";
import { rulesWithCosignerKey } from "../src/crowdlocks.mjs";
import { checkCrowdlock, membershipStatement } from "../../method/js/crowdlock.mjs";
import { accountFromWords, cosignerFromWords, newWords, signStatement, lockRecordFor } from "../src/wallet/core.mjs";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(70)} ${detail}`); };
const rule = (t) => { console.log("-".repeat(80)); if (t) { console.log(t); console.log("-".repeat(80)); } };

rule("THE CO-SIGNER KEY FOR A NEW CROWDLOCK");
const words = newWords();
const member = accountFromWords(words, "testnet4");
const co = cosignerFromWords(words, "testnet4");
check("It comes from the same backup words, on its own path", co.path === "m/84'/1'/7713'/0/0" && cosignerFromWords(words, "testnet4").publicKey === co.publicKey);
check("…and is never the member key", co.publicKey.slice(2) !== member.publicKey.slice(2));

rule("WHAT A FOUNDER TYPES");
const base = {
  name: "The Pub Fund", about: "Regulars buying the Red Lion so it stays a pub for good.", title: "THE RED LION DECLARATION",
  network: "mainnet", minimumSats: 100000, cosignerPubkey: "0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c",
};
const filled = declarationSkeleton("THE RED LION DECLARATION").replace(/\[Write it here[^\]]*\]/, "We are buying the Red Lion so that it stays a pub, owned by nobody who can sell it.");

let r = buildCrowdlock({ ...base, declarationText: declarationSkeleton() });
check("The skeleton alone is refused until the founder writes their purpose", !r.ok && r.problems.some((p) => p.includes("[Write it here")));
r = buildCrowdlock({ ...base, declarationText: filled.replace(NO_RETURNS, "Members may receive a share of profits.") });
check("A declaration without the no-returns line is refused", !r.ok && r.problems.some((p) => p.includes("line about returns")));
r = buildCrowdlock({ ...base, declarationText: filled, title: "Red Lion (2026)" });
check("A title with brackets is refused", !r.ok && r.problems.some((p) => p.includes("brackets")));
r = buildCrowdlock({ ...base, declarationText: filled, cosignerPubkey: "not a key" });
check("Real bitcoin without a proper co-signer key is refused", !r.ok && r.problems.some((p) => p.includes("co-signer")));
{
  const own = buildCrowdlock({ ...base, declarationText: filled, waitDays: 3, gatherDays: 5, settleDays: 2 });
  check("The founder's own waiting, gathering and settling limits go into the file",
    own.ok && own.file.destination_wait_days === 3 && own.file.gathering_window_max_days === 5 && own.file.settlement_window_max_days === 2, JSON.stringify(own.problems ?? ""));
  const dflt = buildCrowdlock({ ...base, declarationText: filled }).file;
  check("…and left alone, they are the recommended 7, 28 and 14", dflt.destination_wait_days === 7 && dflt.gathering_window_max_days === 28 && dflt.settlement_window_max_days === 14);
  r = buildCrowdlock({ ...base, declarationText: filled, settleDays: 0 });
  check("A settling limit of no days is refused", !r.ok && r.problems.some((p) => p.includes("settling")));
}

rule("WHAT IT BUILDS");
const real = buildCrowdlock({ ...base, declarationText: filled });
const test = buildCrowdlock({ ...base, network: "testnet4", cosignerPubkey: co.publicKey, declarationText: filled });
const passes = (b) => b.ok && checkCrowdlock(b.file, { declarationText: b.declarationText }).ok;
check("On real bitcoin: one Crowdlock, which passes every check applied to anybody's", passes(real) && real.file.network === "mainnet" && real.declarationText.trim() === filled.trim(), real.problems?.join("; "));
check("So does one on test bitcoin, with no wait for a destination", passes(test) && test.file.network === "testnet4" && test.file.cosigner_keys[0] === co.publicKey && test.file.destination_wait_days === 0, test.problems?.join("; "));
check("…whose declaration says it is a test, so no signature can cross", test.declarationText.startsWith("TEST ONLY") && real.file.declaration.sha256 !== test.file.declaration.sha256);
check("Both name relays and spares, and start with a 2% fee limit", [real, test].every((b) => b.file.relays.length === 5 && b.file.spare_relays.length === 2 && b.file.max_commitment_fee === 0.02));
{
  const said = (about) => buildCrowdlock({ ...base, about, network: "testnet4", cosignerPubkey: co.publicKey, declarationText: filled }).file.about;
  const line = " On Bitcoin's test network, for practising with test money.";
  check("On test bitcoin, a purpose with no full stop is given one before the test line", said("Testing sharing") === `Testing sharing.${line}`, said("Testing sharing"));
  check("…one that ends its own sentence isn't", ["Is it ours yet?", "It stays a pub!", "He said \"it stays a pub.\"", "(It stays a pub.)"].every((a) => said(a) === a + line));
  check("…and on real bitcoin it is left as typed", buildCrowdlock({ ...base, about: "Testing sharing", declarationText: filled }).file.about === "Testing sharing");
}
check("Neither names a website's files, an explorer or an attestor: nothing reads them", [real, test].every((b) => ["register", "chain_api", "attestor_keys", "attestor_threshold"].every((k) => !(k in b.file))));

rule("THE METHOD'S OWN CODE TAKES ITS FIRST MEMBER AND LOCK");
const { recordEventTemplate, recordFromEvent } = await import("../../method/js/records.mjs");
const { rebuildRegister } = await import("../../method/js/rebuild.mjs");
const { finalizeEvent, generateSecretKey, verifyEvent } = await import("nostr-tools/pure");
const t = test.file;
const signature = signStatement(member, membershipStatement(t));
const event = finalizeEvent(recordEventTemplate({ type: "join", address: member.address, signature }, t.declaration.sha256, 1800000000), generateSecretKey());
check("A posted record is a valid Nostr event, which relays require", verifyEvent(event));
check("…and one labelled for another Crowdlock is not read as this one's", recordFromEvent(event, "f".repeat(64)) === null);
const applied = rebuildRegister([{ record: recordFromEvent(event, t.declaration.sha256), at: event.created_at }], t);
check("The founder's own signature joins their new Crowdlock as member 1", applied.register.members[0]?.n === 1 && applied.register.members[0].address === member.address);
{
  // The phone signs a lock record with the owner's key, and the method's code takes it as signed.
  const { prepareLock, lockAddress } = await import("../../method/js/lockrecord.mjs");
  const cosigner = t.cosigner_keys.at(-1);
  const locktime = 1800000000 + Math.round(Math.min(...t.lock_lengths_years) * 31557600) + 86400;
  const address = lockAddress({ ownerPubkey: member.publicKey, cosignerPubkey: cosigner, locktime }, "tb");
  const record = lockRecordFor(member, t, { cosigner_pubkey: cosigner, locktime, address });
  const p = prepareLock(record, { crowdlock: t, register: applied.register, now: 1800000000 });
  check("A lock the phone posts is signed by its owner, and is taken as signed", p.ok && p.signed === true, p.reason);
  const ledgerRecord = lockRecordFor({ ...member, kind: "ledger" }, t, { cosigner_pubkey: cosigner, locktime, address });
  // The wallet as the screens hold it: public only, its signer throws until unlocked.
  const watching = { ...member, signer: () => { throw new Error("the wallet has to be unlocked before it can sign"); } };
  let threw = null, watched = null;
  try { watched = lockRecordFor(watching, t, { cosigner_pubkey: cosigner, locktime, address }); } catch (e) { threw = e; }
  check("Given the locked wallet the screens hold, the record goes unsigned rather than failing after the money moved",
    !threw && watched && !("owner_signature" in watched) && prepareLock(watched, { crowdlock: t, register: applied.register, now: 1800000000 }).ok, threw?.message ?? "");
  check("…a Ledger's goes unsigned, and is still taken", !("owner_signature" in ledgerRecord) && prepareLock(ledgerRecord, { crowdlock: t, register: applied.register, now: 1800000000 }).ok);
}

rule("CO-SIGNER XPUBS, FOR HARDWARE WALLETS");
{
  const { keyFromXpub, xpubForNetwork, checkCosignerXpubs, cosignerKeyFromWords, cosignerFromWords } = await import("../src/wallet/core.mjs");
  const BIP84 = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  const XP = "xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V";
  const KEY = "0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c";
  check("A co-signer key's xpub is BIP84's published account key, and its first key is the co-signer key",
    cosignerKeyFromWords(BIP84).xpub === XP && keyFromXpub(XP) === KEY);
  const tp = xpubForNetwork(XP, "testnet4");
  check("The same xpub rewritten for test networks (tpub) stands for the same key, and converts back",
    tp.startsWith("tpub") && keyFromXpub(tp) === KEY && xpubForNetwork(tp, "mainnet") === XP);
  check("A key made on the phone's test path comes with its tpub", keyFromXpub(cosignerFromWords(words, "testnet4").xpub) === co.publicKey);
  check("Something that isn't an xpub stands for nothing", keyFromXpub(KEY) === null && keyFromXpub("xpub123") === null);
  check("An xpub that stands for one of the keys passes", checkCosignerXpubs({ cosigner_keys: [KEY], cosigner_xpubs: [XP] }).ok);
  const wrong = checkCosignerXpubs({ cosigner_keys: [co.publicKey], cosigner_xpubs: [XP] });
  check("An xpub for a key that isn't listed is refused — a hardware wallet would build a lock nobody counts", !wrong.ok && wrong.problems[0].includes("not one of"));

  const withX = buildCrowdlock({ ...base, declarationText: filled, cosignerPubkey: XP }), rf = withX.file;
  check("Starting a Crowdlock with an xpub publishes the key and the xpub together",
    withX.ok && rf.cosigner_keys[0] === KEY && rf.cosigner_xpubs[0] === XP);

  // Adding one to signed rules (the same rules the app signs as the next revision).
  const plain = { ...real.file, cosigner_keys: [KEY] };
  const no = (...a) => { try { rulesWithCosignerKey(...a); return ""; } catch (e) { return e.message; } };
  const onlyX = rulesWithCosignerKey(plain, KEY, XP);
  check("An xpub for a key already there is added on its own, the keys unchanged", onlyX.cosigner_keys.join() === KEY && onlyX.cosigner_xpubs.join() === XP);
  check("…and the same xpub twice is refused", no(onlyX, KEY, XP).includes("already has"));
  const both = rulesWithCosignerKey({ ...plain, cosigner_keys: [co.publicKey] }, KEY, XP);
  check("A new key given with its xpub adds both, the key last", both.cosigner_keys.join() === `${co.publicKey},${KEY}` && both.cosigner_xpubs[0] === XP);
  check("An xpub that doesn't stand for the key being added is refused", no({ ...plain, cosigner_keys: [co.publicKey] }, cosignerKeyFromWords(words).publicKey, XP).includes("not one of"));
  check("Something that isn't a point on the curve is refused as a key", no(plain, "02" + "ff".repeat(32)).includes("real public key"));
}

rule();
console.log(failures === 0 ? "Starting a Crowdlock builds one that passes every check." : `${failures} check(s) failed.`);
rule();
process.exit(failures === 0 ? 0 : 1);
