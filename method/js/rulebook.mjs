// A Crowdlock's file, signed: how anybody can tell the real rulebook from a
// fake without trusting any website, host or relay.
//
// A Crowdlock's file (crowdlocks/<name>.json) is its rulebook: the
// declaration, the co-signer keys, the lock lengths, the fee
// limit, the relays. Until December 2026 the real one was simply whichever
// file sat at the Crowdlock's web address, so whoever controlled that address
// (a hosting account) controlled the rules, and when the host switched it off
// nobody could open the Crowdlock at all.
//
// Now the file carries a revision number and is signed by the Crowdlock's
// newest co-signer key, the key that already speaks for it (it alone may
// declare a proposal dead, and a new lock may name only it). The signed file
// travels as one bundle that also carries its declaration texts, so a phone
// can check everything from the bundle alone, wherever it came from: a relay,
// a website, a file sent by hand.
//
// Who may sign: the newest co-signer key. When the newest key changes, the
// key it replaces signs a handover naming the new one, and every bundle
// carries the handovers since the Crowdlock began, so the chain of authority
// never depends on a relay remembering an old post.
//
// Which bundle wins: one signed by the newest key any handover seen leads to,
// with the highest revision. A phone never goes back to a lower revision than
// one it has accepted. Two different bundles at the highest number mean the key
// holder signed both: that is refused and shown, never decided for the reader,
// until a higher number settles it.
//
// See spec/signed-file.md. Pure: no network, no clock, no keys.

import { sha256 } from "./vendor/noble-hashes/sha256.js";
import { checkCrowdlock, declarationHash } from "./crowdlock.mjs";
import { memberAddressForOwnerKey, verifyMembership } from "./verify.mjs";

const HRP = { mainnet: "bc", testnet4: "tb", testnet: "tb", signet: "tb", regtest: "bcrt" };
const PUBKEY = /^0[23][0-9a-f]{64}$/;
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The Nostr event kind a signed Crowdlock file travels as. Tagged "x" with the declaration's fingerprint, like every record. */
export const FILE_KIND = 3715;
/** The most handovers a bundle may carry, and its largest size in characters. */
export const MOST_HANDOVERS = 100;
export const LARGEST_BUNDLE = 200_000;

/**
 * JSON with every object's keys in sorted order and no spaces: the one form a
 * file is hashed and signed in, so the same rules always give the same
 * fingerprint however a program happened to write them.
 */
export function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("a signed file can't hold a number that isn't finite");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  throw new Error(`a signed file can't hold a ${typeof value}`);
}

/** The fingerprint of one revision of a Crowdlock's file. */
export function fileHash(file) {
  return hex(sha256(new TextEncoder().encode(canonicalJson(file))));
}

/** The line the newest co-signer key signs to say "this is the real file, revision N". */
export function fileLine(network, fingerprint, revision, hash) {
  return `crowdlock-file|${network}|${fingerprint}|${revision}|${hash}`;
}

/** The line a retiring co-signer key signs to hand the Crowdlock to the next one. */
export function handoverLine(network, fingerprint, from, to, revision) {
  return `crowdlock-handover|${network}|${fingerprint}|${from}|${to}|${revision}`;
}

/** The key that signs a file: its newest co-signer key. */
export function signerOf(file) {
  const keys = Array.isArray(file?.cosigner_keys) ? file.cosigner_keys : [];
  return keys.length ? String(keys[keys.length - 1]).toLowerCase() : null;
}

function signedBy(network, key, line, signature) {
  const hrp = HRP[network];
  if (!hrp || !PUBKEY.test(key) || typeof signature !== "string") return false;
  try { return verifyMembership({ address: memberAddressForOwnerKey(key, hrp), signature, message: line, hrp }).valid; }
  catch { return false; }
}

/**
 * The chain of keys from `anchor` to the file's signer, through the bundle's
 * handovers. Returns { ok, keys } or { ok: false, problems }.
 */
