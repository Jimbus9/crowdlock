// What the phone keeps of the wallet (app/src/storage.ts), run against a
// pretend keystore: the words locked to a fingerprint where the phone has one,
// read only for signing, and an older install's single entry moved over.
//
// storage.ts is TypeScript and talks to the phone's keystore, so this turns it
// into plain JavaScript and swaps the keystore for the pretend one below.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const ts = createRequire(join(here, "../package.json"))("typescript");
const dir = mkdtempSync(join(tmpdir(), "crowdlock-storage-"));
const FAKE = `// A pretend keystore: entries saved "locked" need the fingerprint, which the test answers.
export const mem = new Map();
export const world = { biometrics: true, answer: "ok", prompts: [] };
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;
export function canUseBiometricAuthentication() { return world.biometrics; }
function ask(prompt) { world.prompts.push(prompt ?? ""); if (world.answer !== "ok") throw new Error("User canceled the authentication. Cancel"); }
export async function setItemAsync(k, v, o = {}) {
  if (o.requireAuthentication) { if (!world.biometrics) throw new Error("No biometrics are currently enrolled"); ask(o.authenticationPrompt); }
  mem.set(k, { v, locked: !!o.requireAuthentication, invalid: false });
}
export async function getItemAsync(k, o = {}) {
  const e = mem.get(k); if (!e) return null;
  if (e.locked) { if (e.invalid) return null; ask(o.authenticationPrompt); }
  return e.v;
}
export async function deleteItemAsync(k) { mem.delete(k); }
`;
writeFileSync(join(dir, "fake-store.mjs"), FAKE);
const js = ts.transpileModule(readFileSync(join(here, "../src/storage.ts"), "utf8"), { compilerOptions: { module: "ESNext", target: "ES2022" } }).outputText
  .replace('from "expo-secure-store"', 'from "./fake-store.mjs"')
  .replace('from "./moves.mjs"', `from ${JSON.stringify(pathToFileURL(join(here, "../src/moves.mjs")).href)}`);
writeFileSync(join(dir, "storage.mjs"), js);
const { mem, world } = await import(pathToFileURL(join(dir, "fake-store.mjs")).href);
const S = await import(pathToFileURL(join(dir, "storage.mjs")).href);

console.log("-".repeat(80));
console.log("WHAT THE PHONE KEEPS OF THE WALLET");
console.log("-".repeat(80));
const ok = (name, cond, more = "") => { console.log(cond ? "PASS " : "FAIL ", name, more); if (!cond) process.exitCode = 1; };
const W = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const text = (locked) => `watch:{"locked":${locked}}`;
const reset = () => { mem.clear(); world.biometrics = true; world.answer = "ok"; world.prompts.length = 0; };

reset();
let t = await S.saveWordsWallet(W, text);
ok("New wallet on a phone with a fingerprint: saved locked, asked once", t.includes("true") && mem.get("crowdlock.secret.v2").locked && world.prompts.length === 1);
ok("…the public text is saved beside it and read at start with no prompt", (await S.loadWalletText()) === t && world.prompts.length === 1);
ok("…signing reads the words after the fingerprint", (await S.readWords("sign")) === W && world.prompts.at(-1) === "sign");
world.answer = "cancel";
let threw = ""; try { await S.readWords("sign"); } catch (e) { threw = e.message; }
ok("…cancelling the fingerprint gives no words", /cancel/i.test(threw));
world.answer = "ok"; mem.get("crowdlock.secret.v2").invalid = true;
ok("…a key the phone threw away reads as nothing, not an error", (await S.readWords("sign")) === null);

reset(); world.answer = "cancel";
t = await S.saveWordsWallet(W, text);
ok("New wallet, fingerprint cancelled: saved unlocked, and the words are there", t.includes("false") && !mem.get("crowdlock.secret.v2").locked && mem.get("crowdlock.secret.v2").v === W);
world.answer = "ok";
ok("…and read without a prompt", (await S.readWords("sign")) === W && world.prompts.length === 1);
t = await S.saveWordsWallet(W, text, true);
ok("…turning the lock on later saves them locked", t.includes("true") && mem.get("crowdlock.secret.v2").locked);

