// Rebuilding a Crowdlock's register from its records, with no inbox.
//
// Until December 2026 one relay inbox (a scheduled job in the Crowdlock's
// repository) read the relays and wrote the register file, and readers
// fetched that file from the Crowdlock's website. When the host switched the
// repository off, the register went with it.
//
// Everything in a register is a signed record anybody can check: a member's
// signature over the declaration, and a lock whose terms make its address.
// So any phone holding the records can rebuild the register itself, and get
// the same answer as any other phone holding the same records. This file does
// that, and turns a register back into records, so a phone that has a
// register can post its records again and keep them alive on the relays
// (relays drop posts after about 90 days).
//
// What it checks is what a reader already checks (crowdlock.mjs,
// lockrecord.mjs): every signature against the declaration version it names,
// every lock's address against its terms and co-signer. It does not judge
// a record as a new submission (whether a lock was offered today, whether
// its co-signer key has since been retired): a register rebuilt in a year's
// time must still hold the locks made today. What a lock holds is read from
// the chain by whoever counts, as before.
//
// Pure: no network, no clock.

import { membershipStatement, versionsOf } from "./crowdlock.mjs";
import { verifyMembership } from "./verify.mjs";
import { lockIsGenuine, hrpFor, lockLine } from "./lockrecord.mjs";

/** The most records one rebuild will judge (put those already trusted first), and the most locks one member may hold on it, signed and unsigned each. */
export const MOST_RECORDS = 20000;
export const MOST_LOCKS_PER_MEMBER = 500;
/** The most locks taken that nobody signed and this reader has never seen holding bitcoin: for one member, and in all. */
export const MOST_UNPROVEN_PER_MEMBER = 20;
export const MOST_UNPROVEN = 200;

const day = (at) => (Number.isFinite(at) && at > 0 ? new Date(at * 1000).toISOString().slice(0, 10) : null);
const lower = (a) => String(a ?? "").trim().toLowerCase();
const dateSeconds = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) / 1000 : null);

/**
 * The records a register is made of, each with the date it carries, so they
 * can be posted again or merged with what the relays hold.
 * Returns [{ record, at }], records in the shape posted to relays (see
 * recordFromEvent in records.mjs), at in unix seconds or null.
 */
export function recordsFromRegister(register) {
  const out = [];
  for (const m of Array.isArray(register?.members) ? register.members : []) {
    out.push({ record: { type: "join", address: m.address, signature: m.signature }, at: dateSeconds(m.signed) });
    for (const x of Array.isArray(m.also_signed) ? m.also_signed : []) {
      out.push({ record: { type: "join", address: m.address, signature: x.signature }, at: dateSeconds(x.signed) });
    }
  }
  for (const l of Array.isArray(register?.locks) ? register.locks : []) {
    const record = { type: "lock", owner_pubkey: l.owner_pubkey, cosigner_pubkey: l.cosigner_pubkey, locktime: l.locktime, address: l.address };
    if (typeof l.owner_signature === "string") record.owner_signature = l.owner_signature;
    out.push({ record, at: dateSeconds(l.submitted) });
  }
  return out;
}

/**
 * A register, rebuilt from records found anywhere (relays, a saved register,
 * a file sent by hand).
 *
 *   items      [{ record, at }]: records as recordFromEvent gives them, with
 *              the time each was first seen (a Nostr event's created_at, or a
 *              saved register's date). Any order, duplicates fine.
 *   crowdlock  the Crowdlock's file, already checked
 *
 * Members: every address with a signature that checks against one of the
 * declaration's versions. Its lowest version is the one it joined with; the
 * others are recorded as also signed. Numbered by when each joined (earliest
 * time any copy of its record carries), then by address, so every phone
 * holding the same records gives the same numbers. A record's time is said
 * by whoever posted it, so a number is a convenience, never proof of order.
 *
 * Locks: every record whose terms make its address, under one of the
 * Crowdlock's co-signer keys, owned by a member. Whether it holds anything is
 * for the chain to say.
 *
 * Anybody can post a record of a lock in a member's name: the terms use only
 * public keys. Every lock listed costs each reader a question to the chain, so
 * a lock nobody signed, and which this reader has never seen holding bitcoin
 * (`proven`), is one of a limited number: when there are more, a different few
 * each time, so that junk can't keep a real one waiting for ever. A lock its
 * owner signed, or one seen holding bitcoin, is never crowded out by those.
 *
 *   proven  the terms of locks this reader has seen holding bitcoin
 *           (locksSeen in release.mjs), a list or { locks }
 *
 *   most    how many records to judge, when a computer can do more than a phone
 *
 * Returns { register, refused: [{ record, reason }], left }: `left` is how many
 * records past `most` were not looked at. A caller must say so: some may be
 * real members.
 */