function followHandovers(file, handovers, anchor) {
  const fp = file.declaration?.sha256;
  const net = file.network;
  const problems = [];
  const from = new Map();
  for (const h of handovers) {
    const f = String(h?.from ?? "").toLowerCase(), t = String(h?.to ?? "").toLowerCase();
    if (!PUBKEY.test(f) || !PUBKEY.test(t) || f === t || !Number.isInteger(h?.revision) || h.revision < 1) { problems.push("a handover is not well made: it needs two different keys and a revision number"); continue; }
    if (!signedBy(net, f, handoverLine(net, fp, f, t, h.revision), h.signature)) { problems.push(`the handover from ${f.slice(0, 10)}… doesn't check: that key didn't sign it, for this Crowdlock and network`); continue; }
    const before = from.get(f);
    if (before && before.to !== t) problems.push(`key ${f.slice(0, 10)}… handed this Crowdlock to two different keys: refusing to choose between them`);
    else from.set(f, { to: t, revision: h.revision });
  }
  if (problems.length) return { ok: false, problems };
  const keys = [anchor];
  let at = anchor, lastRevision = 0;
  while (from.has(at)) {
    const step = from.get(at);
    if (keys.includes(step.to)) return { ok: false, problems: ["the handovers go round in a circle"] };
    if (step.revision <= lastRevision) return { ok: false, problems: ["the handovers' revision numbers don't increase along the chain"] };
    lastRevision = step.revision;
    keys.push(step.to);
    at = step.to;
  }
  if (lastRevision > file.revision) return { ok: false, problems: ["a handover is dated after the file it comes with"] };
  return { ok: true, keys, steps: keys.slice(1).map((to, i) => ({ from: keys[i], to })) };
}

/**
 * Is this bundle a genuine revision of the Crowdlock whose authority starts
 * at `anchor` (a co-signer key the reader already trusts: one the app ships
 * with, one in a link they were given, or the signer of the last revision
 * their phone accepted)?
 *
 * bundle: { file, signature, handovers: [{ from, to, revision, signature }], declarations: { <sha256>: <text> } }
 *
 * Returns { ok: true, file, revision, hash, signer, declarationText, versionTexts }
 *      or { ok: false, problems }.
 */
export function checkSigned(bundle, { anchor, fingerprint = null } = {}) {
  const no = (...problems) => ({ ok: false, problems });
  if (!bundle || typeof bundle !== "object") return no("that is not a signed Crowdlock file");
  const file = bundle.file;
  if (!file || typeof file !== "object" || Array.isArray(file)) return no("the bundle has no Crowdlock file in it");
  if (fingerprint && file.declaration?.sha256 !== fingerprint) return no("this is a different Crowdlock: its declaration's fingerprint doesn't match");
  if (!Number.isInteger(file.revision) || file.revision < 1) return no("the file has no revision number (a whole number, 1 or more)");
  const handovers = Array.isArray(bundle.handovers) ? bundle.handovers : [];
  if (handovers.length > MOST_HANDOVERS) return no(`it carries more than ${MOST_HANDOVERS} handovers`);
  const a = String(anchor ?? "").toLowerCase();
  if (!PUBKEY.test(a)) return no("there is no co-signer key to check it against");

  // The declaration texts it needs, each checked against its fingerprint.
  const texts = bundle.declarations && typeof bundle.declarations === "object" ? bundle.declarations : {};
  const textFor = (sha) => (typeof texts[sha] === "string" && declarationHash(texts[sha]) === sha ? texts[sha] : null);
  const declarationText = textFor(file.declaration?.sha256);
  if (!declarationText) return no("the bundle doesn't carry its declaration's text, or the text doesn't match its fingerprint");
  const versionTexts = {};
  for (const v of Array.isArray(file.declaration_versions) ? file.declaration_versions : []) {
    const t = textFor(v?.sha256);
    if (!t) return no(`the bundle doesn't carry version ${v?.version} of the declaration, or it doesn't match its fingerprint`);
    versionTexts[v.version] = t;
  }
  const fileCheck = checkCrowdlock(file, { declarationText, versionTexts });
  if (!fileCheck.ok) return no(...fileCheck.problems);

  // Authority: from the anchor, through any handovers, to the newest key.
  const signer = signerOf(file);
  const chain = followHandovers(file, handovers, a);
  if (!chain.ok) return no(...chain.problems);
  if (chain.keys[chain.keys.length - 1] !== signer) {
    return no(chain.keys.includes(signer)
      ? "it is signed by a co-signer key that has since handed over to another"
      : "it is not signed by this Crowdlock's co-signer key, and no handover leads to the key that signed it");
  }

  let hash;
  try { hash = fileHash(file); } catch (e) { return no(e.message); }
  if (!signedBy(file.network, signer, fileLine(file.network, file.declaration.sha256, file.revision, hash), bundle.signature)) {
    return no("the co-signer key's signature doesn't check: this isn't the file it signed");
  }
  return { ok: true, file, revision: file.revision, hash, signer, declarationText, versionTexts, steps: chain.steps };
}

