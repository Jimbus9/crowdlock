// A Crowdlock's published proposals, as the app and the register page read
// them. Browser-safe (no Node), like the rest of method/js.
//
// The canonical proposal line and its hash are the reference code's in
// method/lock/commitment.mjs, which runs in Node. This file repeats the same
// rules so a phone and a browser can compute the same hash, and
// proposals.test.mjs holds the two to the same bytes. If they ever differ,
// commitment.mjs is right and this file is wrong.
//
// The file format is spec/proposal-and-settlement.md, "Publishing a proposal".

import { sha256 } from "./vendor/noble-hashes/sha256.js";
import { verifyMembership, memberAddressForOwnerKey, canonicalAddress } from "./verify.mjs";
import { versionOf } from "./crowdlock.mjs";
import { lockIsGenuine, hrpFor, hasSignedVerified } from "./lockrecord.mjs";

export const PROPOSALS_FORMAT = "crowdlock-proposals/1";
export const PILE_FORMAT = "crowdlock-commitments/1";

const HEX64 = /^[0-9a-f]{64}$/;
const DAY = 86400 * 1000;

function hex(bytes) {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

const utf8 = (s) => new TextEncoder().encode(String(s).normalize("NFC"));

/** The SHA-256 of a proposal's prose: its `document` field. */
// How long a lock must stay shut AFTER a proposal's settling ends to back it.
// A commitment's fee is fixed when its owner signs it, maybe weeks before
// settling; if fees are higher by then, the payment can wait unconfirmed, and
// a lock that opened in the meantime could be taken home alone, losing the
// purchase its money. A week gives a slow payment time to confirm. None on a
// private test chain, where everything takes minutes.
export const SETTLE_MARGIN = 7 * 86400;
export const settleMargin = (network) => (network === "regtest" ? 0 : SETTLE_MARGIN);

export function documentHash(text) {
  return hex(sha256(utf8(text)));
}

/** The canonical line, exactly as method/lock/commitment.mjs builds it. */
export function proposalLine({ instance, destination, requiresMinor, currency, document, opens, closes, settlesBy, declarationVersion }) {
  if (!HEX64.test(instance ?? "")) throw new Error("instance must be a 64-character hex declaration hash");
  if (!HEX64.test(document ?? "")) throw new Error("document must be the 64-character hex hash of the proposal's prose");
  if (!Number.isInteger(requiresMinor) || requiresMinor <= 0) {
    throw new Error("requires must be a positive whole number of the currency's minor units");
  }
  if (!/^[A-Z]{3}$/.test(currency ?? "")) {
    throw new Error("currency must be an ISO 4217 three-letter code in capitals, e.g. GBP");
  }
  for (const [name, v] of [["destination", destination], ["opens", opens], ["closes", closes], ["settlesBy", settlesBy]]) {
    if (typeof v !== "string" || !v) throw new Error(`${name} is required`);
    if (/[|\n\r]/.test(v)) throw new Error(`${name} may not contain | or a newline`);
  }
  if (!(Date.parse(opens) < Date.parse(closes))) throw new Error("closes must be after opens");
  if (!(Date.parse(closes) <= Date.parse(settlesBy))) throw new Error("settlesBy must be at or after closes");
  // The version of the declaration the proposal is published under, if it is
  // a later one. A version-1 proposal's line has nothing added, so every
  // line written before versions existed keeps its hash.
  if (declarationVersion !== undefined && !(Number.isInteger(declarationVersion) && declarationVersion >= 1)) {
    throw new Error("declarationVersion, if given, must be a whole number from 1");
  }
  const tail = declarationVersion > 1 ? `|v${declarationVersion}` : "";
  return `${instance}|proposal|${destination}|${requiresMinor}|${currency}|${document}|${opens}|${closes}|${settlesBy}${tail}`;
}

/** The hash a commitment names, and the only thing that identifies a proposal. */
export function proposalHash(fields) {
  return hex(sha256(utf8(proposalLine(fields))));
}

/** A published proposal's fields, in the shape proposalLine takes. */
export function fieldsOf(p, instance) {
  return {
    instance, destination: p.destination, requiresMinor: p.requires, currency: p.currency,
    document: documentHash(p.text ?? ""), opens: p.opens, closes: p.closes, settlesBy: p.settles_by,
    declarationVersion: p.declaration_version,
  };
}

/** The version of the declaration a proposal is published under: the founding one unless it names another. */
export function proposalVersion(p, crowdlock) {
  return Number.isInteger(p?.declaration_version) ? p.declaration_version : crowdlock.declaration.version;
}

// Minor units per currency (ISO 4217): most have 100, these have none or 1000.
const NO_MINOR = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THOUSANDTHS = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
/** What `requires` (in minor units of `currency`) comes to in sats, at `price` of the currency for 1 BTC. */
export function targetSats(requiresMinor, currency, price) {
  const per = NO_MINOR.has(currency) ? 1 : THOUSANDTHS.has(currency) ? 1000 : 100;
  return Math.round((requiresMinor / per / price) * 1e8);
}

const isoZ = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v) && !Number.isNaN(Date.parse(v));

