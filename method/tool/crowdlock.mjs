#!/usr/bin/env node
// Everything the Crowdlock app does, from a computer: a member's jobs
// (member.mjs), and a founder's and co-signer's (founder.mjs and here).
//
// It is the app's own code with questions in a terminal in place of screens:
// the wallet module (app/src/wallet), the loader (app/src/crowdlocks.mjs) and
// the co-signer's jobs (app/src/cosigning.mjs). Nothing here handles a key,
// signs or builds a transaction itself.
//
// Backup words, a wallet's or a co-signer key's, are asked for when they are
// needed, not shown as they are typed, and never saved, printed or sent
// anywhere. (Only making a new co-signer key shows words: the new key's, once.)
// They are never taken from the command line, where a computer keeps a history.
//
// Published as one file, get/tool/crowdlock.mjs, built by build.mjs.

import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { useWebSocketImplementation } from "nostr-tools/relay";
import { buildCrowdlock, declarationSkeleton } from "../../app/src/start.mjs";
import { loadCrowdlock, connectSignedFiles, signedTargetOf, fileUrlFromOpenLink, signedLinksFor, idFor, rulesWithSettings, rulesWithProposal, committedTotal, coSignerRecord, ANCHORS, DEFAULT_RELAYS } from "../../app/src/crowdlocks.mjs";
import { cosignerKeyFromWords, signFileWith, tidyWords, wordsAreValid } from "../../app/src/wallet/core.mjs";
import { esploraChain, EXPLORERS, BACKUP_EXPLORERS } from "../../app/src/wallet/esplora.mjs";
import { fetchSignedFiles, fetchRecords, repostRecords, postSignedFile } from "../../app/src/relays.mjs";
import { draftProposal, usableDestinations, pileOf, settleProposal, parseBtc } from "../../app/src/cosigning.mjs";
import { planFor } from "../js/pile.mjs";
import { stampsFor, phaseOf, cancellationOf } from "../js/proposals.mjs";
import { signerOf } from "../js/rulebook.mjs";
import * as member from "./member.mjs";
import * as founder from "./founder.mjs";
import { bigPurchases, bigRecords, bigFolder } from "./big.mjs";
import { startCores, isCore } from "./cores.mjs";
import { SETTINGS as NODE_SETTINGS } from "./node.mjs";

const HELP = `crowdlock: use or run a Crowdlock from a computer, without the app

For everybody
  show <link>                  its rules, total and proposals
  read <link>                  its declaration

For members
  join <link>                  sign the declaration, or a new version of it
  lock <link>                  lock bitcoin
  commit <link>                commit a lock to a proposal
  home <link>                  take a lock home once its date has passed
  record <link>                sign and post your locks' records again

For founders and co-signers
  key                          make a co-signer key
  start                        start a Crowdlock
  rules <link> [changes]       change its rules
  destination <link>           add an address a purchase may pay
  propose <link>               publish a proposal
  complete <link>              complete a funded proposal and send every payment
  cancel <link>                cancel an open purchase, before anything is sent
  dead <link>                  declare a proposal that fell short dead
  count <link> --node          add up a very large Crowdlock (2,000 members or locks) and sign it, for phones
  cosigner <link>              change the co-signer key
  version <link> <file>        publish a new version of the declaration

Type "node crowdlock.mjs" before each. <link> is the Crowdlock's own link, as its
Share page gives it. Put it in quotes.

Changes to its rules, as many as you like:
  fee=2%  minimum=0.002  lengths=1,3  gather=28  settle=14  wait=7
  name="…"  about="…"  relays=wss://one,wss://two  spares=wss://three

Options:
  --explorer <address>   ask another block explorer (https://…/api)
  --batch <n>            complete: payments sent at a time (25)
  --pause <seconds>      complete: wait between batches (15)
  --node                 complete, count, cancel, dead: ask Bitcoin Core on this computer, for any size
  --node <address>       the same, for a node elsewhere: http://name:password@address:port,
                         or the folder Bitcoin Core keeps its files in
  --per-hour <n>         with --node: payments sent an hour (spread over half the settling time)

A purchase of more than a few hundred commitments needs --node. Bitcoin Core
(bitcoincore.org), version 25 or newer, needs these lines in its settings file
before the proposal opens:
${NODE_SETTINGS.split("\n").map((l) => `  ${l}`).join("\n")}
Run it once a day while a purchase gathers: it keeps its own copy of every
commitment, in case relays drop them.

Each job shows what it is about to do and asks before it does it. Backup words
are asked for when they are needed and never saved. Joining and locking also
work with another wallet, without its words. What this keeps is public: the
newest signed rules it has seen, and the terms of locks it made, in
${join(homedir(), ".crowdlock.json")}.`;

