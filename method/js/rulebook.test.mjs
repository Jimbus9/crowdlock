// Checks the signed Crowdlock file (rulebook.mjs, spec/signed-file.md): the
// real one is accepted, and every way of faking, replaying or forking it is
// refused.
//
// Run:  node method/js/rulebook.test.mjs      (from the repo root; needs no installs)

import { readFileSync } from "node:fs";
import { signAsync, getPublicKey, utils } from "./vendor/noble-secp256k1.js";
import { messageHash } from "./verify.mjs";
import {
  canonicalJson, fileHash, fileLine, handoverLine, checkSigned, chooseFile,
  fileEventTemplate, bundleFromEvent, FILE_KIND,
} from "./rulebook.mjs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(66)} ${detail}`);
};
const refuses = (name, result, expect) => {
  const ok = !result.ok && result.problems.some((p) => p.includes(expect));
  check(name, ok, result.ok ? "ACCEPTED IT" : result.problems[0].slice(0, 60));
};

const hex = (b) => Buffer.from(b).toString("hex");
const sign = async (key, line) => { const g = await signAsync(messageHash(line), key); return Buffer.concat([Buffer.from([39 + g.recovery]), Buffer.from(g.toCompactRawBytes())]).toString("base64"); };
const newKey = () => { const k = utils.randomPrivateKey(); return { priv: k, pub: hex(getPublicKey(k, true)) }; };

// The test Crowdlock's file and declarations, with keys only this test holds.
const base = JSON.parse(read("crowdlocks/kop-fund-testnet4.json"));
const declarations = {};
for (const d of [base.declaration, ...(base.declaration_versions ?? [])]) declarations[d.sha256] = read(d.file);
const a = newKey(), b = newKey(), c = newKey(), thief = newKey();
const fileWith = (keys, revision, extra = {}) => {
  const f = { ...base, cosigner_keys: keys.map((k) => k.pub), revision, ...extra };
  delete f.cosigner_xpubs; delete f.home;
  return f;
};
const fp = base.declaration.sha256;
const bundleOf = async (file, signer, handovers = []) => ({
  file, handovers, declarations,
  signature: await sign(signer.priv, fileLine(file.network, fp, file.revision, fileHash(file))),
});
const handover = async (from, to, revision) => ({ from: from.pub, to: to.pub, revision, signature: await sign(from.priv, handoverLine(base.network, fp, from.pub, to.pub, revision)) });

// --- Canonical form -------------------------------------------------------
check("Key order doesn't change the fingerprint", fileHash({ b: 1, a: [2, { d: 3, c: 4 }] }) === fileHash({ a: [2, { c: 4, d: 3 }], b: 1 }));
check("Canonical JSON has no spaces and sorted keys", canonicalJson({ b: 1, a: "x" }) === '{"a":"x","b":1}');

// --- The real thing -------------------------------------------------------
const r1 = fileWith([a], 1);
const b1 = await bundleOf(r1, a);
const ok1 = checkSigned(b1, { anchor: a.pub, fingerprint: fp });
check("A file signed by its co-signer key is accepted", ok1.ok, ok1.problems?.[0] ?? "");
check("…and gives back its declaration text", ok1.ok && ok1.declarationText === declarations[fp]);

// --- Fakes ----------------------------------------------------------------
refuses("A file signed by a stranger listing themselves as co-signer", checkSigned(await bundleOf(fileWith([thief], 2), thief), { anchor: a.pub }), "no handover leads");
refuses("A file changed after it was signed", checkSigned({ ...b1, file: { ...r1, max_commitment_fee: 0.04 } }, { anchor: a.pub }), "signature doesn't check");
refuses("A signature made for another revision", checkSigned({ ...b1, file: { ...r1, revision: 7 } }, { anchor: a.pub }), "signature doesn't check");
refuses("A file with no revision number", checkSigned(await bundleOf(fileWith([a], undefined), a), { anchor: a.pub }), "no revision number");
refuses("A bundle without its declaration text", checkSigned({ ...b1, declarations: {} }, { anchor: a.pub }), "declaration's text");
refuses("A bundle whose declaration text was altered", checkSigned({ ...b1, declarations: { ...declarations, [fp]: declarations[fp] + "extra\n" } }, { anchor: a.pub }), "declaration's text");
refuses("A different Crowdlock's file", checkSigned(b1, { anchor: a.pub, fingerprint: "0".repeat(64) }), "different Crowdlock");
refuses("A file that breaks the method's own rules", checkSigned(await bundleOf(fileWith([a], 1, { max_commitment_fee: 0.5 }), a), { anchor: a.pub }), "0.05");