reset(); world.biometrics = false;
t = await S.saveWordsWallet(W, text);
ok("A phone with no fingerprint: saved unlocked, never asked", t.includes("false") && world.prompts.length === 0 && (await S.readWords("x")) === W);

reset(); mem.set("crowdlock.words.v1", { v: W, locked: false });
ok("An older install's words are found", (await S.loadWalletText()) === null && (await S.loadOldEntry()) === W);
ok("…and can sign before the move", (await S.readWords("x")) === W);
t = await S.saveWordsWallet(W, text, false);
ok("…moved over without a prompt; the old entry is gone", t.includes("false") && !mem.has("crowdlock.words.v1") && world.prompts.length === 0 && (await S.readWords("x")) === W);

reset(); mem.set("crowdlock.words.v1", { v: 'ledger:{"deviceId":"x"}', locked: false });
ok("An older install's Ledger entry is never read as words", (await S.readWords("x")) === null);
await S.saveLedgerWallet('ledger:{"deviceId":"x"}');
ok("…a Ledger wallet keeps no words at all", (await S.loadWalletText()).startsWith("ledger:") && !mem.has("crowdlock.secret.v2") && !mem.has("crowdlock.words.v1"));

reset(); await S.saveWordsWallet(W, text); await S.forgetWallet();
ok("Removing the wallet removes every entry", mem.size === 0);

// A lock's terms, kept so it can be taken home with nothing from anybody else.
reset();
{
  const mine = { crowdlock: "https://a.example/crowdlocks/x.json", address: "bc1qlockone", locktime: 1900000000, cosignerPubkey: "03" + "aa".repeat(32) };
  await S.saveLock(mine);
  await S.rememberLocks([
    { ...mine, cosignerXpub: "xpubOfTheCosigner", name: "A Crowdlock" },                       // one the phone already holds
    { crowdlock: mine.crowdlock, address: "bc1qlocktwo", locktime: 1950000000, cosignerPubkey: mine.cosignerPubkey, cosignerXpub: "xpubOfTheCosigner", name: "A Crowdlock" }, // one made elsewhere, found on the register
  ]);
  const kept = await S.loadSavedLocks();
  ok("A lock found on the register is kept on the phone, with what a Ledger needs to take it home",
    kept.length === 2 && kept[1].address === "bc1qlocktwo" && kept[1].cosignerXpub === "xpubOfTheCosigner");
  ok("…and one the phone already held gains the co-signer's xpub and its Crowdlock's name, its terms untouched",
    kept[0].cosignerXpub === "xpubOfTheCosigner" && kept[0].name === "A Crowdlock" && kept[0].locktime === 1900000000 && kept[0].cosignerPubkey === mine.cosignerPubkey);
  await S.rememberLocks([{ ...mine, locktime: 1, cosignerPubkey: "02" + "bb".repeat(32) }]);
  const after = await S.loadSavedLocks();
  ok("A lock's own terms are never changed by what is read later", after[0].locktime === 1900000000 && after[0].cosignerPubkey === mine.cosignerPubkey && after.length === 2);
  await S.rememberLocks([]);
  ok("…and nothing is ever removed", (await S.loadSavedLocks()).length === 2);
  // A save the keystore refuses is reported, not swallowed (OpenAI review M-03).
  const real = mem.set.bind(mem);
  mem.set = (k, v) => { if (k === "crowdlock.locks.v1") throw new Error("storage full"); return real(k, v); };
  const said = await S.rememberLocks([{ crowdlock: mine.crowdlock, address: "bc1qlockthree", locktime: 1960000000, cosignerPubkey: mine.cosignerPubkey }]);
  mem.set = real;
  ok("A lock the phone couldn't keep is reported as not kept, and nothing is thrown", said === false && !(await S.loadSavedLocks()).some((l) => l.address === "bc1qlockthree"));
  ok("…and one it did keep is reported as kept", (await S.rememberLocks([{ ...mine }])) === true);
}