// ---- Talking -----------------------------------------------------------------

class Stop extends Error {}
const say = (...x) => console.log(...x);
const btc = (sats) => `${(Number(sats) / 1e8).toFixed(8)} BTC`;
const day = (iso) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

let lines = null, hidden = false;
const waiting = [], ready = [];
/** One line from the person. While `hidden`, what they type isn't shown. */
function ask(question, { secret = false } = {}) {
  if (!lines) {
    lines = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY === true, historySize: 0 });
    const write = lines._writeToOutput?.bind(lines);
    if (write) lines._writeToOutput = (s) => { if (!hidden) write(s); };
    lines.on("line", (l) => (waiting.length ? waiting.shift()(l) : ready.push(l)));
    lines.on("close", () => { for (const f of waiting.splice(0)) f(null); ready.push(null); });
  }
  process.stdout.write(`${question} `);
  hidden = secret;
  return new Promise((resolve) => (ready.length ? resolve(ready.shift()) : waiting.push(resolve))).then((l) => {
    hidden = false;
    if (secret || !process.stdin.isTTY) process.stdout.write("\n");
    if (l === null) throw new Stop("Stopped: nothing more was typed, so nothing was done.");
    return l.trim();
  });
}
async function yes(question) {
  if ((await ask(`${question}\nType yes to go ahead:`)).toLowerCase() !== "yes") throw new Stop("Nothing was done.");
}
/** The words of one of these keys, checked before they are used. */
async function wordsFor(keys, what = "The co-signer key's 12 words", { blank = false } = {}) {
  for (let go = 0; go < 3; go++) {
    const words = tidyWords(await ask(`${what} (they won't show as you type):`, { secret: true }));
    if (blank && !words) return null;
    if (!wordsAreValid(words)) { say("Those aren't valid backup words. Check the spelling and the order."); continue; }
    if (keys && !keys.includes(cosignerKeyFromWords(words).publicKey)) { say(`Those words don't make this Crowdlock's co-signer key${keys.length === 1 ? `, ${keys[0]}` : ""}.`); continue; }
    return words;
  }
  throw new Stop("Nothing was done.");
}

// ---- What it keeps: public things only -----------------------------------------

const STORE = process.env.CROWDLOCK_STORE || join(homedir(), ".crowdlock.json");
function store() {
  if (!existsSync(STORE)) return { files: {}, anchors: {}, links: {}, registers: {} };
  try { const s = JSON.parse(readFileSync(STORE, "utf8")); return { ...s, files: s.files ?? {}, anchors: s.anchors ?? {}, links: s.links ?? {}, registers: s.registers ?? {} }; }
  catch { throw new Stop(`${STORE} can't be read. It holds the newest rules this computer has seen and the terms of locks made on it, and nothing secret. Move it aside, don't delete it, and try again.`); }
}
function keep(change) {
  const s = store(); change(s);
  writeFileSync(`${STORE}.new`, JSON.stringify(s)); renameSync(`${STORE}.new`, STORE);
}

// ---- The network -----------------------------------------------------------------

