#!/usr/bin/env node
// A founder's and co-signer's jobs from a computer, without the Crowdlock app:
// starting a Crowdlock, changing its rules, publishing a proposal, and
// completing a funded one.
//
// It is the app's own code with questions in a terminal in place of screens:
// the wallet module (app/src/wallet), the loader (app/src/crowdlocks.mjs) and
// the co-signer's jobs (app/src/cosigning.mjs). Nothing here handles a key,
// signs or builds a transaction itself.
//
// The co-signer key's words are asked for when they are needed, not shown as
// they are typed, and never saved, printed or sent anywhere. They are never
// taken from the command line, where a computer keeps a history.
//
// Published as one file, get/tool/crowdlock.mjs, built by build.mjs.

import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { useWebSocketImplementation } from "nostr-tools/relay";
import { buildCrowdlock, declarationSkeleton } from "../../app/src/start.mjs";
import { loadCrowdlock, connectSignedFiles, signedTargetOf, fileUrlFromOpenLink, signedLinksFor, idFor, rulesWithSettings, rulesWithProposal, ANCHORS, DEFAULT_RELAYS } from "../../app/src/crowdlocks.mjs";
import { cosignerKeyFromWords, signFileWith, tidyWords, wordsAreValid } from "../../app/src/wallet/core.mjs";
import { esploraChain, EXPLORERS, BACKUP_EXPLORERS } from "../../app/src/wallet/esplora.mjs";
import { fetchSignedFiles, fetchRecords, repostRecords, postSignedFile } from "../../app/src/relays.mjs";
import { draftProposal, usableDestinations, pileOf, settleProposal, parseBtc, minorDigits } from "../../app/src/cosigning.mjs";
import { planFor } from "../js/pile.mjs";
import { stampsFor, phaseOf } from "../js/proposals.mjs";
import { signerOf } from "../js/rulebook.mjs";

const HELP = `crowdlock: run a Crowdlock from a computer, without the app

  node crowdlock.mjs show <link>              its rules and proposals
  node crowdlock.mjs start                    start a new one
  node crowdlock.mjs rules <link> [changes]   change its rules
  node crowdlock.mjs propose <link>           publish a proposal
  node crowdlock.mjs complete <link>          complete a funded proposal and send every payment

<link> is the Crowdlock's own link, as its Share page gives it. Put it in quotes.

Changes to its rules, as many as you like:
  fee=2%  minimum=0.002  lengths=1,3  gather=28  settle=14  wait=7
  name="…"  about="…"  relays=wss://one,wss://two

Options:
  --explorer <address>   ask another block explorer (https://…/api)
  --batch <n>            complete: payments sent at a time (25)
  --pause <seconds>      complete: wait between batches (15)

Each job shows what it is about to do and asks before it does it. The
co-signer key's words are asked for when they are needed and never saved.
What it keeps is public: the newest signed rules it has seen, in
${join(homedir(), ".crowdlock.json")}.`;

// ---- Talking -----------------------------------------------------------------

class Stop extends Error {}
const say = (...x) => console.log(...x);
const btc = (sats) => `${(Number(sats) / 1e8).toFixed(8)} BTC`;
const money = (minor, cur) => `${(minor / 10 ** minorDigits(cur)).toFixed(minorDigits(cur))} ${cur}`;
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
async function wordsFor(keys, what = "The co-signer key's 12 words") {
  for (let go = 0; go < 3; go++) {
    const words = tidyWords(await ask(`${what} (they won't show as you type):`, { secret: true }));
    if (!wordsAreValid(words)) { say("Those aren't valid backup words. Check the spelling and the order."); continue; }
    if (keys && !keys.includes(cosignerKeyFromWords(words).publicKey)) { say("Those words don't make this Crowdlock's co-signer key."); continue; }
    return words;
  }
  throw new Stop("Nothing was done.");
}

// ---- What it keeps: public things only -----------------------------------------