export function rebuildRegister(items, crowdlock, { proven = /** @type {any} */ (null), random = Math.random, most = MOST_RECORDS } = {}) {
  const hrp = hrpFor(crowdlock?.network);
  const refused = [];
  const versions = versionsOf(crowdlock);
  const statements = versions.map((v) => ({ version: v.version, text: membershipStatement(crowdlock, v.version) }));
  const list = (Array.isArray(items) ? items : []).slice(0, most);
  const left = (Array.isArray(items) ? items.length : 0) - list.length;

  // Signatures: each checked once, against each version until one fits.
  const byAddress = new Map();   // address -> Map(version -> { signature, at })
  const checked = new Map();     // address|signature -> version or null
  for (const { record: r, at } of list) {
    if (r?.type !== "join") continue;
    const address = lower(r.address), signature = String(r.signature ?? "").trim();
    if (!address || !signature || address.length > 120 || signature.length > 200) { refused.push({ record: r, reason: "not a well-formed signature" }); continue; }
    const key = `${address}|${signature}`;
    if (!checked.has(key)) {
      let version = null;
      for (const s of statements) {
        try { if (verifyMembership({ address, signature, message: s.text, hrp }).valid) { version = s.version; break; } } catch {}
      }
      checked.set(key, version);
      if (version === null) refused.push({ record: r, reason: "its signature doesn't check against any version of the declaration" });
    }
    const version = checked.get(key);
    if (version === null) continue;
    const mine = byAddress.get(address) ?? new Map();
    const before = mine.get(version);
    const when = Number.isFinite(at) ? at : Infinity;
    if (!before || when < before.at) mine.set(version, { signature, at: when });
    byAddress.set(address, mine);
  }

  const joined = [...byAddress.entries()].map(([address, sigs]) => {
    const ordered = [...sigs.entries()].sort((a, b) => a[0] - b[0]);
    const [joinVersion, first] = ordered[0];
    const since = Math.min(...[...sigs.values()].map((s) => s.at));
    return { address, joinVersion, first, others: ordered.slice(1), since };
  }).sort((a, b) => a.since - b.since || a.address.localeCompare(b.address));

  const members = joined.map((j, i) => {
    const m = { n: i + 1, address: j.address, signature: j.first.signature, signed: day(j.since === Infinity ? null : j.since) };
    if (j.joinVersion !== crowdlock.declaration.version) m.version = j.joinVersion;
    if (j.others.length) m.also_signed = j.others.map(([version, s]) => ({ version, signature: s.signature, signed: day(s.at === Infinity ? null : s.at) }));
    return m;
  });
  const register = {
    format: 1,
    declaration: { sha256: crowdlock.declaration.sha256, statement: membershipStatement(crowdlock, crowdlock.declaration.version) },
    members,
    locks: [],
  };

  // Locks, earliest first, each address once; a copy with its owner's
  // signature is kept over one without.
  const locks = new Map();
  for (const { record: r, at } of [...list].filter((x) => x.record?.type === "lock").sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || lower(a.record.address).localeCompare(lower(b.record.address)) || (typeof b.record.owner_signature === "string") - (typeof a.record.owner_signature === "string"))) {
    const lock = { address: lower(r.address), owner_pubkey: lower(r.owner_pubkey), cosigner_pubkey: lower(r.cosigner_pubkey), locktime: r.locktime };
    const g = lockIsGenuine(lock, { crowdlock, register, hrp });
    if (!g.ok) { refused.push({ record: r, reason: g.reason }); continue; }
    if (!g.member) { refused.push({ record: r, reason: "its owner is not a member" }); continue; }
    // An owner's signature over the lock is optional; one that is there
    // must check, or it is left off (the lock itself still stands).
    let ownerSignature = null;
    if (typeof r.owner_signature === "string") {
      try { if (verifyMembership({ address: g.owner, signature: r.owner_signature, message: lockLine(crowdlock.declaration.sha256, lock), hrp }).valid) ownerSignature = r.owner_signature; } catch {}
    }
    const before = locks.get(lock.address);
    if (before) {
      if (!before.owner_signature && ownerSignature) before.owner_signature = ownerSignature;
      continue;
    }
    const entry = {
      ...lock, member: g.owner,
      unlocks: crowdlock.network === "regtest" ? null : new Date(lock.locktime * 1000).toISOString().slice(0, 10),
      submitted: day(at),
    };
    if (ownerSignature) entry.owner_signature = ownerSignature;
    locks.set(lock.address, entry);
  }
  const termsKey = (l) => `${lower(l?.owner_pubkey)}|${lower(l?.cosigner_pubkey)}|${l?.locktime}`;
  const seenHeld = new Set((Array.isArray(proven) ? proven : proven?.locks ?? []).map(termsKey));
  const kindOf = (l) => (l.owner_signature ? "signed" : seenHeld.has(termsKey(l)) ? "proven" : "unproven");
  // Which of the unproven to take: all of them, unless there are too many.
  const unproven = [...locks.values()].filter((l) => kindOf(l) === "unproven");
  const each = new Map();
  for (const l of unproven) each.set(l.member, (each.get(l.member) ?? 0) + 1);
  const taken = new Set();
  if (unproven.length > MOST_UNPROVEN || [...each.values()].some((n) => n > MOST_UNPROVEN_PER_MEMBER)) {
    const mixed = unproven.map((l) => ({ l, r: random() })).sort((a, b) => a.r - b.r).map((x) => x.l);
    const had = new Map();
    // One for each member in turn, so junk naming one can't use up the rest's.
    const turn = mixed.map((l) => { const n = had.get(l.member) ?? 0; had.set(l.member, n + 1); return { l, n }; })
      .filter((x) => x.n < MOST_UNPROVEN_PER_MEMBER).sort((a, b) => a.n - b.n);
    for (const x of turn.slice(0, MOST_UNPROVEN)) taken.add(x.l);
  } else for (const l of unproven) taken.add(l);
  const perMember = new Map();
  for (const l of locks.values()) {
    const kind = kindOf(l);
    if (kind === "unproven") {
      if (taken.has(l)) register.locks.push(l);
      else refused.push({ record: l, reason: "more unsigned locks were posted than are looked at in one go; signing its record settles it" });
      continue;
    }
    const n = (perMember.get(`${l.member} ${kind}`) ?? 0) + 1;
    perMember.set(`${l.member} ${kind}`, n);
    if (n > MOST_LOCKS_PER_MEMBER) { refused.push({ record: l, reason: `its owner already has ${MOST_LOCKS_PER_MEMBER} locks on the register` }); continue; }
    register.locks.push(l);
  }
  return { register, refused, left };
}
