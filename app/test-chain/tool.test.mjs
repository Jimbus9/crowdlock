// The command-line tool (get/tool/crowdlock.mjs, as published), run the way a
// person runs it, against relays and an explorer that exist only in a file:
// a Crowdlock started, its rules changed, a proposal published and thirty
// commitments completed, with no app.
//
// Run: node tool.test.mjs   (needs no chain, no network)

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { Transaction, address as baddress, networks } from "bitcoinjs-lib";
import { newWords, newCosignerWords, cosignerKeyFromWords, accountFromWords, signStatement, signFileWith, lockFor, lockRecordFor, buildCommitment } from "../src/wallet/core.mjs";
import { rulesWithAttestorKey, rulesWithDestinations, destinationsOf } from "../src/crowdlocks.mjs";
import { fileEventTemplate, bundleFromEvent } from "../../method/js/rulebook.mjs";
import { recordEventTemplate } from "../../method/js/records.mjs";
import { membershipStatement } from "../../method/js/crowdlock.mjs";
import { nextDestination, attestationStatement, stampScript, commitmentEventTemplate } from "../../method/js/proposals.mjs";
import { declarationSkeleton } from "../src/start.mjs";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(76)} ${ok ? "" : detail}`); };
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const TOOL = here("../../get/tool/crowdlock.mjs"), dir = mkdtempSync(join(tmpdir(), "crowdlock-tool-"));
const NET = join(dir, "net.json"), STORE = join(dir, "store.json");
writeFileSync(NET, JSON.stringify({ events: [], txs: [] }));
const net = () => JSON.parse(readFileSync(NET, "utf8"));
const add = (events, txs = []) => { const s = net(); s.events.push(...events); s.txs.push(...txs); writeFileSync(NET, JSON.stringify(s)); };
let everything = "";
/** Run the tool, typing these lines. */
const run = (args, typed = [], env = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, ["--import", pathToFileURL(here("./fake-net.mjs")).href, TOOL, ...args], { cwd: dir, env: { ...process.env, CROWDLOCK_STORE: STORE, FAKE_NET: NET, ...env } });
  let out = "";
  p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  p.on("close", (code) => { everything += out; resolve({ code, out }); });
  p.stdin.end(typed.map((l) => `${l}\n`).join(""));
});
const post = (template) => finalizeEvent(template, generateSecretKey());
const now = Math.floor(Date.now() / 1000);

// --- Start -----------------------------------------------------------------
const words = newCosignerWords(), key = cosignerKeyFromWords(words).publicKey;
let r = await run([]);
check("With nothing after it, it says what it does", r.code === 0 && /start a new one/.test(r.out));
const answers = ["test", "The Pub Fund", "Buying the Red Lion so it stays a pub.", "THE RED LION DECLARATION", "red.txt"];
writeFileSync(join(dir, "red.txt"), declarationSkeleton("THE RED LION DECLARATION").replace(/\[Write it here[^\]]*\]/, "We are buying the Red Lion."));
r = await run(["start"], [...answers, words, "no"]);
check("Starting one: anything but yes at the end posts nothing", r.code === 1 && /Nothing was done/.test(r.out) && net().events.length === 0, r.out.slice(-300));
r = await run(["start"], answers.slice(0, 4).concat(""));
check("With no declaration it writes one to fill in", existsSync(join(dir, "declaration.txt")) && net().events.length === 0);
r = await run(["start"], [...answers, words, "yes"]);
const link = /https:\/\/crowdlock\.org\/open\/#\S+/.exec(r.out)?.[0];
check("Yes signs its rules, posts them and gives its link", r.code === 0 && !!link && net().events.length === 1 && link.endsWith(`k=${key}`), r.out.slice(-600));
const fp = /c=([0-9a-f]{64})/.exec(link)[1];
const newest = () => net().events.map((e) => bundleFromEvent(e, fp)).filter(Boolean).sort((a, b) => b.file.revision - a.file.revision)[0];

// Its first member, so there is a register, an attestor key and a destination:
// the parts that stay the app's.
const owner = accountFromWords(newWords(), "testnet4"), seller = accountFromWords(newWords(), "testnet4");
const first = newest();
const join_ = post(recordEventTemplate({ type: "join", address: owner.address, signature: signStatement(owner, membershipStatement(first.file, 1)) }, fp, now - 100));
const txTo = (script, value, n) => { const t = new Transaction(); t.version = 2; t.addInput(Buffer.alloc(32, 7), n); t.addOutput(script, BigInt(value)); return t; };
const withAttestor = rulesWithAttestorKey(first.file, owner.publicKey);
const { entry } = nextDestination(destinationsOf(withAttestor), { address: seller.address, text: "the seller" });
entry.attestations = [{ address: owner.address, signature: signStatement(owner, attestationStatement(entry)) }];
const stamp = txTo(Buffer.from(stampScript(entry), "hex"), 0, 1); entry.stamp = stamp.getId();
const list = destinationsOf(withAttestor);
const second = signFileWith({ file: rulesWithDestinations(withAttestor, { ...list, entries: [entry] }), previous: first, anchor: key, declarations: first.declarations, words });
add([join_, post(fileEventTemplate(second, now))], [{ hex: stamp.toHex(), confirmed: true }]);

// --- Show and rules ----------------------------------------------------------
r = await run(["show", link]);
check("Show reads it from the relays: its newest revision, its member, its destination", r.code === 0 && /Revision 2/.test(r.out) && /Members: 1\..*Destinations: 1/.test(r.out), r.out);
r = await run(["rules", link, "fee=3%", "gather=20"], ["yes", words]);
check("Rules: two changes, shown now and new, signed as the next revision", r.code === 0 && /now: 2%\s+new: 3%/.test(r.out) && newest().file.revision === 3 && newest().file.max_commitment_fee === 0.03 && newest().file.gathering_window_max_days === 20, r.out.slice(-400));
check("…with its destination still inside", newest().file.destinations.entries.length === 1);
r = await run(["rules", link, "fee=9%"], ["yes", words]);
check("A fee over 5% is refused, and nothing is signed", r.code === 1 && newest().file.revision === 3, r.out.slice(-200));
r = await run(["rules", link, "colour=red"], ["yes", words]);
check("So is a rule it doesn't know", r.code === 1 && /isn't a change this knows/.test(r.out));
r = await run(["rules", link, "fee=4%"], ["yes", newCosignerWords(), newCosignerWords(), newCosignerWords()]);
check("Somebody else's words sign nothing", r.code === 1 && /don't make this Crowdlock's co-signer key/.test(r.out) && newest().file.revision === 3);
r = await run(["rules", link, "fee=4%"], ["yes", words], { FAKE_OFFLINE: "1" });
check("With no relay answering it won't sign, in case there is a newer revision", r.code === 1 && /No relay gave its rules/.test(r.out) && newest().file.revision === 3, r.out.slice(-300));
r = await run(["rules", "https://thekopfund.org/crowdlocks/x.json", "fee=4%"]);
check("A link to a website's file is refused", r.code === 1 && /can't say what a Crowdlock's rules are/.test(r.out));
r = await run(["complete", link, ...words.split(" ")]);
check("Words put after the command are refused, and it says why", r.code === 1 && /Never put the words after the command/.test(r.out));

// --- Propose -------------------------------------------------------------------
const typed = ["1", "The freehold", "The whole pub, from its owner.", "1000", "GBP", "0.0170", "10", "5"];
r = await run(["propose", link], [...typed, "no"]);
check("A proposal is shown in full, and no means no", r.code === 1 && /Pays: the seller/.test(r.out) && /1000\.00 GBP/.test(r.out) && newest().file.revision === 3, r.out.slice(-500));
r = await run(["propose", link], [...typed, "yes", words]);
const p = newest().file.proposals?.proposals?.[0];
check("Yes signs it into the rules", r.code === 0 && newest().file.revision === 4 && p?.title === "The freehold" && p.destination === seller.address, r.out.slice(-400));

// --- Complete ----------------------------------------------------------------------
r = await run(["complete", link], ["yes", words]);
check("Short of its target there is nothing to complete", r.code === 1 && /nothing to complete/.test(r.out));
const crowdlock = newest().file, events = [], txs = [];
for (let i = 0; i < 30; i++) {
  const lock = lockFor({ account: owner, cosignerPubkey: key, locktime: now + 300 * 86400 + i });
  const fund = txTo(baddress.toOutputScript(lock.address, networks.testnet), 60000, 100 + i);
  events.push(post(recordEventTemplate(lockRecordFor(owner, crowdlock, { address: lock.address, cosigner_pubkey: key, locktime: lock.locktime }), fp, now)));
  const { record } = await buildCommitment({ account: owner, chain: { txHex: async () => fund.toHex() }, lock, coin: { txid: fund.getId(), vout: 0, value: 60000 }, proposalHash: p.hash, destination: p.destination, amount: "all", feeRate: 2, maxFee: 0.03 });
  events.push(post(commitmentEventTemplate({ type: "commitment", proposal: p.hash, record }, fp, Math.floor(Date.parse(p.opens) / 1000) + 1 + i)));
  txs.push({ hex: fund.toHex(), confirmed: true });
}
add(events, txs);
const paid = () => net().txs.filter((t) => { try { const x = Transaction.fromHex(t.hex); return x.ins[0].witness.length === 4 && baddress.fromOutputScript(x.outs[0].script, networks.testnet) === seller.address; } catch { return false; } }).length;
await new Promise((ok) => setTimeout(ok, 1100));
r = await run(["complete", link], ["no"]);
check("The plan is shown first, and no sends nothing", r.code === 1 && /To complete: 2[89]|To complete: 30/.test(r.out) && paid() === 0, r.out.slice(-600));
r = await run(["complete", link], ["yes", words], { FAKE_FLOOR: "500" });
check("When the network takes only higher fees than they pay, it says so before anything is sent", r.code === 1 && /lower fee than the network takes today/.test(r.out) && paid() === 0, r.out.slice(-400));
r = await run(["complete", link, "--batch", "10", "--pause", "0"], ["yes", words]);
const sent = Number(/sent all (\d+)/.exec(r.out)?.[1]);
check("Yes completes them and sends every one, past the 25 a phone sends at once", r.code === 0 && sent > 25 && paid() === sent, `${sent} ${paid()} ${r.out.slice(-500)}`);
check("…and tells the relays of each", net().events.filter((e) => e.content.includes('"completed"')).length === sent);
r = await run(["complete", link], ["yes", words]);
check("Run again, there is nothing left to pay", r.code === 1 && /nothing to complete/.test(r.out) && paid() === sent, r.out.slice(-300));

// --- The words ------------------------------------------------------------------------
const run3 = (t) => { const w = words.split(" "); return w.slice(0, 10).some((_, i) => t.includes(w.slice(i, i + 3).join(" "))); };
check("The words are never printed, kept or posted", !run3(everything) && !run3(readFileSync(STORE, "utf8")) && !run3(readFileSync(NET, "utf8")));

console.log("-".repeat(84));
console.log(failures === 0 ? "A Crowdlock can be run from a computer, without the app." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
