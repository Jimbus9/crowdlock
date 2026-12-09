// The app's loader with signed Crowdlock files (spec/signed-file.md): it opens
// a Crowdlock from its signed file when the website is down, prefers the
// signed rules over the website's copy, ignores fakes, never goes back to an
// older revision, and refuses two different files signed with one number.
//
// Run: node signedfiles.test.mjs   (needs no chain, no network)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { newCosignerWords, cosignerKeyFromWords, signFileWith } from "../src/wallet/core.mjs";
import { loadCrowdlock, connectSignedFiles, ANCHORS } from "../src/crowdlocks.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SITE = "https://crowdlock.org/";
const URL_ = `${SITE}crowdlocks/kop-fund-testnet4.json`;

let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(70)} ${detail}`);
};

// Keys only this test holds; the test Crowdlock's file is served with them as its co-signer keys.
const wordsA = newCosignerWords(), wordsB = newCosignerWords(), wordsThief = newCosignerWords();
const keyA = cosignerKeyFromWords(wordsA).publicKey, keyB = cosignerKeyFromWords(wordsB).publicKey, keyThief = cosignerKeyFromWords(wordsThief).publicKey;
const base = JSON.parse(readFileSync(join(REPO, "crowdlocks/kop-fund-testnet4.json"), "utf8"));
const fp = base.declaration.sha256;
const rulesWith = (keys, extra = {}) => { const f = { ...base, cosigner_keys: keys, ...extra }; delete f.cosigner_xpubs; delete f.home; return f; };
const declarations = {};
for (const d of [base.declaration, ...(base.declaration_versions ?? [])]) declarations[d.sha256] = readFileSync(join(REPO, d.file), "utf8");
ANCHORS[fp] = keyA;

/** The site, serving this repository, with the Crowdlock file replaced or missing. */
const site = ({ file = rulesWith([keyA]), down = false, registerDown = false } = {}) => async (url) => {
  const u = String(url);
  if (!u.startsWith(SITE)) return new Response("not found", { status: 404 });
  const path = u.slice(SITE.length).split("?")[0];
  if (path === "crowdlocks/kop-fund-testnet4.json") return down ? new Response("blocked", { status: 403 }) : new Response(JSON.stringify(file), { status: 200 });
  if (registerDown && path.startsWith("crowdlocks/test/")) return new Response("blocked", { status: 403 });
  try { return new Response(readFileSync(join(REPO, path)), { status: 200 }); }
  catch { return new Response("not found", { status: 404 }); }
};

/** A phone: its own store, and relays that answer with `onRelays`. */
let stored = {}, urls = {}, onRelays = [];
const phone = () => connectSignedFiles({
  load: async (f) => stored[f] ?? null,
  save: async (f, url, b) => { stored[f] = b; urls[url] = f; },
  fingerprintFor: async (url) => urls[url] ?? null,
  fetch: async () => onRelays,
});
const reset = () => { stored = {}; urls = {}; onRelays = []; };

// --- No signed file: as before -----------------------------------------
phone(); reset();
const plain = await loadCrowdlock(URL_, site());
check("With no signed file anywhere, it loads from the website as before", plain.ok && plain.signed === null, plain.problems?.[0] ?? "");
const plainDown = await loadCrowdlock(URL_, site({ down: true }));
check("…and with the website down it can't open, as before", !plainDown.ok);

// --- Signed ----------------------------------------------------------------
const r1 = signFileWith({ file: rulesWith([keyA]), previous: null, anchor: keyA, declarations, words: wordsA });
check("The co-signer signs revision 1 on the phone", r1.file.revision === 1);
onRelays = [r1];
const fromRelays = await loadCrowdlock(URL_, site());
check("A signed file on the relays is used, and says so", fromRelays.ok && fromRelays.signed?.revision === 1, fromRelays.problems?.[0] ?? "");
check("…and the phone keeps it", stored[fp]?.file?.revision === 1);

onRelays = [];
const down = await loadCrowdlock(URL_, site({ down: true }));
check("WEBSITE DOWN, RELAYS SILENT: it opens from the phone's own copy", down.ok && down.signed?.revision === 1, down.problems?.[0] ?? "");
check("…with its declaration and register", down.ok && down.declarationText.length > 100 && Array.isArray(down.register.members));

reset(); onRelays = [r1];
const fresh = await loadCrowdlock(URL_, site({ down: true }));
check("WEBSITE DOWN, NEW PHONE: it opens from the relays", fresh.ok && fresh.signed?.revision === 1, fresh.problems?.[0] ?? "");

const tampered = await loadCrowdlock(URL_, site({ file: rulesWith([keyA], { max_commitment_fee: 0.05 }) }));
check("An unsigned change on the website is ignored: the signed rules count", tampered.ok && tampered.crowdlock.max_commitment_fee === base.max_commitment_fee);

// --- Fakes ------------------------------------------------------------------
reset();
const fake = signFileWith({ file: rulesWith([keyThief], { max_commitment_fee: 0.05 }), previous: null, anchor: keyThief, declarations, words: wordsThief });
onRelays = [fake, r1];
const withFake = await loadCrowdlock(URL_, site({ down: true }));
check("A file signed by a stranger beside the real one is ignored", withFake.ok && withFake.signed?.revision === 1 && withFake.crowdlock.cosigner_keys[0] === keyA);
reset(); onRelays = [fake];
check("Only a stranger's file, new phone, website down: it doesn't open", !(await loadCrowdlock(URL_, site({ down: true }))).ok);

// --- Revisions --------------------------------------------------------------
reset();
const r2 = signFileWith({ file: rulesWith([keyA], { max_commitment_fee: 0.02 }), previous: r1, anchor: keyA, declarations, words: wordsA });
stored[fp] = r2; onRelays = [r1];
const kept = await loadCrowdlock(URL_, site());
check("A phone holding revision 2 isn't taken back to revision 1", kept.ok && kept.signed?.revision === 2);
const r2twin = signFileWith({ file: rulesWith([keyA], { max_commitment_fee: 0.03 }), previous: r1, anchor: keyA, declarations, words: wordsA });
onRelays = [r2twin];
const clash = await loadCrowdlock(URL_, site());
check("Two different files signed as revision 2: refused, with the reason", !clash.ok && /two different files/.test(clash.problems[0]), clash.problems?.[0]?.slice(0, 50) ?? "");

// --- A new co-signer key ----------------------------------------------------
reset();
let threw = "";
try { signFileWith({ file: rulesWith([keyA, keyB]), previous: r1, anchor: keyA, declarations, words: wordsB }); } catch (e) { threw = e.message; }
check("A new key can't sign without the old key handing over", /must hand over/.test(threw), threw.slice(0, 40));
const r2b = signFileWith({ file: rulesWith([keyA, keyB]), previous: r1, anchor: keyA, declarations, words: wordsB, oldWords: wordsA });
onRelays = [r2b];
const handed = await loadCrowdlock(URL_, site({ down: true }));
check("With the old key's handover, the new key's file is taken", handed.ok && handed.signed?.revision === 2 && handed.signed.signer === keyB, handed.problems?.[0] ?? "");
const r3 = signFileWith({ file: rulesWith([keyA, keyB], { max_commitment_fee: 0.02 }), previous: r2b, anchor: keyA, declarations, words: wordsB });
onRelays = [r3];
check("…and the new key signs on alone after that", (await loadCrowdlock(URL_, site({ down: true }))).signed?.revision === 3);

// --- Register unreachable ------------------------------------------------
reset(); onRelays = [r1];
const noReg = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("Rules signed but register unreachable: says exactly that", !noReg.ok && /rules are confirmed/.test(noReg.problems[0]), noReg.problems?.[0]?.slice(0, 50) ?? "");

console.log("-".repeat(80));
process.exit(failures === 0 ? 0 : 1);
