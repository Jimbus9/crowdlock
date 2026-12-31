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
import { fileEventTemplate, bundleFromEvent } from "../../method/js/rulebook.mjs";
import { recordEventTemplate } from "../../method/js/records.mjs";
import { membershipStatement } from "../../method/js/crowdlock.mjs";
import { commitmentEventTemplate } from "../../method/js/proposals.mjs";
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
check("With nothing after it, it says what it does", r.code === 0 && /For members[\s\S]*For founders/.test(r.out));
const answers = ["test", "The Pub Fund", "Buying the Red Lion so it stays a pub.", "THE RED LION DECLARATION", "red.txt"];
writeFileSync(join(dir, "red.txt"), declarationSkeleton("THE RED LION DECLARATION").replace(/\[Write it here[^\]]*\]/, "We are buying the Red Lion."));
r = await run(["start"], [...answers, words, "no"]);
check("Starting one: anything but yes at the end posts nothing", r.code === 1 && /Nothing was done/.test(r.out) && net().events.length === 0, r.out.slice(-300));
r = await run(["start"], answers.slice(0, 4).concat(""));
check("With no declaration it writes one to fill in", existsSync(join(dir, "declaration.txt")) && net().events.length === 0);
r = await run(["start"], [...answers, words, "yes"]);
const link = /https:\/\/crowdlock\.org\/open\/#\S+/.exec(r.out)?.[0];
check("Yes signs its rules, posts them and gives its link", r.code === 0 && !!link && net().events.length === 1 && link.includes(`&k=${key}&o=xpub`), r.out.slice(-600));
const fp = /c=([0-9a-f]{64})/.exec(link)[1];
const newest = () => net().events.map((e) => bundleFromEvent(e, fp)).filter(Boolean).sort((a, b) => b.file.revision - a.file.revision)[0];

const revision = () => newest().file.revision;
const confirm = () => { const n = net(); for (const t of n.txs) t.confirmed = true; writeFileSync(NET, JSON.stringify(n)); };
const txTo = (script, value, n) => { const t = new Transaction(); t.version = 2; t.addInput(Buffer.alloc(32, 7), n); t.addOutput(script, BigInt(value)); return t; };
let salt = 1000;
const fund = (address, value) => { const t = txTo(baddress.toOutputScript(address, networks.testnet), value, ++salt); add([], [{ hex: t.toHex(), confirmed: true }]); return t; };