/**
 * Check a proposals file against its Crowdlock. Every proposal's hash is
 * recomputed from its own fields and prose, so a file cannot name one
 * proposal and describe another. Whether its destination is attested and old
 * enough is the destinations list's question, checked when committing.
 *
 * @returns {{ ok: boolean, problems: string[], proposals: any[] }}
 */
export function checkProposals(file, crowdlock) {
  const problems = [];
  const instance = crowdlock?.declaration?.sha256;
  if (file?.format !== PROPOSALS_FORMAT) problems.push(`the proposals file is not ${PROPOSALS_FORMAT}`);
  if (file?.instance !== instance) problems.push("the proposals file belongs to a different Crowdlock");
  const list = Array.isArray(file?.proposals) ? file.proposals : (problems.push("proposals must be a list"), []);
  const seen = new Set();
  const good = [];
  list.forEach((p, i) => {
    const where = `proposal ${i + 1}`;
    const bad = (why) => problems.push(`${where}: ${why}`);
    if (typeof p?.title !== "string" || !p.title.trim()) return bad("it has no title");
    if (typeof p.text !== "string" || !p.text.trim()) return bad("it has no text");
    for (const k of ["opens", "closes", "settles_by"]) {
      if (!isoZ(p[k])) return bad(`${k} must be a UTC time like 2026-12-01T00:00:00Z`);
    }
    if (p.declaration_version !== undefined) {
      if (!versionOf(crowdlock, p.declaration_version)) return bad(`it names version ${p.declaration_version} of the declaration, which this Crowdlock does not publish`);
    }
    let hash;
    try { hash = proposalHash(fieldsOf(p, instance)); } catch (e) { return bad(e.message); }
    if (p.hash !== hash) return bad("its hash is not the hash of its own fields and text");
    if (seen.has(hash)) return bad("it is listed twice");
    const gathering = (Date.parse(p.closes) - Date.parse(p.opens)) / DAY;
    const settling = (Date.parse(p.settles_by) - Date.parse(p.closes)) / DAY;
    if (gathering > crowdlock.gathering_window_max_days) return bad(`it gathers for longer than ${crowdlock.gathering_window_max_days} days`);
    if (settling > crowdlock.settlement_window_max_days) return bad(`it settles for longer than ${crowdlock.settlement_window_max_days} days`);
    const t = p.target;
    if (!t || !Number.isInteger(t.sats) || t.sats <= 0 || typeof t.rate !== "string" || !isoZ(t.at)) {
      return bad("its target must give whole sats, the rate used and when");
    }
    // The target is restated as the bitcoin price moves, so it stays out of
    // the hash; but it must be what `requires` comes to at the rate it states.
    // Cutting it then means stating a rate anyone can see is wrong, rather than
    // quietly changing one number.
    const r = /^1 BTC = (\d+(?:\.\d{1,8})?) ([A-Z]{3})$/.exec(t.rate);
    if (!r || r[2] !== p.currency) return bad(`its target's rate must read "1 BTC = <price> ${p.currency}"`);
    // A price of zero, or one too long to be a number, would give an endless
    // or a zero target, which any target would "match".
    const price = Number(r[1]);
    if (!(Number.isFinite(price) && price > 0 && r[1].length <= 20)) return bad("its target's rate must be a real, positive price");
    const expected = targetSats(p.requires, p.currency, price);
    if (!(Number.isSafeInteger(expected) && expected > 0 && Number.isSafeInteger(t.sats) && t.sats > 0)) return bad("its target doesn't come to a real number of sats");
    if (!(Math.abs(t.sats - expected) <= Math.max(1, expected / 100))) {
      return bad(`its target of ${t.sats} sats is not what it requires at the rate it states (${expected} sats)`);
    }
    seen.add(hash);
    good.push({ ...p, hash });
  });
  return { ok: problems.length === 0, problems, proposals: good };
}