const STORE = process.env.CROWDLOCK_STORE || join(homedir(), ".crowdlock.json");
function store() {
  if (!existsSync(STORE)) return { files: {}, anchors: {}, registers: {} };
  try { const s = JSON.parse(readFileSync(STORE, "utf8")); return { files: s.files ?? {}, anchors: s.anchors ?? {}, registers: s.registers ?? {} }; }
  catch { throw new Stop(`${STORE} can't be read. It holds the newest rules this computer has seen, and nothing secret. Move it aside and try again.`); }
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

let seenOnRelays = 0;
function connect() {
  useWebSocketImplementation(calmWebSocket());
  connectSignedFiles({
    load: async (fp) => store().files[fp] ?? null,
    save: async (fp, _url, bundle) => keep((s) => { s.files[fp] = bundle; }),
    loadAnchor: async (fp) => store().anchors[fp] ?? null,
    fingerprintFor: async () => null,
    fetch: async (fp, relays) => { const got = await fetchSignedFiles(fp, relays, 10000); seenOnRelays = got.length; return got; },
    records: fetchRecords,
    repost: repostRecords, postFile: postSignedFile,
    loadRegister: async (fp) => store().registers[fp] ?? null,
    saveRegister: async (fp, r) => keep((s) => { s.registers[fp] = r; }),
    lastRepost: async () => Math.floor(Date.now() / 1000), // phones keep records alive; this doesn't need to
    setLastRepost: async () => {},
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
  if (t) keep((s) => { s.anchors[t.fingerprint] ??= t.key; });
  const url = fileUrlFromOpenLink(link) ?? link;
  say("Reading it from the relays…");
  const load = () => loadCrowdlock(url);
  const c = await load();
  if (!c.ok) throw new Stop(`It couldn't be opened: ${c.problems[0]}`);
  return { c, load };
}

/** Sign the next revision of a Crowdlock's rules and post it. */
async function signInto(c, makeRules, describe) {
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
  const words = await wordsFor([signer]);
  const bundle = signFileWith({ file: rules, previous, anchor: ANCHORS[fp] ?? signer, declarations: previous.declarations, words });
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
  if (done >= p.target.sats) return `funded, ${btc(done)} sent to the seller${unsure}`;
  if (pile.notice) return `declared dead by the co-signer${unsure}`;
  return `${{ soon: "not open yet", gathering: "gathering", settling: "closed, settling", over: "over" }[phaseOf(p)]}, ${btc(total)} of ${btc(p.target.sats)}${total >= p.target.sats ? ", target met" : ""}${unsure}`;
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
  say("\nIt needs a co-signer key of its own: 12 words made for this and nothing else, on paper. Never use a wallet's words.");
  const words = await wordsFor(null);
  const key = cosignerKeyFromWords(words);
  const built = buildCrowdlock({
    name, about, title, declarationText: readFileSync(path, "utf8"), network, minimumSats: Number(minimum), testCopy: false,
    cosignerPubkey: key.xpub, testCosignerPubkey: key.xpub, siteBase: "https://crowdlock.org/open/", today: new Date().toISOString().slice(0, 10),
  });
  if (!built.ok) throw new Stop(`It can't be started yet:\n  ${built.problems.join("\n  ")}`);
  const { slug } = built.fingerprints[0];
  const file = JSON.parse(built.files[`crowdlocks/${slug}.json`]);
  const fp = file.declaration.sha256, links = signedLinksFor(fp, signerOf(file));
  file.site = links.web;
  say(`\n${file.name}\n  ${file.about}`);
  for (const [, [k, label, , write]] of Object.entries(RULES)) if (k !== "name" && k !== "about") say(`  ${label}: ${write(file[k])}`);
  say(`  Co-signer key: ${key.publicKey}\n\nThe declaration can never be changed, only followed by a new version. This is what members will sign:\n\n${built.files[file.declaration.file]}`);
  await yes("Sign its rules and post them? It's public straight away, and can't be taken back.");
  await publish(signFileWith({ file, previous: null, anchor: signerOf(file), declarations: { [fp]: built.files[file.declaration.file] }, words }));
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
  const adds = c.destinations.entries.filter((e) => e.op === "add");
  const stamps = Object.assign({}, ...(await Promise.all(adds.map((e) => stampsFor([e], [e.address], (id) => chain.tx(id))))));
  const usable = usableDestinations(c, stamps);
  if (!usable.length) throw new Stop("No destination is ready, so there is nowhere for a proposal to pay. A destination is added and attested in the Crowdlock app, then waits.");
  say("\nWho does it pay? Check the address with the seller, not from a message.");
  const to = await choose(usable, (e) => `${e.text}\n     ${e.address}`, "Which number?");
  const title = await ask("Title:");
  const path = await ask("What is being bought, from whom and why: type it, or give a text file's path:");
  const text = path && path.length < 300 && existsSync(path) ? readFileSync(path, "utf8") : path;
  const r = draftProposal(c.crowdlock, {
    title, text, destination: to.address,
    price: await ask("Price, like 250000 or 250000.00:"), currency: (await ask("Currency, like GBP:")).toUpperCase(),
    target: await ask("What that is in BTC today:"),
    gatherDays: await ask(`Days to gather commitments (at most ${c.crowdlock.gathering_window_max_days}):`),
    settleDays: await ask(`Days to settle after that (at most ${c.crowdlock.settlement_window_max_days}):`),
  });
  if (r.problem) throw new Stop(`${r.problem} Nothing was done.`);
  const p = r.p;
  await signInto(c, (prev) => rulesWithProposal(prev, p), () => say(
    `\n${p.title}\n\n${p.text}\n\n  Pays: ${to.text}\n        ${p.destination}\n  Price: ${money(p.requires, p.currency)}\n  Target: ${btc(p.target.sats)} (${p.target.rate})\n  Gathers until ${day(p.closes)}, settles by ${day(p.settles_by)}\n\nOnce published it can't be changed.`));
}

async function complete(link, _changes, options) {
  const { c, load } = await open(link);
  const network = c.crowdlock.network, chain = chainFor(network, options);
  say("Checking what is committed to each open proposal…");
  const open_ = [];
  for (const p of c.proposals) {
    if (!["gathering", "settling"].includes(phaseOf(p))) continue;
    const pile = await pileOf({ loaded: c, proposal: p, chain, network });
    say(`  ${p.title}: ${status(p, pile)}`);
    if (pile.paid + pile.sent < p.target.sats && pile.paid + pile.sent + pile.sats >= p.target.sats && !pile.notice) open_.push({ p, pile });
  }
  if (!open_.length) throw new Stop("\nNo open proposal has reached its target with payments still to send, so there is nothing to complete.");
  const { p, pile } = open_.length === 1 ? open_[0] : await choose(open_, (x) => x.p.title, "Which number?");
  if (pile.unreadable || pile.uncertain) throw new Stop(`\nNothing can be completed: ${pile.unreadable ?? "some commitments or payments couldn't be checked just now"}. Try again in a few minutes.`);
  const { settled, take, sum, low } = planFor(pile, p.target.sats);
  if (sum < p.target.sats) throw new Stop(`\nNothing can be completed: ${low} commitment${low === 1 ? " pays" : "s pay"} a lower fee than the network takes today, and without ${low === 1 ? "it" : "them"} the target isn't reached. Fees may fall before settling ends.`);
  say(`\n${p.title}\n  Pays: ${p.destination}\n  Target: ${btc(p.target.sats)}${settled ? `\n  Already sent: ${btc(settled)}` : ""}\n  To complete: ${take.length} commitment${take.length === 1 ? "" : "s"}, oldest first, coming to ${btc(sum - settled)}\n  Held in reserve: ${pile.good.length - low - take.length}${low ? `\n  Left out, paying a lower fee than the network takes today: ${low}` : ""}\n  Settles by ${day(p.settles_by)}`);
  await yes("\nThis completes them and sends the bitcoin to the seller. It can't be undone. Do it only if the proposal is genuine.");
  const r = await settleProposal({
    load, proposal: p, take, chain, network, words: () => wordsFor(c.crowdlock.cosigner_keys),
    options: { batch: options.batch, pause: options.pause * 1000 },
    onProgress: (x) => { if (x.waiting || x.sent === x.of) say(`  Sent ${x.sent} of ${x.of}${x.waiting ? ", waiting a moment" : ""}`); },
  });
  if (!r.ok) throw new Stop(r.text);
  say(r.text);
}

// ---- Starting up --------------------------------------------------------------------

async function main(argv) {
  const options = { explorer: null, batch: 25, pause: 15 }, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--explorer") options.explorer = String(argv[++i] ?? "").replace(/\/$/, "");
    else if (a === "--batch" || a === "--pause") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < (a === "--batch" ? 1 : 0)) throw new Stop(`${a} needs a whole number.`);
      options[a.slice(2)] = n;
    } else if (a.startsWith("--") && a !== "--help") throw new Stop(`${a} isn't an option. Run it with no words after it for help.`);
    else rest.push(a);
  }
  const [job, link, ...changes] = rest;
  const jobs = { show: () => show(link, options), start, rules: () => rules(link, changes), propose: () => propose(link, changes, options), complete: () => complete(link, changes, options) };
  if (!Object.hasOwn(jobs, job ?? "")) { say(HELP); if (job && job !== "--help" && job !== "help") process.exitCode = 1; return; }
  // Words typed after a command would stay in the computer's history.
  if ([1, 2].some((n) => wordsAreValid(tidyWords(rest.slice(n).join(" "))))) throw new Stop("Never put the words after the command: your computer keeps a list of what you typed. Clear that list, and run it again with only the link.");
  connect();
  await jobs[job]();
}

main(process.argv.slice(2)).then(() => process.exit(process.exitCode ?? 0), (e) => {
  console.error(e instanceof Stop ? `\n${e.message}` : `\nSomething went wrong: ${e?.message ?? e}`);
  process.exit(1);
});
