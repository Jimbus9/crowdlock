// Starting a Crowdlock: the files it builds, loaded by the app's own loader as
// if published, and a registration and a lock taken by the method's own code.
// Signing them and opening the result from relays is in signedfiles.test.mjs.
//
// Run: node start.test.mjs

import { buildCrowdlock, declarationSkeleton, NO_RETURNS, slugify } from "../src/start.mjs";
import { loadCrowdlock, repoFromFileUrl, pathInRepo, rulesWithCosignerKey } from "../src/crowdlocks.mjs";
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
const site = "https://somefan.github.io/the-pub-fund/";
const base = {
  name: "The Pub Fund", about: "Regulars buying the Red Lion so it stays a pub for good.", title: "THE RED LION DECLARATION",
  network: "mainnet", minimumSats: 100000, cosignerPubkey: "0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c", testCosignerPubkey: co.publicKey,
  siteBase: site, today: "2026-11-01",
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
  const rc = own.ok && JSON.parse(own.files["crowdlocks/the-pub-fund.json"]);
  const tc = own.ok && JSON.parse(own.files["crowdlocks/the-pub-fund-test.json"]);
  check("The founder's own waiting, gathering and settling limits go into the file (the test copy waits none)",
    rc && rc.destination_wait_days === 3 && rc.gathering_window_max_days === 5 && rc.settlement_window_max_days === 2
      && tc.destination_wait_days === 0 && tc.gathering_window_max_days === 5, JSON.stringify(own.problems ?? ""));
  const dflt = buildCrowdlock({ ...base, declarationText: filled });
  const dc = JSON.parse(dflt.files["crowdlocks/the-pub-fund.json"]);
  check("…and left alone, they are the recommended 7, 28 and 14", dc.destination_wait_days === 7 && dc.gathering_window_max_days === 28 && dc.settlement_window_max_days === 14);
  r = buildCrowdlock({ ...base, declarationText: filled, settleDays: 0 });
  check("A settling limit of no days is refused", !r.ok && r.problems.some((p) => p.includes("settling")));
}
check("Names become safe file names", slugify("The Pub Fund — Red Lion!") === "the-pub-fund-red-lion" && slugify("") === "crowdlock");

rule("WHAT IT BUILDS, LOADED BY THE APP AS IF PUBLISHED");
const real = buildCrowdlock({ ...base, declarationText: filled });
check("A real-bitcoin Crowdlock is built, with a test copy beside it", real.ok && real.fingerprints.length === 2, real.ok ? real.slug : real.problems.join("; "));
const files = real.files;
const served = (fs) => async (url) => {
  const u = String(url);
  if (!u.startsWith(site)) return new Response("no", { status: 404 });
  const p = u.slice(site.length).split("?")[0];
  return p in fs ? new Response(fs[p], { status: 200 }) : new Response("no", { status: 404 });
};
const realLoaded = await loadCrowdlock(real.links[0].url, served(files));
check("The real Crowdlock passes every check the app applies to anybody's", realLoaded.ok && realLoaded.crowdlock.network === "mainnet",
  realLoaded.ok ? "" : realLoaded.problems.join("; "));
const testLoaded = await loadCrowdlock(real.links[1].url, served(files));
check("So does its test copy, on testnet4 with the phone's co-signer key",
  testLoaded.ok && testLoaded.crowdlock.network === "testnet4" && testLoaded.crowdlock.cosigner_keys[0] === co.publicKey);
check("The two have different fingerprints, so no signature can cross", realLoaded.crowdlock.declaration.sha256 !== testLoaded.crowdlock.declaration.sha256);
check("Both name relays and spares, and no endpoint of ours",
  [realLoaded, testLoaded].every((l) => l.crowdlock.relays.length === 5 && l.crowdlock.spare_relays.length === 3 && !l.crowdlock.join_endpoint));
check("Both start with a 2% fee limit", [realLoaded, testLoaded].every((l) => l.crowdlock.max_commitment_fee === 0.02));
check("Nothing else is built: no inbox, no front page, no workflow", Object.keys(files).every((f) => /^(crowdlocks|test)\/|^(declaration\.txt|registrations\.json|destinations\.json)$/.test(f)), Object.keys(files).join(" "));
const testOnly = buildCrowdlock({ ...base, network: "testnet4", cosignerPubkey: undefined, declarationText: filled });
check("A test-only Crowdlock is just the test copy", testOnly.ok && testOnly.fingerprints.length === 1 && !("registrations.json" in testOnly.files));
const realOnly = buildCrowdlock({ ...base, declarationText: filled, testCopy: false, testCosignerPubkey: "" });
check("A real-bitcoin Crowdlock can be made with no test copy: one Crowdlock, one link, nothing under test/",
  realOnly.ok && realOnly.fingerprints.length === 1 && realOnly.fingerprints[0].network === "mainnet" && realOnly.links.length === 1
  && !Object.keys(realOnly.files).some((f) => f.startsWith("test/") || f.endsWith("-test.json"))
  && realOnly.files[`crowdlocks/${realOnly.slug}.json`] === files[`crowdlocks/${real.slug}.json`],
  realOnly.ok ? "" : realOnly.problems.join("; "));