// --- Join ----------------------------------------------------------------------
const ownerWords = newWords(), secondWords = newWords(), owner = accountFromWords(ownerWords, "testnet4"), second = accountFromWords(secondWords, "testnet4"), seller = accountFromWords(newWords(), "testnet4");
const statement = membershipStatement(newest().file, 1);
r = await run(["show", link]);
check("A Crowdlock nobody has joined yet opens, so somebody can be first", r.code === 0 && /Members: 0/.test(r.out), r.out.slice(-300));
r = await run(["read", link]);
check("Read prints the declaration and what a member signs", r.code === 0 && r.out.includes(statement) && /We are buying the Red Lion/.test(r.out));
r = await run(["join", link], [ownerWords, "yes"]);
check("Joining with a wallet's words", r.code === 0 && /Joined/.test(r.out), r.out.slice(-300));
r = await run(["join", link], ["", second.address, signStatement(owner, statement), "yes"]);
check("A signature from the wrong wallet is refused, and nothing is posted", r.code === 1 && /doesn't check/.test(r.out) && net().events.length === 2, r.out.slice(-300));
r = await run(["join", link], ["", second.address, signStatement(second, statement), "yes"]);
check("Joining with another wallet: its address and signature, no words", r.code === 0 && /Joined/.test(r.out) && net().events.length === 3, r.out.slice(-300));
r = await run(["join", link], [ownerWords, "yes"]);
check("Joining twice is refused", r.code === 1 && /already joined/.test(r.out));

// --- A destination ------------------------------------------------
r = await run(["destination", link], [seller.address, "the seller", newCosignerWords(), newCosignerWords(), newCosignerWords()]);
check("Only the co-signer key can approve a destination", r.code === 1 && /don't make this Crowdlock's co-signer key/.test(r.out) && revision() === 1);
fund(owner.address, 50000);
r = await run(["destination", link], [seller.address, "the seller", words, ownerWords, "no"]);
check("A destination is shown first, and no spends nothing", r.code === 1 && /the seller/.test(r.out) && net().txs.length === 1, r.out.slice(-300));
const other = "https://other.example/api";
r = await run(["destination", link, "--explorer", other], [seller.address, "the seller", words, ownerWords, "no"], { FAKE_EXPLORER: other });
check("With --explorer, a destination's stamp is prepared from that explorer", r.code === 1 && /The stamp's network fee/.test(r.out) && net().txs.length === 1, r.out.slice(-300));
r = await run(["destination", link], [seller.address, "the seller", words, ownerWords, "yes"]);
check("Yes approves it, stamps it on the chain and signs it in", r.code === 0 && revision() === 2 && newest().file.destinations?.entries?.length === 1 && net().txs.length === 2, r.out.slice(-500));
confirm();

// --- Show and rules ----------------------------------------------------------
r = await run(["show", link]);
check("Show reads it from the relays: its newest revision, its members, its destination", r.code === 0 && /Revision 2/.test(r.out) && /Members: 2\..*Destinations: 1/.test(r.out), r.out);
r = await run(["rules", link, "fee=3%", "gather=20"], ["yes", words]);
check("Rules: two changes, shown now and new, signed as the next revision", r.code === 0 && /now: 2%\s+new: 3%/.test(r.out) && revision() === 3 && newest().file.max_commitment_fee === 0.03 && newest().file.gathering_window_max_days === 20, r.out.slice(-400));
check("…with its destination still inside", newest().file.destinations.entries.length === 1);
r = await run(["rules", link, "fee=9%"], ["yes", words]);
check("A fee over 5% is refused, and nothing is signed", r.code === 1 && revision() === 3, r.out.slice(-200));
r = await run(["rules", link, "colour=red"], ["yes", words]);
check("So is a rule it doesn't know", r.code === 1 && /isn't a change this knows/.test(r.out));
r = await run(["rules", link, "fee=4%"], ["yes", newCosignerWords(), newCosignerWords(), newCosignerWords()]);
check("Somebody else's words sign nothing", r.code === 1 && /don't make this Crowdlock's co-signer key/.test(r.out) && revision() === 3);
r = await run(["rules", link, "fee=4%"], ["yes", words], { FAKE_OFFLINE: "1" });
check("With no relay answering it won't sign, in case there is a newer revision", r.code === 1 && /No relay gave its rules/.test(r.out) && revision() === 3, r.out.slice(-300));
r = await run(["rules", "https://thekopfund.org/crowdlocks/x.json", "fee=4%"]);
check("A link to a website's file is refused", r.code === 1 && /can't say what a Crowdlock's rules are/.test(r.out));
r = await run(["complete", link, ...words.split(" ")]);
check("Words put after the command are refused, and it says why", r.code === 1 && /Never put the words after the command/.test(r.out));

// --- Propose -------------------------------------------------------------------
const typed = ["1", "The freehold", "The whole pub, from its owner.", "0.0170", "10", "5"];
r = await run(["propose", link], [...typed, "no"]);
check("A proposal is shown in full, and no means no", r.code === 1 && /Pays: the seller/.test(r.out) && /Target: 0\.01700000 BTC/.test(r.out) && revision() === 3, r.out.slice(-500));
r = await run(["propose", link], [...typed, "yes", words]);
const p = newest().file.proposals?.proposals?.[0];
check("Yes signs it into the rules", r.code === 0 && revision() === 4 && p?.title === "The freehold" && p.destination === seller.address, r.out.slice(-400));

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

// --- Lock ------------------------------------------------------------------------
const kinds = (type) => net().events.map((e) => { try { return JSON.parse(e.content); } catch { return {}; } }).filter((x) => x.type === type);
const holds = (address) => net().txs.map((t) => Transaction.fromHex(t.hex)).flatMap((t) => t.outs).filter((o) => { try { return baddress.fromOutputScript(o.script, networks.testnet) === address; } catch { return false; } }).reduce((n, o) => n + Number(o.value), 0);
fund(second.address, 900000);
const longest = String(crowdlock.lock_lengths_years.length);
r = await run(["lock", link], [longest, newWords()]);
check("A wallet that hasn't joined can't lock", r.code === 1 && /hasn't joined/.test(r.out), r.out.slice(-300));
r = await run(["lock", link], [longest, secondWords, "0.00005"]);
check("Less than the smallest that counts is refused", r.code === 1 && /wouldn't count/.test(r.out), r.out.slice(-300));
{
  const third = newWords(), wallet = accountFromWords(third, "testnet4");
  r = await run(["join", link], [third, "yes"]);
  add([], [{ hex: txTo(baddress.toOutputScript(wallet.address, networks.testnet), 70000, ++salt).toHex(), confirmed: false }]);
  r = await run(["lock", link], [longest, third]);
  check("Bitcoin sent but not confirmed yet is said to be on its way", r.code === 1 && /Another 0\.00070000 BTC is on its way/.test(r.out), r.out.slice(-300));
}
const before = kinds("lock").length;
r = await run(["lock", link], [longest, secondWords, "0.004", "no"]);
check("A lock is shown first, and no locks nothing", r.code === 1 && /Network fee/.test(r.out) && kinds("lock").length === before, r.out.slice(-300));
r = await run(["lock", link], [longest, secondWords, "0.004", "yes"]);
const locked = kinds("lock").at(-1);
check("Locking with a wallet's words pays the lock and posts its record, signed", r.code === 0 && locked.owner_pubkey === second.publicKey && !!locked.owner_signature && holds(locked.address) === 400000, r.out.slice(-400));
check("…and this computer keeps its terms", JSON.parse(readFileSync(STORE, "utf8")).locks?.some((l) => l.address === locked.address));
confirm();
{
  // With another wallet: what to sign and what to pay, no words.
  const { planLock } = await import("../../method/js/lockplan.mjs"), { lockLine } = await import("../../method/js/lockrecord.mjs");
  const middle = crowdlock.lock_lengths_years.at(-1);
  const plan = planLock({ crowdlock, register: { members: [{ n: 1, address: owner.address, signature: signStatement(owner, statement) }], locks: [] }, member: owner.address, years: middle, now });
  const line = lockLine(fp, { address: plan.address, owner_pubkey: owner.publicKey, cosigner_pubkey: key, locktime: plan.locktime });
  r = await run(["lock", link], [longest, "", owner.address, signStatement(second, line), "yes"]);
  check("With another wallet, a signature that doesn't check stops it", r.code === 1 && /doesn't check/.test(r.out), r.out.slice(-300));
  r = await run(["lock", link], [longest, "", owner.address, signStatement(owner, line), "yes"]);
  check("With another wallet, it gives the address to pay once the record is posted", r.code === 0 && r.out.includes(plan.address) && kinds("lock").at(-1).address === plan.address && !!kinds("lock").at(-1).owner_signature, r.out.slice(-500));
}
r = await run(["record", link], [secondWords]);
check("Every lock's record already signed: nothing to post again", r.code === 1 && /already has a signed record/.test(r.out), r.out.slice(-300));

// --- Change the co-signer key, then a purchase from locks naming both ---------------
const nextWords = newCosignerWords(), next = cosignerKeyFromWords(nextWords);
r = await run(["cosigner", link], [next.xpub, "yes", words, words, words, words]);
check("Changing the co-signer key needs the new key's words too", r.code === 1 && newest().file.cosigner_keys.length === 1, r.out.slice(-300));
r = await run(["cosigner", link], [next.xpub, "yes", words, nextWords]);
check("With both, the old key hands over and is recorded as retired", r.code === 0 && newest().file.cosigner_keys.at(-1) === next.publicKey && Number.isInteger(newest().file.cosigner_retired?.[key]), r.out.slice(-400));
r = await run(["lock", link], [longest, secondWords, "0.004", "yes"]);
check("A new lock names the new key", r.code === 0 && kinds("lock").at(-1).cosigner_pubkey === next.publicKey, r.out.slice(-300));
confirm();
r = await run(["propose", link], ["1", "The garden", "The garden behind the pub.", "0.0075", "10", "5", "yes", nextWords]);
check("The new key signs a proposal", r.code === 0 && newest().file.proposals.proposals.length === 2, r.out.slice(-400));
r = await run(["commit", link], ["2", ownerWords, "", "no"]);
check("A commitment is shown first, and no posts nothing", r.code === 1 && !kinds("commitment").some((x) => x.proposal === newest().file.proposals.proposals[1].hash), r.out.slice(-400));
r = await run(["commit", link], ["2", secondWords, "1", "", "yes"]);
check("A member commits a lock", r.code === 0 && /Committed/.test(r.out), r.out.slice(-600));
r = await run(["commit", link], ["2", secondWords, "", "yes"]);
check("…and another, the first no longer offered", r.code === 0 && /Committed/.test(r.out), r.out.slice(-600));
r = await run(["commit", link], ["2", secondWords]);
check("…and then there is nothing left to commit", r.code === 1 && /already committed/.test(r.out), r.out.slice(-300));
r = await run(["complete", link], ["yes", "no"]);
check("Without one key's words, the target isn't reached and nothing is sent", r.code === 1 && /need.* the other key/.test(r.out), r.out.slice(-400));
const paidBefore = paid();
r = await run(["complete", link, "--pause", "0"], ["yes", "yes", "yes", words, nextWords, words]);
check("A purchase from locks naming two co-signer keys is completed, with both keys' words", r.code === 0 && paid() === paidBefore + 2, r.out.slice(-600));
confirm();

// --- Take it home --------------------------------------------------------------------
{
  const co = next.publicKey, past = Math.ceil(now / 86400) * 86400 - 5 * 86400;
  const l = lockFor({ account: second, cosignerPubkey: co, locktime: past }), to = accountFromWords(newWords(), "testnet4").address;
  fund(l.address, 250000);
  r = await run(["home", link], [secondWords, l.address, to, "no"]);
  check("A lock nobody posted is found from its address alone, its date worked out", r.code === 1 && /0\.00250000 BTC can come home/.test(r.out) && holds(to) === 0, r.out.slice(-500));
  r = await run(["home", link], ["test", secondWords, l.address, co, to, "no"], { FAKE_OFFLINE: "1", CROWDLOCK_STORE: join(dir, "empty.json") });
  check("With no relay answering, and a link naming an older co-signer key, it asks for the key the lock names", r.code === 1 && /another co-signer key/.test(r.out) && /0\.00250000 BTC can come home/.test(r.out), r.out.slice(-500));
  r = await run(["home", `https://crowdlock.org/open/#c=${fp}&k=${co}`], ["test", secondWords, l.address, to, "yes"], { FAKE_OFFLINE: "1", CROWDLOCK_STORE: join(dir, "empty2.json") });
  check("RELAYS GONE: words, the lock's address and the link are enough to bring it home", r.code === 0 && holds(to) > 240000, r.out.slice(-600));
  // One this wallet paid for itself: found from its payment, with no address.
  const l2 = lockFor({ account: second, cosignerPubkey: co, locktime: past - 86400 }), to2 = accountFromWords(newWords(), "testnet4").address;
  const from = Transaction.fromHex(net().txs.find((x) => Transaction.fromHex(x.hex).outs.some((o) => { try { return baddress.fromOutputScript(o.script, networks.testnet) === second.address; } catch { return false; } }))?.hex ?? (fund(second.address, 400000), net().txs.at(-1).hex));
  const pay = new Transaction(); pay.version = 2;
  pay.addInput(Buffer.from(from.getId(), "hex").reverse(), from.outs.findIndex((o) => { try { return baddress.fromOutputScript(o.script, networks.testnet) === second.address; } catch { return false; } }));
  pay.addOutput(baddress.toOutputScript(l2.address, networks.testnet), 260000n);
  add([], [{ hex: pay.toHex(), confirmed: true, time: past - 5 * 86400 }]);
  r = await run(["home", `https://crowdlock.org/open/#c=${fp}&k=${key}&o=${co}`], ["test", secondWords, to2, "yes"], { FAKE_OFFLINE: "1", CROWDLOCK_STORE: join(dir, "empty3.json") });
  check("RELAYS GONE, AND NO ADDRESS: words and the full link are enough", r.code === 0 && holds(to2) > 250000, r.out.slice(-600));
  r = await run(["home", link], [secondWords, "", ""]);
  check("Locks still shut are listed with their dates, and can't be opened", r.code === 1, r.out.slice(-400));
}

// --- A new version, and a proposal that fell short --------------------------------------
writeFileSync(join(dir, "v2.txt"), newest().declarations[fp].replace("We are buying the Red Lion.", "We are buying the Red Lion and its garden."));
r = await run(["version", link, "v2.txt"], ["The garden came up for sale too.", "yes", nextWords]);
check("A new version of the declaration is published, with what changes shown", r.code === 0 && /\+ .*and its garden/.test(r.out) && newest().file.declaration_versions?.length === 1, r.out.slice(-500));
r = await run(["read", link]);
check("…and it is what a new member reads and signs", /and its garden/.test(r.out) && /v2 \(sha256:/.test(r.out), r.out.slice(-300));
r = await run(["join", link], [secondWords, "yes"]);
check("A member signs the new version with the same command", r.code === 0 && kinds("join").length === 4, r.out.slice(-300));
r = await run(["dead", link], ["yes", nextWords]);
check("Nothing has fallen short, so nothing can be declared dead", r.code === 1 && /nothing to declare dead/.test(r.out), r.out.slice(-300));
{
  const { draftProposal } = await import("../src/cosigning.mjs"), { rulesWithProposal } = await import("../src/crowdlocks.mjs");
  const old = draftProposal(newest().file, { title: "The car park", text: "Behind the pub.", destination: seller.address, target: "0.5", gatherDays: "2", settleDays: "1" }, Date.now() - 9 * 86400000);
  const was = newest(), b = signFileWith({ file: rulesWithProposal(was.file, old.p), previous: was, anchor: key, declarations: was.declarations, words: nextWords });
  add([post(fileEventTemplate(b, Math.floor(Date.now() / 1000)))]);
  r = await run(["dead", link, "--explorer", "nonsense"], ["no"]);
  check("Declaring one dead uses the explorer it was given, so a wrong one stops it", r.code === 1 && /no block explorer/.test(r.out), r.out.slice(-300));
  r = await run(["dead", link], ["yes", words, nextWords]);
  check("One that fell short is, and only the newest key can say so", r.code === 0 && /Those words don't make/.test(r.out) && kinds("notice").length === 1, r.out.slice(-400));
  r = await run(["show", link]);
  check("Show then says it, with the total and the co-signer's record", /The car park: declared dead/.test(r.out) && /Locked: [\d.]+ BTC in/.test(r.out) && /Released early by the co-signer: none/.test(r.out), r.out.slice(-700));
}

// --- Cancel ---------------------------------------------------------------------------
{
  r = await run(["cancel", link], ["1"]);
  check("A purchase already sent can't be cancelled", r.code === 1 && /already been sent/.test(r.out), r.out.slice(-300));
  const barn = accountFromWords(newWords(), "testnet4");
  fund(owner.address, 90000);
  r = await run(["destination", link], [barn.address, "the barn's owner", nextWords, ownerWords, "yes"]);
  confirm();
  r = await run(["propose", link], ["2", "The barn", "The barn next door.", "0.5", "10", "5", "yes", nextWords]);
  check("A second seller, and a proposal paying them", r.code === 0 && newest().file.proposals.proposals.at(-1).title === "The barn", r.out.slice(-400));
  const open = newest().file.proposals.proposals.filter((x) => Date.parse(x.settles_by) > Date.now()), at = String(open.findIndex((x) => x.title === "The barn") + 1), before = revision();
  r = await run(["cancel", link], [at, nextWords, "no"]);
  check("Cancelling says what it stops, and no does nothing", r.code === 1 && /This stops: The barn/.test(r.out) && /can't undo the signatures/.test(r.out) && revision() === before, r.out.slice(-400));
  r = await run(["cancel", link], [at, nextWords, "yes"]);
  check("Yes withdraws the seller's address in the signed rules, with nothing paid on the chain", r.code === 0 && revision() === before + 1 && newest().file.destinations.entries.at(-1).op === "revoke" && !newest().file.destinations.entries.at(-1).stamp, r.out.slice(-400));
  r = await run(["show", link]);
  check("Show then says it is cancelled", /The barn: cancelled by the co-signer/.test(r.out), r.out.slice(-500));
}

// --- Make a key: the one job that shows words. Kept out of what is searched below ---------
{
  const kept = everything;
  r = await run(["key"], ["yes", "", newCosignerWords()]);
  check("Making a key: words typed back wrongly are caught", r.code === 1 && /aren't the words that were shown/.test(r.out) && (r.out.match(/^ +\d+\. [a-z]+$/gm) ?? []).length === 12, r.out.slice(-200));
  everything = kept;
}

// --- The words ------------------------------------------------------------------------
const run3 = (t) => [words, ownerWords, secondWords, nextWords].some((x) => { const w = x.split(" "); return w.slice(0, 10).some((_, i) => t.includes(w.slice(i, i + 3).join(" "))); });
check("The words are never printed, kept or posted", !run3(everything) && !run3(readFileSync(STORE, "utf8")) && !run3(readFileSync(NET, "utf8")));

console.log("-".repeat(84));
console.log(failures === 0 ? "A Crowdlock can be run from a computer, without the app." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