// The Crowdlock every install used to list, kept by phones that had it.
{
  const OLD = "https://old.example/x.json", NEW = "crowdlock:" + "ab".repeat(32);
  reset(); await S.keepOldList(OLD);
  ok("A new install starts with no Crowdlock", (await S.loadAddedCrowdlocks()).length === 0);
  await S.saveWordsWallet(W, text); await S.keepOldList(OLD);
  ok("…and is given none once it has a wallet", (await S.loadAddedCrowdlocks()).length === 0);
  reset(); await S.saveWordsWallet(W, text); await S.saveAddedCrowdlocks([NEW]); await S.keepOldList(OLD); await S.keepOldList(OLD);
  ok("A phone that already had the app keeps the one it listed, first and once", (await S.loadAddedCrowdlocks()).join() === [OLD, NEW].join());
  reset(); await S.saveLedgerWallet('ledger:{"deviceId":"x"}'); await S.keepOldList(OLD);
  ok("…with a Ledger too", (await S.loadAddedCrowdlocks()).join() === OLD);
  reset(); await S.saveWordsWallet(W, text);
  const real = mem.set.bind(mem);
  mem.set = (k, v) => { if (k === "crowdlock.added.v1") throw new Error("storage full"); return real(k, v); };
  await S.keepOldList(OLD); mem.set = real; await S.keepOldList(OLD);
  ok("…and if the phone couldn't save it, it is tried again at the next start", (await S.loadAddedCrowdlocks()).join() === OLD);
}

// The locks a phone has seen on a Crowdlock's register, kept so the
// co-signer's record still covers one that is later taken off it.
reset();
{
  const url = "https://a.example/crowdlocks/x.json";
  ok("Nothing seen yet reads as nothing", (await S.loadSeenLocks(url)) === null);
  const seen = { locks: [{ owner_pubkey: "02" + "aa".repeat(32), cosigner_pubkey: "03" + "bb".repeat(32), locktime: 1900000000 }], count: 1, chain: "ab".repeat(32) };
  await S.saveSeenLocks(url, seen);
  await S.saveSeenLocks("https://b.example/crowdlocks/y.json", { locks: [], count: 0, chain: "" });
  ok("The locks seen on a register are kept, each Crowdlock's apart", JSON.stringify(await S.loadSeenLocks(url)) === JSON.stringify(seen) && (await S.loadSeenLocks("https://b.example/crowdlocks/y.json")).count === 0);
}