check("…and a test copy that is asked for still needs its key", !buildCrowdlock({ ...base, declarationText: filled, testCosignerPubkey: "" }).ok);

rule("THE METHOD'S OWN CODE TAKES ITS FIRST MEMBER AND LOCK");
const { recordEventTemplate, recordFromEvent } = await import("../../method/js/records.mjs");
const { rebuildRegister } = await import("../../method/js/rebuild.mjs");
const { finalizeEvent, generateSecretKey, verifyEvent } = await import("nostr-tools/pure");
const t = testLoaded.crowdlock;
const signature = signStatement(member, testLoaded.statement);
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
  check("A test copy's phone-made co-signer comes with its tpub", keyFromXpub(cosignerFromWords(words, "testnet4").xpub) === co.publicKey);
  check("Something that isn't an xpub stands for nothing", keyFromXpub(KEY) === null && keyFromXpub("xpub123") === null);
  check("An xpub that stands for one of the keys passes", checkCosignerXpubs({ cosigner_keys: [KEY], cosigner_xpubs: [XP] }).ok);
  const wrong = checkCosignerXpubs({ cosigner_keys: [co.publicKey], cosigner_xpubs: [XP] });
  check("An xpub for a key that isn't listed is refused — a hardware wallet would build a lock nobody counts", !wrong.ok && wrong.problems[0].includes("not one of"));

  const withX = buildCrowdlock({ ...base, declarationText: filled, cosignerPubkey: XP, testCosignerPubkey: cosignerFromWords(words, "testnet4").xpub });
  const rf = JSON.parse(withX.files[`crowdlocks/${real.slug}.json`]), tf = JSON.parse(withX.files[`crowdlocks/${real.slug}-test.json`]);
  check("Starting a Crowdlock with an xpub publishes the key and the xpub together",
    withX.ok && rf.cosigner_keys[0] === KEY && rf.cosigner_xpubs[0] === XP && tf.cosigner_keys[0] === co.publicKey && tf.cosigner_xpubs[0].startsWith("tpub"));

  // Adding one to signed rules (the same rules the app signs as the next revision).
  const plain = { ...JSON.parse(real.files[`crowdlocks/${real.slug}.json`]), cosigner_keys: [KEY] };
  const no = (...a) => { try { rulesWithCosignerKey(...a); return ""; } catch (e) { return e.message; } };
  const onlyX = rulesWithCosignerKey(plain, KEY, XP);
  check("An xpub for a key already there is added on its own, the keys unchanged", onlyX.cosigner_keys.join() === KEY && onlyX.cosigner_xpubs.join() === XP);
  check("…and the same xpub twice is refused", no(onlyX, KEY, XP).includes("already has"));
  const both = rulesWithCosignerKey({ ...plain, cosigner_keys: [co.publicKey] }, KEY, XP);
  check("A new key given with its xpub adds both, the key last", both.cosigner_keys.join() === `${co.publicKey},${KEY}` && both.cosigner_xpubs[0] === XP);
  check("An xpub that doesn't stand for the key being added is refused", no({ ...plain, cosigner_keys: [co.publicKey] }, cosignerKeyFromWords(words).publicKey, XP).includes("not one of"));
  check("Something that isn't a point on the curve is refused as a key", no(plain, "02" + "ff".repeat(32)).includes("real public key"));
}

check("The repository behind an older, unsigned Crowdlock is read from its link", JSON.stringify(repoFromFileUrl(real.links[0].url)) === JSON.stringify({ owner: "somefan", repo: "the-pub-fund" })
  && repoFromFileUrl("https://example.org/c.json") === null);
check("A Crowdlock's file is found inside its repository from its link",
  pathInRepo("https://somefan.github.io/the-pub-fund/crowdlocks/the-pub-fund.json") === "crowdlocks/the-pub-fund.json" && pathInRepo("https://example.com/x.json") === null);

rule();
console.log(failures === 0 ? "Starting a Crowdlock builds one that passes every check." : `${failures} check(s) failed.`);
rule();
process.exit(failures === 0 ? 0 : 1);