/**
 * The key that speaks now, from every handover seen in genuine bundles: follow
 * them from `start` until a key has handed over to nobody. A key that handed
 * over to two is a fork, which only a stolen or misused key makes. Then the
 * key in the link the reader opened says which side is real, if it is on one
 * of them; otherwise neither is chosen. Returns the key, or null for a fork.
 */
function speaksNow(good, start, linked) {
  const next = new Map();
  for (const { steps } of good) for (const { from, to } of steps) next.set(from, (next.get(from) ?? new Set()).add(to));
  const leadsTo = (from, key, seen = new Set()) => from === key
    || (!seen.has(from) && !!seen.add(from) && [...(next.get(from) ?? [])].some((to) => leadsTo(to, key, seen)));
  let at = start;
  for (const been = new Set(); next.has(at) && !been.has(at);) {
    been.add(at);
    const all = [...next.get(at)], ways = all.length === 1 ? all : linked ? all.filter((to) => leadsTo(to, linked)) : [];
    if (ways.length !== 1) return null;
    at = ways[0];
  }
  return at;
}

/**
 * Of every bundle found (relays, websites, the phone's own copy), the one to
 * use. `current` is what this phone accepted last, if anything: nothing older
 * is taken, and its signer becomes the anchor. `linked` is the co-signer key in
 * a link the reader opened, if any: it only ever settles a fork.
 *
 * Once a handover is seen, nothing the old key signed counts, whatever its
 * revision: until 31 December 2026 a thief with a retired key could sign a
 * higher one, and a reader starting from that key took it with the real one in
 * plain sight.
 *
 * Returns { ok: true, chosen, newer } (newer: chosen is not the one it already had)
 *      or { ok: false, problems, conflict? }.
 */
export function chooseFile(bundles, { anchor, fingerprint = null, current = null, linked = null } = {}) {
  let start = String(anchor ?? "").toLowerCase(), floor = 0, floorHash = null;
  if (current) {
    const c = checkSigned(current, { anchor, fingerprint });
    if (c.ok) { start = c.signer; floor = c.revision; floorHash = c.hash; }
  }
  const good = [], problems = [];
  const seen = new Set();
  for (const b of current ? [current, ...bundles] : bundles) {
    const r = checkSigned(b, { anchor: start, fingerprint });
    if (!r.ok) { problems.push(...r.problems); continue; }
    if (seen.has(r.hash)) continue;
    seen.add(r.hash);
    good.push({ ...r, bundle: b });
  }
  if (!good.length) return { ok: false, problems: problems.length ? problems : ["no signed copy of this Crowdlock's file was found"] };
  const signer = speaksNow(good, start, linked ? String(linked).toLowerCase() : null);
  if (!signer) {
    return { ok: false, conflict: true, problems: ["an old co-signer key of this Crowdlock handed it to two different keys, so one of them is a fake. Nothing is chosen for you: ask whoever runs it for its newest link, from somewhere you trust, and open that"] };
  }
  const real = good.filter((g) => g.signer === signer && g.revision >= floor);
  if (!real.length) return { ok: false, problems: ["no copy signed by this Crowdlock's newest co-signer key was found"] };
  // Two with one number: refused, until a higher number settles it.
  const top = Math.max(...real.map((g) => g.revision));
  const tops = real.filter((g) => g.revision === top);
  if (tops.length > 1) {
    return { ok: false, conflict: true, problems: [`two different files both say they are revision ${top}, and the co-signer key signed both. Refusing to choose: ask the Crowdlock's co-signer to sign its rules once more`] };
  }
  return { ok: true, chosen: tops[0], newer: tops[0].hash !== floorHash };
}

/** The Nostr event (unsigned: the caller signs it with a throwaway key) carrying a signed file. */
export function fileEventTemplate(bundle, createdAt) {
  const content = JSON.stringify(bundle);
  if (content.length > LARGEST_BUNDLE) throw new Error("the signed file is too large to post");
  return {
    kind: FILE_KIND,
    created_at: createdAt,
    tags: [["x", bundle.file.declaration.sha256], ["t", "crowdlock"], ["revision", String(bundle.file.revision)]],
    content,
  };
}

/** A bundle read back out of an event, or null. Says nothing about whether it is genuine: checkSigned does. */
export function bundleFromEvent(event, fingerprint) {
  if (!event || event.kind !== FILE_KIND || typeof event.content !== "string" || event.content.length > LARGEST_BUNDLE) return null;
  if (!Array.isArray(event.tags) || !event.tags.some((t) => t[0] === "x" && t[1] === fingerprint)) return null;
  try { const b = JSON.parse(event.content); return b && typeof b === "object" && b.file?.declaration?.sha256 === fingerprint ? b : null; }
  catch { return null; }
}