// --- Handing over to a new key ------------------------------------------
const r2 = fileWith([a, b], 2);
const h_ab = await handover(a, b, 2);
const b2 = await bundleOf(r2, b, [h_ab]);
const ok2 = checkSigned(b2, { anchor: a.pub });
check("A new key, handed over to by the old one, is accepted", ok2.ok, ok2.problems?.[0] ?? "");
check("…and from the new key as anchor too", checkSigned(b2, { anchor: b.pub }).ok);
refuses("A new key with no handover from the old one", checkSigned(await bundleOf(r2, b, []), { anchor: a.pub }), "no handover leads");
refuses("The old key signing after it handed over", checkSigned(await bundleOf(fileWith([b, a], 3), a, [h_ab]), { anchor: a.pub }), "has since handed over");
refuses("A handover the old key never signed", checkSigned(await bundleOf(r2, b, [{ ...h_ab, signature: await sign(thief.priv, handoverLine(base.network, fp, a.pub, b.pub, 2)) }]), { anchor: a.pub }), "didn't sign it");
const b3 = await bundleOf(fileWith([a, b, c], 3), c, [h_ab, await handover(b, c, 3)]);
check("Two handovers in a row (a → b → c) are followed", checkSigned(b3, { anchor: a.pub }).ok);
refuses("An old key handing to two different keys (a fork)", checkSigned(await bundleOf(fileWith([a, thief], 2), thief, [h_ab, await handover(a, thief, 2)]), { anchor: a.pub }), "two different keys");
refuses("A handover dated after its file", checkSigned(await bundleOf(r2, b, [await handover(a, b, 5)]), { anchor: a.pub }), "dated after");

// --- Choosing between copies --------------------------------------------
const pick = chooseFile([b1, b2], { anchor: a.pub });
check("Of two genuine revisions, the higher is chosen", pick.ok && pick.chosen.revision === 2);
const keep = chooseFile([b1], { anchor: a.pub, current: b2 });
check("A phone never goes back to an older revision", keep.ok && keep.chosen.revision === 2 && keep.newer === false);
const twin = await bundleOf(fileWith([a, b], 2, { max_commitment_fee: 0.03 }), b, [h_ab]);
const clash = chooseFile([b2, twin], { anchor: a.pub });
check("Two different files with the same revision are refused, not chosen", !clash.ok && clash.conflict === true, clash.problems?.[0]?.slice(0, 50) ?? "");
const clash2 = chooseFile([twin], { anchor: a.pub, current: b2 });
check("…also when the phone already holds one of them", !clash2.ok && clash2.conflict === true);
const junk = chooseFile([b2, await bundleOf(fileWith([thief], 99), thief), { nonsense: true }], { anchor: a.pub });
check("Junk and fakes beside the real one are ignored", junk.ok && junk.chosen.revision === 2);
const none = chooseFile([await bundleOf(fileWith([thief], 99), thief)], { anchor: a.pub });
check("Only fakes found: nothing is chosen", !none.ok);

const higher = await bundleOf(fileWith([a, b], 3), b, [h_ab]);
const healed = chooseFile([twin, higher], { anchor: a.pub, current: b2 });
check("…until a higher revision settles it, on a phone holding one of them too", healed.ok && healed.chosen.revision === 3 && chooseFile([b2, twin, higher], { anchor: a.pub }).ok);

// --- A stolen retired key -------------------------------------------------
const alone = await bundleOf(fileWith([a], 99), a);           // it just signs on, as if it had never handed over
const h_at = await handover(a, thief, 2), forked = await bundleOf(fileWith([a, thief], 99), thief, [h_at]);
const longer = await bundleOf(fileWith([a, thief, c], 100), c, [h_at, await handover(thief, c, 3)]);
for (const [who, o] of [["an old link", { anchor: a.pub }], ["a phone still on the old rules", { anchor: a.pub, current: b1 }]]) {
  for (const list of [[b2, alone], [alone, b2]]) { const r = chooseFile(list, o); check(`It signs a higher revision: ignored once the handover is seen, from ${who}`, r.ok && r.chosen.signer === b.pub && r.chosen.revision === 2); }
  const r = chooseFile([b2, forked], o);
  check(`It hands over to the thief as well: neither is chosen, from ${who}`, !r.ok && r.conflict === true, r.problems?.[0]?.slice(0, 40));
  const l = chooseFile([forked, b2, longer], { ...o, linked: b.pub });
  check("…and the newest link settles it", l.ok && l.chosen.signer === b.pub);
  check("…also a link from before a later handover", (() => { const x = chooseFile([forked, b3, longer], { ...o, linked: b.pub }); return x.ok && x.chosen.signer === c.pub; })());
  check("…but not a link with the old key, or a key on neither side", [a.pub, newKey().pub].every((k) => !chooseFile([b2, forked], { ...o, linked: k }).ok));
}
const safe = chooseFile([alone, forked, longer], { anchor: a.pub, current: b2 });
check("A phone that has the new rules isn't stopped by any of it", safe.ok && safe.chosen.revision === 2);
check("Nor is a reader starting from the newest key", chooseFile([alone, forked, b2, longer], { anchor: b.pub }).chosen?.revision === 2);
check("A link's key never brings in rules by itself", !chooseFile([await bundleOf(fileWith([thief], 5), thief)], { anchor: a.pub, linked: thief.pub }).ok
  && chooseFile([b2, await bundleOf(fileWith([thief], 5), thief)], { anchor: a.pub, linked: thief.pub }).chosen?.signer === b.pub);

// --- On the relays ------------------------------------------------------
const ev = { ...fileEventTemplate(b2, 1765000000), id: "x", pubkey: "y", sig: "z" };
check("A signed file travels as its own kind, tagged with the fingerprint", ev.kind === FILE_KIND && ev.tags.some((t) => t[0] === "x" && t[1] === fp));
const back = bundleFromEvent(ev, fp);
check("…and reads back to a bundle that still checks", back !== null && checkSigned(back, { anchor: a.pub }).ok);
check("An event for another Crowdlock is ignored", bundleFromEvent(ev, "0".repeat(64)) === null);

console.log(failures ? `\n${failures} FAILED` : "\nAll passed.");
process.exit(failures ? 1 : 0);