// Node's own WebSocket reports a failed connection again when it is closed for
// having failed, without end. This says it once.
function calmWebSocket() {
  const Real = globalThis.WebSocket;
  if (!Real) throw new Stop("This needs Node 22 or newer (nodejs.org).");
  return class extends Real {
    #over = false;
    close(...a) { if (this.#over || this.readyState >= 2) return; this.#over = true; try { super.close(...a); } catch {} }
  };
}

let seenOnRelays = 0, cores = null;
function connect(options) {
  useWebSocketImplementation(calmWebSocket());
  connectSignedFiles({
    load: async (fp) => store().files[fp] ?? null,
    save: async (fp, _url, bundle) => keep((s) => { s.files[fp] = bundle; }),
    loadAnchor: async (fp) => store().anchors[fp] ?? null,
    loadNewestLink: async (fp) => store().links[fp] ?? null,
    fingerprintFor: async () => null,
    fetch: async (fp, relays) => { const got = await fetchSignedFiles(fp, relays, 10000); seenOnRelays = got.length; return got; },
    records: fetchRecords,
    repost: repostRecords, postFile: postSignedFile,
    loadRegister: async (fp) => store().registers[fp] ?? null,
    saveRegister: async (fp, r) => keep((s) => { s.registers[fp] = r; }),
    lastRepost: async () => Math.floor(Date.now() / 1000), // phones keep records alive; this doesn't need to
    setLastRepost: async () => {},
    ...(options.node === null ? {} : bigRecords(kit, cores = startCores(new URL(import.meta.url)), (fp) => store().files[fp]?.file)),
  });
}
function chainFor(network, options) {
  const api = options.explorer ?? EXPLORERS[network];
  if (!/^https?:\/\//.test(api ?? "")) throw new Stop(`There is no block explorer for ${network}. Name one with --explorer.`);
  return esploraChain(api, undefined, undefined, { minFee: network === "mainnet" ? 1 : 5, backup: options.explorer ? "" : BACKUP_EXPLORERS[api] ?? "" });
}
async function open(link) {
  if (!link) throw new Stop("Say which Crowdlock: paste its own link after the command, in quotes.");
  const t = signedTargetOf(link);
  if (t) keep((s) => { s.anchors[t.fingerprint] ??= t.key; s.links[t.fingerprint] = t.key; });
  const url = fileUrlFromOpenLink(link) ?? link;
  say("Reading it from the relays…");
  const load = () => loadCrowdlock(url);
  const c = await load();
  if (!c.ok) throw new Stop(`It couldn't be opened: ${c.problems[0]}`);
  return { c, load };
}

/**
 * Sign the next revision of a Crowdlock's rules and post it. If the change makes
 * another key the newest co-signer key, the present one hands over first, so both
 * keys' words are asked for. `before` runs once everything has been agreed and
 * the words are in hand, just before signing. `words`: the present key's, if the
 * job has already asked for them.
 */
async function signInto(c, makeRules, describe, { declarations = {}, before = async () => {}, words: inHand = null } = {}) {
  const fp = c.crowdlock.declaration.sha256;
  const previous = store().files[fp];
  if (!previous || previous.file.revision !== c.signed.revision) throw new Stop("This computer doesn't hold its newest signed rules. Try again.");
  // Two different revisions with one number would lock everybody out, so
  // nothing is signed from this computer's own copy alone.
  if (!seenOnRelays) throw new Stop("No relay gave its rules just now, so a newer revision might exist. Nothing was signed. Try again on a better connection.");
  const rules = makeRules(previous.file);
  const signer = signerOf(previous.file);
  describe();
  say(`\nIt becomes revision ${previous.file.revision + 1}. If you have changed its rules anywhere else in the last few minutes, stop and run this again.`);
  await yes("Sign it and post it for everybody?");
  const next = signerOf(rules), handing = next !== signer;
  const oldWords = inHand ?? await wordsFor([signer], handing ? "The present co-signer key's words" : undefined);
  const words = handing ? await wordsFor([next], "The new co-signer key's words") : oldWords;
  const make = () => signFileWith({ file: rules, previous, anchor: ANCHORS[fp] ?? store().anchors[fp] ?? signer, declarations: { ...previous.declarations, ...declarations }, words, oldWords: handing ? oldWords : null });
  make(); // it signs and checks, so nothing below can be for nothing
  await before();
  const bundle = make();
  await publish(bundle, previous.file);
}
async function publish(bundle, before = null) {
  const f = bundle.file;
  keep((s) => { s.files[f.declaration.sha256] = bundle; });
  const relays = [...new Set([f, before].flatMap((x) => [...(x?.relays ?? []), ...(x?.spare_relays ?? [])]).concat(DEFAULT_RELAYS))];
  const p = await postSignedFile(bundle, relays);
  if (!p.ok) throw new Stop(`Signed as revision ${f.revision} and kept on this computer, but no relay took it. Run "show" with its link on a better connection: it posts them again.`);
  say(`Signed and posted: revision ${f.revision}, taken by ${p.accepted} of ${p.total} relays.`);
}

// ---- The jobs ---------------------------------------------------------------------

const percent = (v) => `${+(v * 100).toFixed(4)}%`;
const RULES = {
  fee: ["max_commitment_fee", "Largest network fee a commitment may leave", (t) => +(number(t.replace(/%$/, "")) / 100).toFixed(6), percent],
  minimum: ["minimum_counted_lock_sats", "Smallest lock that counts", (t) => Number(parseBtc(t) ?? NaN), btc],
  lengths: ["lock_lengths_years", "Lock lengths on offer, in years", (t) => [...new Set(t.split(",").map(number))].sort((a, b) => a - b), (v) => v.map((x) => +x.toFixed(4)).join(", ")],
  gather: ["gathering_window_max_days", "Longest a proposal may gather, in days", (t) => number(t), String],
  settle: ["settlement_window_max_days", "Longest settling may take after that, in days", (t) => number(t), String],
  wait: ["destination_wait_days", "Days a new destination waits", (t) => number(t), String],
  name: ["name", "Name", (t) => t.trim(), String],
  about: ["about", "What it's for", (t) => t.trim(), (v) => String(v ?? "")],
  relays: ["relays", "Relays", (t) => [...new Set(t.split(/[\s,]+/).filter(Boolean))], (v) => (v ?? []).join(", ")],
  spares: ["spare_relays", "Spare relays", (t) => [...new Set(t.split(/[\s,]+/).filter(Boolean))], (v) => (v ?? []).join(", ")],
};
const number = (t) => (/^\d+(\.\d+)?$/.test(t.trim()) ? Number(t.trim()) : NaN);

async function show(link, options) {
  const { c } = await open(link);
  const f = c.crowdlock;
  if (!seenOnRelays && store().files[f.declaration.sha256]) {
    const p = await postSignedFile(store().files[f.declaration.sha256], [...new Set([...f.relays, ...(f.spare_relays ?? []), ...DEFAULT_RELAYS])]);
    say(p.ok ? `No relay had its rules, so they were posted again: ${p.accepted} of ${p.total} relays have them.` : "No relay gave its rules just now. These are the newest this computer has seen.");
  }
  say(`\n${f.name}  (${f.network === "mainnet" ? "real bitcoin" : `test bitcoin, ${f.network}`})`);
  say(`Revision ${c.signed.revision}, signed by ${c.signed.signer}`);
  for (const [k, [key, label, , write]] of Object.entries(RULES)) say(`  ${k.padEnd(8)} ${label}: ${write(f[key])}`);
  say(`  Members: ${c.register.members.length}. Locks on the register: ${c.register.locks.length}. Destinations: ${c.destinations.entries.length}.`);
  try { const x = await committedTotal(c); say(`  Locked: ${btc(x.sats)} in ${x.locks} lock${x.locks === 1 ? "" : "s"} that count${x.locks === 1 ? "s" : ""}, by ${x.members} member${x.members === 1 ? "" : "s"}.`); }
  catch { say("  Locked: couldn't be read from the chain just now."); }
  try { const x = await coSignerRecord(c); say(`  Released early by the co-signer: ${x.releases.length || "none"}${x.unreadable ? ` (${x.unreadable} couldn't be checked)` : ""}.`); }
  catch { say("  Released early by the co-signer: couldn't be checked just now."); }
  if (!c.proposals.length) return say("No proposals.");
  say("\nProposals, newest first:");
  for (const p of [...c.proposals].reverse()) {
    const pile = await pileOf({ loaded: c, proposal: p, chain: chainFor(f.network, options), network: f.network });
    say(`  ${p.title}: ${status(p, pile)}`);
  }
}
function status(p, pile) {
  const done = pile.paid + pile.sent;
  const total = done + pile.sats;
  const unsure = pile.unreadable || pile.uncertain ? " (may be incomplete: not everything could be checked)" : "";
  if (done >= p.target_sats) return `funded, ${btc(done)} sent to the seller${unsure}`;
  if (pile.cancelled) return `cancelled by the co-signer${done ? `, yet ${btc(done)} was sent` : ""}${unsure}`;
  if (pile.notice) return `declared dead by the co-signer${unsure}`;
  return `${{ soon: "not open yet", gathering: "gathering", settling: "closed, settling", over: "over" }[phaseOf(p)]}, ${btc(total)} of ${btc(p.target_sats)}${total >= p.target_sats ? ", target met" : ""}${unsure}`;
}

async function start() {
  say("Starting a Crowdlock. Nothing is public until you say yes at the end.\n");
  const real = (await ask("Real bitcoin or test bitcoin? (real/test)")).toLowerCase();
  if (real !== "real" && real !== "test") throw new Stop('Type "real" or "test". Nothing was done.');
  const network = real === "real" ? "mainnet" : "testnet4";
  const name = await ask("Its name:"), about = await ask("What it's for, in one sentence:"), title = await ask("The declaration's title (no brackets):");
  const path = await ask("The declaration, as a plain text file. Its path (leave empty for a file to fill in):");
  if (!path) {
    if (existsSync("declaration.txt")) throw new Stop("There is already a declaration.txt here. Give its path instead.");
    writeFileSync("declaration.txt", declarationSkeleton(title || undefined));
    throw new Stop("Wrote declaration.txt here, with the parts every declaration needs. Fill it in, then run this again.");
  }
  if (!existsSync(path)) throw new Stop(`There is no file at ${path}. Nothing was done.`);
  const minimum = network === "mainnet" ? parseBtc(await ask("The smallest lock that counts, in BTC (0.002 is usual):")) : 10000n;
  if (minimum === null) throw new Stop("That isn't an amount in BTC. Nothing was done.");
  say("\nIt needs a co-signer key of its own: 12 words made for this and nothing else, on paper (\"key\" makes one). Never use a wallet's words.");
  const words = await wordsFor(null);
  const key = cosignerKeyFromWords(words);
  const built = buildCrowdlock({
    name, about, title, declarationText: readFileSync(path, "utf8"), network, minimumSats: Number(minimum), cosignerPubkey: key.xpub,
  });
  if (!built.ok) throw new Stop(`It can't be started yet:\n  ${built.problems.join("\n  ")}`);
  const { file, declarationText } = built;
  const fp = file.declaration.sha256, links = signedLinksFor(fp, signerOf(file), file);
  file.site = signedLinksFor(fp, signerOf(file)).web;
  say(`\n${file.name}\n  ${file.about}`);
  for (const [, [k, label, , write]] of Object.entries(RULES)) if (k !== "name" && k !== "about") say(`  ${label}: ${write(file[k])}`);
  say(`  Co-signer key: ${key.publicKey}\n\nThe declaration can never be changed, only followed by a new version. This is what members will sign:\n\n${declarationText}`);
  await yes("Sign its rules and post them? It's public straight away, and can't be taken back.");
  await publish(signFileWith({ file, previous: null, anchor: signerOf(file), declarations: { [fp]: declarationText }, words }));
  keep((s) => { s.anchors[fp] = signerOf(file); });
  say(`\nIts link, for everybody:\n  ${links.web}\n\nIn the app:\n  ${links.app}`);
}

async function rules(link, changes) {
  const { c } = await open(link);
  const now = c.crowdlock, next = {}, words = [];
  for (const x of changes) {
    const m = /^([a-z]+)=([\s\S]*)$/.exec(x), r = m && Object.hasOwn(RULES, m[1]) ? RULES[m[1]] : null;
    if (!r) throw new Stop(`"${x}" isn't a change this knows. Use ${Object.keys(RULES).map((k) => `${k}=…`).join("  ")}`);
    const v = r[2](m[2]);
    if (Array.isArray(v) ? !v.length || v.some(Number.isNaN) : Number.isNaN(v) || v === "") throw new Stop(`"${x}" isn't filled in properly.`);
    next[r[0]] = v; words.push(`  ${r[1]}\n    now: ${r[3](now[r[0]])}\n    new: ${r[3](v)}`);
  }
  if (!changes.length) {
    for (const [k, [key, label, , write]] of Object.entries(RULES)) say(`  ${k.padEnd(8)} ${label}: ${write(now[key])}`);
    return say('\nNothing was changed. Add what to change, like fee=2%');
  }
  await signInto(c, (prev) => rulesWithSettings(prev, next), () => say(`\nChanging ${now.name}:\n${words.join("\n")}\nNothing else changes.`));
}

async function choose(list, write, question) {
  list.forEach((x, i) => say(`  ${i + 1}. ${write(x)}`));
  const n = Number(await ask(question));
  if (!Number.isInteger(n) || !list[n - 1]) throw new Stop("That isn't one of them. Nothing was done.");
  return list[n - 1];
}

async function propose(link, _changes, options) {
  const { c } = await open(link);
  const chain = chainFor(c.crowdlock.network, options);
  const list = c.destinations.entries, stamps = await stampsFor(list, list.map((e) => e.address), (id) => chain.tx(id));
  const usable = usableDestinations(c, stamps);
  if (!usable.length) throw new Stop("No destination is ready, so there is nowhere for a proposal to pay. Add one with the destination command. It then waits before a proposal can use it.");
  say("\nWho does it pay? Check the address with the seller, not from a message.");
  const to = await choose(usable, (e) => `${e.text}\n     ${e.address}`, "Which number?");
  const title = await ask("Title:");
  const path = await ask("What is being bought, from whom and why: type it, or give a text file's path:");
  const text = path && path.length < 300 && existsSync(path) ? readFileSync(path, "utf8") : path;
  const r = draftProposal(c.crowdlock, {
    title, text, destination: to.address,
    target: await ask("The target in BTC. It can't be changed later, so if the seller wants another currency, set it a bit above the price today:"),
    gatherDays: await ask(`Days to gather commitments (at most ${c.crowdlock.gathering_window_max_days}):`),
    settleDays: await ask(`Days to settle after that (at most ${c.crowdlock.settlement_window_max_days}):`),
  });
  if (r.problem) throw new Stop(`${r.problem} Nothing was done.`);
  const p = r.p;
  await signInto(c, (prev) => rulesWithProposal(prev, p), () => say(
    `\n${p.title}\n\n${p.text}\n\n  Pays: ${to.text}\n        ${p.destination}\n  Target: ${btc(p.target_sats)}\n  Gathers until ${day(p.closes)}, settles by ${day(p.settles_by)}\n\nOnce published it can't be changed.`));
}

/** What works with Bitcoin Core on this computer, for a Crowdlock of any size. */
const bigOf = (c, options) => bigPurchases(kit, { crowdlock: c.crowdlock, options, cores, explorerChain: chainFor(c.crowdlock.network, options), explorer: options.explorer ?? EXPLORERS[c.crowdlock.network] });

async function count(link, _changes, options) {
  if (options.node === null) throw new Stop("Counting needs Bitcoin Core on this computer: add --node.");
  const { c } = await open(link);
  return (await bigOf(c, options)).count(c);
}

async function complete(link, _changes, options) {
  const { c, load } = await open(link);
  const network = c.crowdlock.network, chain = chainFor(network, options);
  const big = options.node === null ? null : await bigOf(c, options);
  for (const p of big ? c.proposals : []) {
    if (phaseOf(p) === "over" || cancellationOf(p, c.destinations)) { big.forget(p); continue; }
    const w = await big.waiting(p);
    if (!w?.left.length) continue;
    if (await big.declaredDead(c, p)) throw new Stop(`${p.title} has been declared dead, so the payments signed on this computer weren't sent.`);
    await yes(`${p.title}: ${w.left.length} of ${w.all.length} payments you signed on this computer haven't been sent yet. Carry on sending them?`);
    return big.send(c, p, w.all, w.left);
  }
  say("Checking what is committed to each open proposal…");
  const open_ = [];
  for (const p of c.proposals) {
    if (!["gathering", "settling"].includes(phaseOf(p))) continue;
    const pile = big ? await big.pile(c, p) : await pileOf({ loaded: c, proposal: p, chain, network });
    say(`  ${p.title}: ${status(p, pile)}`);
    if (pile.paid + pile.sent < p.target_sats && pile.paid + pile.sent + pile.sats >= p.target_sats && !pile.notice && !pile.cancelled) open_.push({ p, pile });
  }
  if (!open_.length) throw new Stop("\nNo open proposal has reached its target with payments still to send, so there is nothing to complete.");
  const { p, pile } = open_.length === 1 ? open_[0] : await choose(open_, (x) => x.p.title, "Which number?");
  if (pile.unreadable || pile.uncertain) throw new Stop(`\nNothing can be completed: ${pile.unreadable ?? "some commitments or payments couldn't be checked just now"}. Try again in a few minutes.`);
  // A lock can only be completed with the co-signer key it names. If the key has
  // been changed, some may name an older one, whose words may be lost.
  let using = null;
  for (const k of planFor(pile, p.target_sats).needs.length > 1 ? c.crowdlock.cosigner_keys.filter((x) => pile.good.some((g) => g.record.lock.cosigner_pubkey === x)) : []) {
    if ((await ask(`Some of these locks name co-signer key ${k}. Do you have its words? (yes/no)`)).toLowerCase() !== "yes") using = (using ?? c.crowdlock.cosigner_keys).filter((x) => x !== k);
  }
  const { settled, take, sum, low, without } = planFor(pile, p.target_sats, { keys: using });
  if (sum < p.target_sats) throw new Stop(without ? `\nNothing can be completed: without the ${without} commitment${without === 1 ? "" : "s"} that need${without === 1 ? "s" : ""} the other key, the target isn't reached.` : `\nNothing can be completed: ${low} commitment${low === 1 ? " pays" : "s pay"} a lower fee than the network takes today, and without ${low === 1 ? "it" : "them"} the target isn't reached. Fees may fall before settling ends.`);
  say(`\n${p.title}\n  Pays: ${p.destination}\n  Target: ${btc(p.target_sats)}${settled ? `\n  Already sent: ${btc(settled)}` : ""}\n  To complete: ${take.length} commitment${take.length === 1 ? "" : "s"}, oldest first, coming to ${btc(sum - settled)}\n  Held in reserve: ${pile.good.length - low - without - take.length}${low ? `\n  Left out, paying a lower fee than the network takes today: ${low}` : ""}\n  Settles by ${day(p.settles_by)}`);
  await yes("\nThis completes them and sends the bitcoin to the seller. It can't be undone. Do it only if the proposal is genuine.");
  if (big) return big.finish(c, p, take);
  const r = await settleProposal({
    load, proposal: p, take, keys: using, chain, network,
    words: async (needed) => { const all = []; for (const k of needed) all.push(await wordsFor([k], needed.length > 1 ? `The words of co-signer key ${k}` : undefined)); return all; },
    options: { batch: options.batch, pause: options.pause * 1000 },
    onProgress: (x) => { if (x.waiting || x.sent === x.of) say(`  Sent ${x.sent} of ${x.of}${x.waiting ? ", waiting a moment" : ""}`); },
  });
  if (!r.ok) throw new Stop(r.text);
  say(r.text);
}

// What the jobs in member.mjs and founder.mjs work with.
const kit = { bigOf, Stop, ask, btc, chainFor, choose, day, folder: () => bigFolder(STORE), keep, open, say, signInto, store, wordsFor, yes };

// ---- Starting up --------------------------------------------------------------------

async function main(argv) {
  const options = { explorer: null, batch: 25, pause: 15, node: null, perHour: null }, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--explorer") options.explorer = String(argv[++i] ?? "").replace(/\/$/, "");
    else if (a === "--node") options.node = /^http:\/\/|[\\/]/.test(argv[i + 1] ?? "") && !/^(https|crowdlock):/.test(argv[i + 1]) ? argv[++i] : "";
    else if (a === "--per-hour") {
      options.perHour = Number(argv[++i]);
      if (!Number.isInteger(options.perHour) || options.perHour < 1) throw new Stop("--per-hour needs a whole number.");
    } else if (a === "--batch" || a === "--pause") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < (a === "--batch" ? 1 : 0)) throw new Stop(`${a} needs a whole number.`);
      options[a.slice(2)] = n;
    } else if (a.startsWith("--") && a !== "--help") throw new Stop(`${a} isn't an option. Run it with no words after it for help.`);
    else rest.push(a);
  }
  const [job, link, ...changes] = rest;
  const jobs = { show: () => show(link, options), start, rules: () => rules(link, changes), propose: () => propose(link, changes, options), complete: () => complete(link, changes, options), count: () => count(link, changes, options),
    ...Object.fromEntries([...Object.entries(member), ...Object.entries(founder)].filter(([k]) => k !== "findLock").map(([k, f]) => [k, () => f(kit, link, changes, options)])) };
  if (!Object.hasOwn(jobs, job ?? "")) { say(HELP); if (job && job !== "--help" && job !== "help") process.exitCode = 1; return; }
  // Words typed after a command would stay in the computer's history.
  if ([1, 2].some((n) => wordsAreValid(tidyWords(rest.slice(n).join(" "))))) throw new Stop("Never put the words after the command: your computer keeps a list of what you typed. Clear that list, and run it again with only the link.");
  if (options.node !== null && !["complete", "count", "cancel", "dead"].includes(job)) throw new Stop("--node is for complete, count, cancel and dead.");
  connect(options);
  try { await jobs[job](); } finally { await cores?.stop(); }
}

// On another core (cores.mjs) this same file only checks signatures.
if (!isCore) main(process.argv.slice(2)).then(() => process.exit(process.exitCode ?? 0), (e) => {
  console.error(e instanceof Stop ? `\n${e.message}` : `\nSomething went wrong: ${e?.message ?? e}`);
  process.exit(1);
});