// A co-signer key kept on this phone, behind the fingerprint.
reset();
{
  const P = "03" + "cd".repeat(32), Q = "02" + "ef".repeat(32);
  ok("No co-signer key kept to start with", (await S.keptCosignerKeys()).length === 0);
  await S.keepCosignerKey(P.toUpperCase(), W);
  ok("A co-signer key is kept locked, asking for the fingerprint as it's saved", mem.get(`crowdlock.cosigner.${P}`).locked && world.prompts.length === 1 && JSON.stringify(await S.keptCosignerKeys()) === JSON.stringify([P]));
  ok("…its words are read only after the fingerprint", (await S.readCosignerWords(P, "co-sign")) === W && world.prompts.at(-1) === "co-sign");
  await S.keepCosignerKey(Q, W);
  ok("…two keys can be kept, each in its own entry", JSON.stringify(await S.keptCosignerKeys()) === JSON.stringify([P, Q]));
  world.answer = "cancel";
  let threw = ""; try { await S.readCosignerWords(P, "co-sign"); } catch (e) { threw = e.message; }
  ok("…cancelling the fingerprint gives no words", /cancel/i.test(threw));
  world.answer = "ok"; mem.get(`crowdlock.cosigner.${P}`).invalid = true;
  ok("…one the phone threw away reads as nothing, and is no longer listed as kept", (await S.readCosignerWords(P, "co-sign")) === null && JSON.stringify(await S.keptCosignerKeys()) === JSON.stringify([Q]));
  await S.forgetCosignerKey(Q);
  ok("…forgetting one removes its words and its listing", !mem.has(`crowdlock.cosigner.${Q}`) && (await S.keptCosignerKeys()).length === 0);
  await S.saveWordsWallet(W, text); await S.keepCosignerKey(P, W); await S.forgetWallet();
  ok("…removing the wallet leaves a kept co-signer key alone", (await S.keptCosignerKeys()).includes(P));
  reset(); world.biometrics = false;
  let none = ""; try { await S.keepCosignerKey(P, W); } catch (e) { none = e.message; }
  ok("A phone with no fingerprint or face can't keep one: never unlocked", /can't keep a co-signer key/.test(none) && !mem.has(`crowdlock.cosigner.${P}`));
}

// A new version of a declaration, signed and sent, before the register shows it.
reset();
{
  const DAY = 24 * 60 * 60 * 1000, at = 1800000000000;
  const v2 = "crowdlock:aa|tb1qme|2", v3 = "crowdlock:aa|tb1qme|3", other = "crowdlock:aa|tb1qother|2";
  ok("Nothing sent: the phone says so, and the card shows", !(await S.sentLately(v2, at)));
  await S.saveSentSignature(v2, at);
  const again = await import(pathToFileURL(join(dir, "storage.mjs")).href + "?reopened");
  ok("A sent signature is still remembered after the app is closed and reopened", await again.sentLately(v2, at + 60000));
  ok("…but not for the next version, or for another wallet", !(await S.sentLately(v3, at)) && !(await S.sentLately(other, at)));
  ok("…and only for a day, so one the relays lost is asked for again", (await S.sentLately(v2, at + DAY - 1)) && !(await S.sentLately(v2, at + DAY)));
  ok("…and not if the phone's clock has gone back to before it", !(await S.sentLately(v2, at - 1)));
  await S.saveSentSignature(v3, at + DAY);
  ok("…old ones are cleared out as new ones are saved", JSON.stringify(Object.keys(JSON.parse(mem.get("crowdlock.sentsignatures.v1").v))) === JSON.stringify([v3]));
  await S.forgetSentSignatures();
  ok("…removing the wallet forgets them", !(await S.sentLately(v3, at + DAY)));
  mem.set("crowdlock.sentsignatures.v1", { v: "not json" });
  ok("…a damaged entry counts as nothing sent", !(await S.sentLately(v2, at)));
}
// Relays finish being posted to at any moment, while the register is saved.
{
  await Promise.all([S.saveRegisterCopy("fp", { a: 1 }), S.setLastRepostOf("fp", 5), S.setLastRepostOf("fp|wss://one.example", 6), S.setLastRepostOf("fp|wss://two.example", 7)]);
  ok("Notes of what was posted again, made at the same moment, are all kept", (await S.loadSavedRegister("fp"))?.a === 1 && (await S.lastRepostOf("fp")) === 5
    && (await S.lastRepostOf("fp|wss://one.example")) === 6 && (await S.lastRepostOf("fp|wss://two.example")) === 7);
}
// A member's own commitments, as posted.
{
  const now = Date.now(), p = { hash: "h1", settles_by: new Date(now + 1000).toISOString() }, q = { hash: "h2", settles_by: new Date(now + 9000).toISOString() };
  await Promise.all([S.keepOwnPost(p, { id: "a" }, now), S.keepOwnPost(p, { id: "b" }, now), S.keepOwnPost(p, { id: "a" }, now), S.keepOwnPost(q, { id: "c" }, now)]);
  ok("A member's own commitments are kept as posted, each once", (await S.loadOwnPosts(p, now)).map((e) => e.id).join() === "a,b" && (await S.loadOwnPosts(q, now)).length === 1);
  ok("…until settling ends", (await S.loadOwnPosts(p, now + 2000)).length === 0 && (await S.loadOwnPosts(q, now + 2000)).length === 1);
  await S.keepOwnPost(q, { id: "d" }, now + 2000);
  ok("…when they are cleared away", !mem.get("crowdlock.ownposts.v1").v.includes("h1"));
  await S.forgetOwnPosts();
  ok("…and removing the wallet forgets them", (await S.loadOwnPosts(q, now)).length === 0);
}
// The page notes a signature only when a relay took it.
{
  const steps = readFileSync(join(here, "../src/screens/steps.tsx"), "utf8");
  const marks = steps.split("\n").filter((l) => l.includes("markSignedJustNow("));
  ok("A signature that couldn't be sent is never noted as sent", marks.length === 1 && marks[0].trim().startsWith("if (p.ok) "));
}

console.log(process.exitCode ? "\nThe wallet's storage has a problem." : "\nThe wallet's storage keeps the words apart, locked where it can.");