/**
 * Where a proposal is in its life, at `now` (ms).
 * "soon" — not open yet; "gathering" — commitments may be added;
 * "settling" — closed for new commitments, the co-signer may complete them;
 * "over" — past settles_by: nothing more can happen.
 */
export function phaseOf(p, now = Date.now()) {
  if (now < Date.parse(p.opens)) return "soon";
  if (now < Date.parse(p.closes)) return "gathering";
  if (now <= Date.parse(p.settles_by)) return "settling";
  return "over";
}

/** Where a proposal's pile is published: beside the proposals file. */
export function pilePath(proposalsPath, hash) {
  if (!HEX64.test(hash)) throw new Error("not a proposal's hash");
  const dir = proposalsPath.includes("/") ? proposalsPath.slice(0, proposalsPath.lastIndexOf("/") + 1) : "";
  return `${dir}commitments/${hash}.json`;
}

/** The shape of a pile file, before each commitment in it is verified. */
export function checkPileShape(file, hash) {
  if (file?.format !== PILE_FORMAT) return { ok: false, reason: `the pile is not ${PILE_FORMAT}` };
  if (file.proposal !== hash) return { ok: false, reason: "the pile is for a different proposal" };
  if (!Array.isArray(file.commitments)) return { ok: false, reason: "commitments must be a list" };
  for (const [i, c] of file.commitments.entries()) {
    if (!isoZ(c?.submitted) || typeof c?.record?.tx !== "string" || c.record.proposal !== hash) {
      return { ok: false, reason: `commitment ${i + 1} is not in the pile's format` };
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The destinations list, browser-safe. The same rules as method/lock/
// commitment.mjs (destinationLine … destinationIsPermitted), held to the same
// results by proposals.test.mjs. spec/destinations-format.md.
// ---------------------------------------------------------------------------


export const ZERO_PREV = "0".repeat(64);

export function destinationLine({ instance, index, op, address, text, added, prev }) {
  if (!HEX64.test(instance ?? "")) throw new Error("instance must be a 64-character hex declaration hash");
  for (const [name, v] of [["text", text], ["address", address]]) {
    if (/[|\n\r]/.test(v)) throw new Error(`${name} may not contain | or a newline`);
  }
  return `${instance}|${index}|${op}|${address}|${text}|${added}|${prev}`;
}

export function destinationHash(entry) {
  return hex(sha256(utf8(destinationLine(entry))));
}

export function attestationStatement(entry) {
  return `I attest destination entry ${entry.index} (sha256:${destinationHash(entry)}).`;
}

/**
 * A destination's stamp on the chain: what a payment's OP_RETURN output
 * carries to prove an entry, with its attestations, existed by the time of
 * the block it is in. spec/destinations-format.md, "The waiting period".
 * It covers the attestations as well as the entry, so nobody without an
 * attestor's key can stamp an entry ahead of time.
 */
export function stampLine(entry) {
  return [destinationHash(entry), ...(entry.attestations ?? []).map((a) => `${a.address}:${a.signature}`)].join("|");
}

export function stampHash(entry) {
  return hex(sha256(utf8(stampLine(entry))));
}

/** The stamp's output script, as hex: OP_RETURN, 32 bytes, the stamp hash. */
export function stampScript(entry) {
  return `6a20${stampHash(entry)}`;
}

/**
 * When an entry was stamped: the block time of its stamp payment, `tx` being
 * the explorer's description of it (/tx/<txid>). Returns { ok, at, reason }.
 */
export function stampedAt(entry, tx) {
  if (!HEX64.test(String(entry?.stamp ?? ""))) return { ok: false, at: null, reason: `entry ${entry?.index} has no stamp on the chain, so when it was published cannot be established` };
  if (!tx || tx.txid !== entry.stamp) return { ok: false, at: null, reason: `entry ${entry.index}'s stamp could not be read from the chain` };
  const want = stampScript(entry);
  if (!(tx.vout ?? []).some((o) => o?.scriptpubkey === want && Number(o?.value) === 0)) {
    return { ok: false, at: null, reason: `entry ${entry.index}'s stamp is a payment that does not carry this entry and its attestations` };
  }
  if (!tx.status?.confirmed || !Number.isInteger(tx.status.block_time)) return { ok: false, at: null, reason: `entry ${entry.index}'s stamp is not in a block yet` };
  return { ok: true, at: tx.status.block_time, reason: "" };
}

/**
 * The stamp payments a check of these addresses needs, read through
 * `getTx(txid)` (the explorer's /tx/<txid>), as { txid: tx }. One that can't
 * be read is null, and the check then refuses that destination.
 */
export async function stampsFor(entries, addresses, getTx) {
  const out = {};
  for (const address of addresses) {
    const added = (entries ?? []).filter((e) => canonicalAddress(e.address) === canonicalAddress(address) && e.op === "add").pop();
    const txid = added?.stamp;
    if (!HEX64.test(String(txid ?? "")) || txid in out) continue;
    try { out[txid] = await getTx(txid); } catch { out[txid] = null; }
  }
  return out;
}

export function attestationsAreValid(entry, { attestors = [], threshold = 1, hrp = "bc" } = {}) {
  if (!Number.isInteger(threshold) || threshold < 1) return { ok: false, reason: "the threshold must be a positive whole number", signers: [] };
  if (attestors.length < threshold) return { ok: false, reason: `the list names ${attestors.length} attestor(s) but requires ${threshold}`, signers: [] };
  const statement = attestationStatement(entry);
  const permitted = new Set(attestors);
  const signers = new Set();
  for (const a of entry.attestations ?? []) {
    const address = String(a?.address ?? "").trim();
    if (!permitted.has(address)) return { ok: false, reason: `entry ${entry.index} is attested by ${address || "nobody"}, who is not a listed attestor`, signers: [...signers] };
    const r = verifyMembership({ address, signature: String(a?.signature ?? ""), message: statement, hrp });
    if (!r.valid) return { ok: false, reason: `entry ${entry.index}: ${address}'s attestation does not verify — ${r.reason}`, signers: [...signers] };
    signers.add(address);
  }
  if (signers.size < threshold) return { ok: false, reason: `entry ${entry.index} has ${signers.size} valid attestation(s) from distinct attestors, needs ${threshold}`, signers: [...signers] };
  return { ok: true, reason: "", signers: [...signers] };
}

export function chainIsIntact(entries, instance = null) {
  let expected = ZERO_PREV;
  // Given the Crowdlock's fingerprint, every entry must carry it; without
  // one, they must at least all carry the same.
  const wanted = instance ?? entries[0]?.instance;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.instance !== wanted) return { ok: false, reason: `entry ${e.index} belongs to a different instance` };
    if (e.index !== i + 1) return { ok: false, reason: `entry at position ${i} has index ${e.index}, expected ${i + 1}` };
    if (e.prev !== expected) return { ok: false, reason: `entry ${e.index} chains to ${String(e.prev).slice(0, 12)}…, expected ${expected.slice(0, 12)}…` };
    expected = destinationHash(e);
  }
  return { ok: true, reason: "" };
}

/**
 * The attestors a Crowdlock's destinations list must be signed by: the ones
 * the Crowdlock's own file names (attestor_keys), as addresses. Never the
 * `attestors` a destinations file lists for itself: a list must not be able
 * to appoint its own attestors, and the rule that an attestor is never a
 * co-signer is checked on the Crowdlock's file.
 */
export function attestorsOf(crowdlock, hrp = { mainnet: "bc", regtest: "bcrt" }[crowdlock?.network] ?? "tb") {
  return {
    attestors: (crowdlock?.attestor_keys ?? []).map((k) => memberAddressForOwnerKey(k, hrp)),
    threshold: crowdlock?.attestor_threshold,
    instance: crowdlock?.declaration?.sha256,
    hrp,
  };
}

export function destinationIsPermitted({ address, entries, opensAt, minimumAgeDays = 7, attestors = null, threshold = null, hrp = "bc", instance = null, stamps = {} }) {
  // The list must be this Crowdlock's own, and it must be checked for
  // attestation: neither is left to the caller to remember.
  if (!HEX64.test(String(instance ?? ""))) return { permitted: false, reason: "no Crowdlock fingerprint was supplied, so the list cannot be tied to this Crowdlock" };
  if (!Array.isArray(attestors) || !Number.isInteger(threshold)) return { permitted: false, reason: "no attestor set was supplied, so the list cannot be checked for attestation" };
  const chain = chainIsIntact(entries, instance);
  if (!chain.ok) return { permitted: false, reason: `the list itself is broken: ${chain.reason}` };
  const mine = entries.filter((e) => canonicalAddress(e.address) === canonicalAddress(address));
  const added = mine.filter((e) => e.op === "add").pop();
  if (!added) return { permitted: false, reason: "not on the published destinations list" };
  const revoked = mine.filter((e) => e.op === "revoke" && e.index > added.index).pop();
  if (revoked) return { permitted: false, reason: `revoked by entry ${revoked.index}` };
  const att = attestationsAreValid(added, { attestors, threshold, hrp });
  if (!att.ok) return { permitted: false, reason: att.reason };
  // Its age is counted from its stamp's block, which nobody can backdate,
  // never from a date written into the file.
  const stamped = stampedAt(added, stamps?.[added.stamp] ?? null);
  if (!stamped.ok) return { permitted: false, reason: stamped.reason };
  const opens = Date.parse(opensAt);
  if (Number.isNaN(opens)) return { permitted: false, reason: "the proposal's opening is not a readable date" };
  const ageDays = (opens - stamped.at * 1000) / 86_400_000;
  // A miner may set a block's time up to two hours ahead, so a stamp can look
  // younger than it is, never older. With no waiting period, being in a block
  // is enough.
  if (minimumAgeDays > 0 && !(ageDays >= minimumAgeDays)) return { permitted: false, reason: `only ${ageDays.toFixed(1)} days old at the proposal's opening, needs ${minimumAgeDays}` };
  return { permitted: true, reason: "" };
}

/**
 * The next entry to add to a destinations list, unsigned. Its attestations
 * are added by the attestors, then it is stamped on the chain (`stamp`, the
 * stamp payment's txid). `at` is the time written as `added`.
 */
export function nextDestination(file, { address, text, now = new Date() }) {
  const entries = file?.entries ?? [];
  const at = new Date(Math.floor(now.getTime() / 1000) * 1000).toISOString().replace(".000Z", "Z");
  const entry = {
    instance: file.instance, index: entries.length + 1, op: "add", address: canonicalAddress(address), text: String(text).trim(),
    added: at, prev: entries.length ? destinationHash(entries[entries.length - 1]) : ZERO_PREV,
  };
  destinationLine(entry); // refuses a | or a newline
  return { entry, at };
}

// ---------------------------------------------------------------------------
// Commitments on the relays: the same Nostr kind as registrations and locks,
// tagged with the Crowdlock and the proposal so they can be collected.
// ---------------------------------------------------------------------------

export const PROPOSAL_TAG = "y";
const RECORD_KIND = 3713; // records.mjs

/** A commitment (the owner's half) or a completed one (the co-signer's), as a Nostr event template. */
export function commitmentEventTemplate({ type, proposal, record, tx, notice }, fingerprint, createdAt) {
  if (type !== "commitment" && type !== "completed" && type !== "notice") throw new Error("type must be commitment, completed or notice");
  if (!HEX64.test(proposal)) throw new Error("not a proposal's hash");
  return {
    kind: RECORD_KIND, created_at: createdAt,
    tags: [["x", fingerprint], [PROPOSAL_TAG, proposal], ["t", "crowdlock"]],
    content: JSON.stringify(type === "commitment" ? { crowdlock: fingerprint, type, proposal, record }
      : type === "completed" ? { crowdlock: fingerprint, type, proposal, tx }
      : { crowdlock: fingerprint, type, proposal, notice }),
  };
}

/** Read one back, or null. Says nothing about whether it is valid. */
export function commitmentFromEvent(event, fingerprint, proposal) {
  if (!event || event.kind !== RECORD_KIND || typeof event.content !== "string" || event.content.length > 8000) return null;
  const tags = Array.isArray(event.tags) ? event.tags : [];
  if (!tags.some((t) => t[0] === "x" && t[1] === fingerprint) || !tags.some((t) => t[0] === PROPOSAL_TAG && t[1] === proposal)) return null;
  let c;
  try { c = JSON.parse(event.content); } catch { return null; }
  if (!c || c.crowdlock !== fingerprint || c.proposal !== proposal) return null;
  if (c.type === "commitment" && c.record?.proposal === proposal && typeof c.record?.tx === "string") return { type: "commitment", record: c.record, at: event.created_at };
  if (c.type === "completed" && typeof c.tx === "string" && /^[0-9a-f]+$/.test(c.tx)) return { type: "completed", tx: c.tx, at: event.created_at };
  if (c.type === "notice" && typeof c.notice?.address === "string" && typeof c.notice?.signature === "string") {
    return { type: "notice", notice: { address: c.notice.address, signature: c.notice.signature }, at: event.created_at };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The pile: the commitments posted for a proposal (spec/proposal-and-
// settlement.md, "Where the pile lives"). Every reader — the app, the
// co-signer, a website — checks every commitment in full before counting or
// completing it (pile.mjs adds them up).
// ---------------------------------------------------------------------------

/**
 * How long after a proposal closes a commitment posted before the close may
 * still be taken, measured by when a reader first sees it, not by the time its
 * poster wrote on it, which anyone can set. (For a Crowdlock kept in a
 * repository; see pile.mjs, noRepository.)
 */
export const LATE_GRACE = 3600;

/** May a commitment still be taken into this proposal's pile at `nowSeconds`, whatever it says of itself? */
export function stillTakingCommitments(proposal, nowSeconds) {
  return nowSeconds < Date.parse(proposal.closes) / 1000 + LATE_GRACE;
}

/**
 * A posted commitment record, reduced to the parts a commitment has and
 * nothing else, or null if it has not got them. Anybody can post a record,
 * and the owner's signature covers only the payment: everything beside it
 * (the lock's terms, the remainder lock, anything else a poster adds) is the
 * poster's own. So what is judged, told apart from copies, and kept is this
 * and only this.
 */
export function cleanRecord(r) {
  const L = r?.lock;
  if (!r || typeof r.proposal !== "string" || typeof r.tx !== "string" || !L || typeof L !== "object") return null;
  if (typeof L.address !== "string" || typeof L.owner_pubkey !== "string" || typeof L.cosigner_pubkey !== "string" || !Number.isInteger(L.locktime)) return null;
  const out = { proposal: r.proposal, lock: { address: L.address, owner_pubkey: L.owner_pubkey, cosigner_pubkey: L.cosigner_pubkey, locktime: L.locktime }, tx: r.tx };
  const R = r.remainder;
  if (R && typeof R === "object" && typeof R.owner_pubkey === "string" && typeof R.cosigner_pubkey === "string" && Number.isInteger(R.locktime)) {
    out.remainder = { owner_pubkey: R.owner_pubkey, cosigner_pubkey: R.cosigner_pubkey, locktime: R.locktime };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Commitments that are only on the relays.
//
// Anybody can post to the relays. A stranger could post hundreds naming
// made-up locks, and if a reader asked the block explorer about each, the
// explorer would turn it away before it reached a real one. So a reader looks
// only at these: from a real lock on this
// register, by a member who may back the proposal, a few per lock.
// ---------------------------------------------------------------------------

export const RELAY_ONLY_PER_LOCK = 20;

/**
 * Of what was found on the relays for a proposal, what a reader goes on to
 * check. Completions and notices pass through. A commitment passes only if
 * it is not already in the repository's pile (`inPile`, by its payment's
 * text), its lock is a genuine lock on the register with the same terms, and
 * that lock has not already had RELAY_ONLY_PER_LOCK looked at. Each is
 * reduced to the parts a commitment has (cleanRecord) and marked `relayOnly`.
 */
export function relayOnlyCommitments(found, { crowdlock, register, inPile = new Set(), hrp = hrpFor(crowdlock?.network), proposal = null }) {
  const locks = new Map();
  for (const lock of register?.locks ?? []) {
    if (lockIsGenuine(lock, { crowdlock, register, hrp }).ok) locks.set(String(lock.address).toLowerCase(), lock);
  }
  const perLock = new Map();
  const seen = new Set();
  const out = [];
  for (const it of found ?? []) {
    if (it?.type !== "commitment") { out.push(it); continue; }
    const r = cleanRecord(it.record);
    if (!r || inPile.has(r.tx)) continue;
    const address = r.lock.address.toLowerCase();
    const on = locks.get(address);
    if (!on || on.owner_pubkey !== r.lock.owner_pubkey || on.cosigner_pubkey !== r.lock.cosigner_pubkey || on.locktime !== r.lock.locktime) continue;
    // Posted while the proposal was gathering, and by a member who may back
    // it.
    if (proposal) {
      // To the second: the hour's grace after closing is for seeing a post
      // made before closing, never for a post made after it.
      if (!(Number.isFinite(it.at) && it.at >= Date.parse(proposal.opens) / 1000 && it.at < Date.parse(proposal.closes) / 1000)) continue;
      if (!commitmentEligible(r, { crowdlock, register, proposal, hrp }).ok) continue;
    }
    const key = JSON.stringify(r);
    if (seen.has(key)) continue;
    seen.add(key);
    const n = perLock.get(address) ?? 0;
    if (n >= RELAY_ONLY_PER_LOCK) continue;
    perLock.set(address, n + 1);
    out.push({ ...it, record: r, relayOnly: true });
  }
  return out;
}

/**
 * May this commitment back this proposal? The same answer for the
 * app, the website and the co-signer's final check, which all call this. Its
 * lock must be on the register with exactly these terms and
 * genuine, and the lock's owner, re-derived from its key, must be a member
 * whose own signature on the declaration version this proposal was published
 * under checks. Returns { ok, reason }.
 */
export function commitmentEligible(record, { crowdlock, register, proposal, hrp = hrpFor(crowdlock?.network) }) {
  const no = (reason) => ({ ok: false, reason });
  const L = record?.lock;
  if (!L || typeof L.address !== "string") return no("it names no lock");
  const on = (register?.locks ?? []).find((l) => String(l.address).toLowerCase() === L.address.toLowerCase());
  if (!on) return no("its lock is not on this Crowdlock's register");
  if (on.owner_pubkey !== L.owner_pubkey || on.cosigner_pubkey !== L.cosigner_pubkey || on.locktime !== L.locktime) return no("its lock's terms are not the register's");
  const g = lockIsGenuine(on, { crowdlock, register, hrp });
  if (!g.ok) return no(`its lock doesn't count: ${g.reason}`);
  const needs = proposalVersion(proposal, crowdlock);
  if (!hasSignedVerified(memberAddressForOwnerKey(L.owner_pubkey, hrp), needs, { crowdlock, register, hrp })) {
    return no(`its owner has not signed version ${needs} of the declaration, which this proposal was published under`);
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The co-signer's failure notice (spec: "Failure"). A signed statement that a
// proposal did not reach its target and that none of its commitments will be
// completed. Like the other signed sentences, the English is a protocol
// constant: it is rebuilt byte for byte to check the signature, so it must
// never be translated.
// ---------------------------------------------------------------------------

export function noticeStatement(hash) {
  if (!HEX64.test(hash)) throw new Error("not a proposal's hash");
  return `I declare proposal ${hash} dead: it did not reach its target, and I will complete none of its commitments.`;
}

/**
 * Is this a genuine notice for this proposal? It must be signed by the key of
 * the Crowdlock's newest co-signer key, the last listed (its native segwit
 * address). An older key stays listed only so that locks made with it still
 * count; once replaced it says nothing about proposals, so a key retired
 * because it was lost or stolen can't declare one dead.
 * `addressOf(pubkey)` gives that address (memberAddressForOwnerKey in verify.mjs).
 */
export function noticeIsGenuine(notice, { crowdlock, hash, hrp, addressOf }) {
  const keys = crowdlock.cosigner_keys ?? [];
  if (!keys.length || notice?.address !== addressOf(keys[keys.length - 1], hrp)) return { ok: false, reason: "it is not signed by this Crowdlock's current co-signer key" };
  const r = verifyMembership({ address: notice.address, signature: notice.signature, message: noticeStatement(hash), hrp });
  return r.valid ? { ok: true, reason: "" } : { ok: false, reason: `its signature does not verify — ${r.reason}` };
}
