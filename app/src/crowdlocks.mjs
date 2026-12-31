// Loading and checking Crowdlocks. Network code only: nothing here sees a key.
//
// A Crowdlock IS its signed rules (spec/signed-file.md): one file, signed by
// its newest co-signer key and numbered, posted on public relays and kept on
// every phone that follows it. There is no other way to run one: a website
// never says what a Crowdlock's rules are (James, 21 December 2026).
//
// The app starts with none (James, 31 December 2026: it belongs to no one
// Crowdlock). A fan adds one by its link or finds it on the relays. Every one is
// checked here, before the app shows it or lets anybody sign anything:
//
//   * its rules are signed by a co-signer key this phone has reason to trust
//   * the file is complete and coherent
//   * its declaration really hashes to the fingerprint the file claims
//   * every member and lock on its register is a record that checks out
//
// One that fails is refused, with the reason shown. We decide nothing about
// which exist. (For two, PINNED and ANCHORS below hold the name older phones
// filed them under and their newest key: protection, not a listing.)

import { chooseFile, signerOf } from "../../method/js/rulebook.mjs";
import { rebuildRegister, recordsFromRegister } from "../../method/js/rebuild.mjs";
import { checkCrowdlock, checkRegisterFiles, membershipStatement, versionsOf, currentVersion, signedVersions, hasSigned } from "../../method/js/crowdlock.mjs";
import { proposalVersion, stampsFor, destinationHash } from "../../method/js/proposals.mjs";
import { checkProposals, PROPOSALS_FORMAT } from "../../method/js/proposals.mjs";
import { esploraChain, EXPLORERS, BACKUP_EXPLORERS } from "./wallet/esplora.mjs";
import { earlyReleases, readHistory, clocksFor, locksToWatch as watchLocks, locksSeen as seenLocks, everHeld } from "../../method/js/release.mjs";
import { checkCosignerXpubs, isPublicKey, keyFromXpub, xpubForKey, NETWORKS } from "./wallet/core.mjs";
import { lockIsGenuine, hrpFor } from "../../method/js/lockrecord.mjs";
import { runsLongEnough, keyWasInUse } from "../../method/js/counted.mjs";
import { newestCount, isLarge, LARGE, entryAt, entriesOf } from "../../method/js/tally.mjs";
import { memberOf } from "../../method/js/records.mjs";

// The prefix a Crowdlock's addresses carry, as the wallet knows its network.
const lockHrp = (crowdlock) => NETWORKS[crowdlock?.network]?.network?.bech32 ?? hrpFor(crowdlock?.network);

// This build's starting list and counting-rule link live in ./build.mjs, the
// one file that differs between builds of the app.
export { COUNTING_RULE_URL, MOVED_ADDRESSES } from "./build.mjs";
import { MOVED_ADDRESSES } from "./build.mjs";
import { movedUrl } from "./moves.mjs";

// Links are handled as plain text rather than with URL objects: a phone's
// JavaScript engine has an incomplete URL implementation, and these few rules
// are all that is needed.
const LINK = /^https:\/\/[^\s/?#]+\/[^\s]*$/;
const stripQuery = (u) => u.split(/[?#]/)[0];

// A website may hold a spare copy of the members' records (spareRecords). It
// is given a time limit and a size limit: one that never answers, or answers
// without end, costs nothing but that copy.
const SPARE_WAIT_MS = 8000;
const REGISTER_FILE = 50000000; // grows with the members
// No Crowdlock needs more versions of its declaration than this.
const MOST_VERSIONS = 50;

/** One file, within the limits: { ok, status, text }. Throws on silence or an oversized file. */
async function getLimited(fetchImpl, u, maxChars, limitMs) {
  const stop = typeof AbortController === "function" ? new AbortController() : null;
  let timer;
  const silence = new Promise((_, reject) => { timer = setTimeout(() => { stop?.abort(); reject(new Error(`${u} didn't answer within ${limitMs / 1000} seconds`)); }, limitMs); });
  try {
    return await Promise.race([silence, (async () => {
      const r = await fetchImpl(u, { cache: "no-store", ...(stop ? { signal: stop.signal } : {}) });
      if (!r.ok) return { ok: false, status: r.status, text: "" };
      const declared = Number(r.headers?.get?.("content-length") ?? 0);
      if (declared > maxChars) throw new Error(`${u} is too large to be what it says it is`);
      const text = await r.text();
      if (text.length > maxChars) throw new Error(`${u} is too large to be what it says it is`);
      return { ok: true, status: r.status, text };
    })()]);
  } finally { clearTimeout(timer); }
}

/**
 * The Crowdlocks this app ships with: declaration fingerprint → the name the
 * phone files each under. The names are the addresses they had when they lived
 * on websites, kept because every phone's saved locks are filed under them.
 */
export const PINNED = {
  "3a0a0bca96ec2161d98ff9da05ae885d6b8d68e55ed412bc85dcc7fb16209b96": "https://thekopfund.org/crowdlocks/kop-fund.json",
  "29f943a5bf2c110200cb33d0299b00960b19f10f1942d14699aec154b39316df": "https://crowdlock.org/crowdlocks/kop-fund-testnet4.json",
};

// ---------------------------------------------------------------------------
// Signed files (spec/signed-file.md)
//
// Authority starts from a co-signer key the app already trusts: the one it
// ships with for the Crowdlocks below, the one in the link a person opened, or
// the signer of the last signed file this phone accepted. The newest genuine
// file wins wherever it was found.
// ---------------------------------------------------------------------------

/** The co-signer key authority starts from, for the Crowdlocks this app ships with: declaration fingerprint → key. */
export const ANCHORS = {
  // The Kop Fund's co-signer key since revision 2 (21 December 2026), handed
  // over to from its November key 03811ead…, which is retired and treated as
  // exposed. Starting from the newest key means a fork signed with the old one
  // is never believed (spec/signed-file.md: apps ship with the newest key).
  "3a0a0bca96ec2161d98ff9da05ae885d6b8d68e55ed412bc85dcc7fb16209b96": "03f67aa138fa7e80b590f4fa941534a641aea1d73c6cd2cad26afcf84e4a015149",
  "29f943a5bf2c110200cb33d0299b00960b19f10f1942d14699aec154b39316df": "022d292cdd06b930b79f74167f14727645aa06c439323e6e4c00070524b9a80341",
};

/** Relays asked for a signed file before the phone knows a Crowdlock's own. */
export const DEFAULT_RELAYS = [
  "wss://relay.ditto.pub", "wss://nos.lol", "wss://nostr.data.haus", "wss://purplerelay.com",
  "wss://relay.primal.net", "wss://no.str.cr", "wss://nostr.mom",
];

let signedFiles = null;
/**
 * Set once by the app at start: where signed files are kept and how relays
 * are read. { load(fp), save(fp, url, bundle), fingerprintFor(url), fetch(fp, relays),
 * records(fp, relays), mostRecords (how many of them to judge), repost(fp, jobs, onRelay), postFile(bundle, relays, options),
 * sendAgain(jobs, onRelay, options), keepOwnPost(proposal, event),
 * counts(fp, relays), page(name, relays): the co-signer's count of a very large one,
 * loadRegister(fp), saveRegister(fp, r), lastRepost(what), setLastRepost(what, t), seenLocks(url): what locksSeen returned }.
 */
export function connectSignedFiles(impl) { signedFiles = impl; }

function pinnedFingerprintFor(url) {
  return Object.keys(PINNED).find((fp) => sameLink(PINNED[fp], url)) ?? null;
}

/**
 * The newest genuine signed file for a Crowdlock, from this phone and its
 * relays, or null if it has none. { bundle, revision, signer, file,
 * declarationText, versionTexts } or { conflict: problem }.
 */
async function newestSignedFile(fingerprint, relays, { anchor: forced = null, bundles: given = null, peek = false } = {}) {
  if ((!signedFiles && !given) || !fingerprint) return null;
  // (peek: Find looking at one candidate, with the key and copies it found.
  // Nothing on this phone is used or changed.)
  let stored = null;
  if (!peek && signedFiles) { try { stored = await signedFiles.load(fingerprint); } catch {} }
  // Built in first, then the last signed file this phone accepted, then the
  // co-signer key from the link it was opened by.
  let linked = null;
  if (!forced && !ANCHORS[fingerprint] && !stored && signedFiles?.loadAnchor) { try { linked = await signedFiles.loadAnchor(fingerprint); } catch {} }
  // The key in the newest link opened here: it only settles which side of a fork is real (chooseFile).
  let newestLink = ANCHORS[fingerprint] ?? null;
  if (!newestLink && !peek && signedFiles?.loadNewestLink) { try { newestLink = await signedFiles.loadNewestLink(fingerprint); } catch {} }
  const anchor = forced ?? ANCHORS[fingerprint] ?? (stored ? signerOf(stored.file) : null) ?? linked;
  if (!anchor) return null;
  const asked = [...new Set([...(relays ?? []), ...(stored?.file?.relays ?? []), ...DEFAULT_RELAYS])];
  let found = given ?? [];
  if (!given) { try { found = await signedFiles.fetch(fingerprint, asked); } catch {} }
  const pick = chooseFile(found, { anchor, fingerprint, current: stored, linked: newestLink });
  if (!pick.ok) return pick.conflict ? { conflict: pick.problems[0] } : null;
  // byRelay: what each relay holds, to keep these rules there.
  return { ...pick.chosen, newer: pick.newer, byRelay: found.byRelay ?? [] };
}

// The addresses this phone's own wallets join with. In a very large Crowdlock
// only their records are read, and the co-signer's count gives the totals.
const ours = new Set();
/** Note one of this phone's own addresses. */
export function noteOwnAddress(address) { if (typeof address === "string" && address) ours.add(address.toLowerCase()); }

/** The number of a Crowdlock's newest signed rules, from its relays and this phone, or null if they can't be read. */
export async function newestRevision(fingerprint) {
  const s = await newestSignedFile(fingerprint, null);
  return s && !s.conflict ? s.revision : null;
}

// Keeping a Crowdlock on its relays. Relays drop posts, the soonest of ours
// after about a month, and one can miss a post that the others have. So once a
// day a phone that opens a Crowdlock looks at each relay by itself, and posts
// again whatever that relay lacks or has only in an old copy: the signed rules
// (Find reads Crowdlocks from the relays, so rules that fade from them fade
// from Find) and the members' records.
const CHECK_EVERY = 86400;
const LOOK_AGAIN = 3600; // when a relay couldn't be read to the end, as on a slow connection
const POST_AGAIN_AFTER = 21 * 86400;
// A relay that takes posts and doesn't show them would be sent them every day.
const SAME_RELAY_AGAIN = 3 * 86400;
const MOST_REPOSTS = 200; // to one relay in one go

/**
 * What to post again and where: [{ url, items }].
 *   urls     the relays it belongs on
 *   byRelay  what was read from each: [{ url, complete, posted }] (relays.mjs)
 *   items    [{ key, ... }], everything that should be there
 * A relay read to the end is given what it lacks. One that wasn't may hold what
 * it didn't show, so it is given only what no relay has a recent copy of.
 */
export function repostPlan(urls, byRelay, items, now) {
  const fresh = (posted, key) => (posted?.get(key) ?? 0) >= now - POST_AGAIN_AFTER;
  const read = new Map((byRelay ?? []).map((r) => [r.url, r]));
  const somewhere = new Set(items.filter(({ key }) => (byRelay ?? []).some((r) => fresh(r.posted, key))).map((x) => x.key));
  return [...new Set([...urls, ...read.keys()])].map((url) => {
    const r = read.get(url);
    return { url, items: items.filter(({ key }) => !fresh(r?.posted, key) && (r?.complete || !somewhere.has(key))).slice(0, MOST_REPOSTS) };
  }).filter((job) => job.items.length);
}

const keeping = new Set(); // what is being posted now: a page opened again meanwhile mustn't start a second round

/** Once a day, post again what the relays lack. `items` a list, or a function that makes it once it is needed. `post(jobs, done)` posts, and calls done(url, took) for each relay. */
async function keepAlive(what, urls, byRelay, items, post) {
  if (keeping.has(what)) return;
  keeping.add(what);
  try {
    const now = Math.floor(Date.now() / 1000);
    const last = await signedFiles.lastRepost(what);
    if (last && now - last < CHECK_EVERY) return;
    // No relay answered: no connection, most likely. Look again next time.
    if (!(byRelay ?? []).some((r) => r.complete || r.posted.size)) return;
    const jobs = [], list = typeof items === "function" ? await items() : items;
    for (const job of repostPlan(urls, byRelay, list, now)) {
      const before = await signedFiles.lastRepost(`${what}|${job.url}`);
      if (!before || now - before >= SAME_RELAY_AGAIN) jobs.push(job);
    }
    if (jobs.length) await post(jobs, async (url, took) => { if (took) await signedFiles.setLastRepost(`${what}|${url}`, now); });
    // A relay not read to the end may still lack something. Counted as looked at,
    // it would wait a day, and on a phone that is always on a slow connection, for ever.
    const all = [...new Set([...urls, ...byRelay.map((r) => r.url)])].every((u) => byRelay.some((r) => r.url === u && r.complete));
    await signedFiles.setLastRepost(what, all ? now : now - CHECK_EVERY + LOOK_AGAIN);
  } catch {}
  finally { keeping.delete(what); }
}

/**
 * Give a purchase's posts back to the relays that lack them (postsToKeep in
 * cosigning.mjs), once a day while it runs. `found` is what fetchCommitments
 * read, `items` makes the posts to keep. The member's own are also kept on
 * this phone, in case every relay drops them.
 */
export function keepPileAlive(crowdlock, proposal, found, items) {
  if (!signedFiles?.sendAgain || !found?.byRelay || !(Date.now() < Date.parse(proposal.settles_by))) return Promise.resolve();
  const relays = [...new Set([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? [])])];
  return keepAlive(`${crowdlock.declaration.sha256}|pile|${proposal.hash}`, relays, found.byRelay, async () => {
    const list = await items();
    for (const x of list) if (x.mine) { try { await signedFiles.keepOwnPost?.(proposal, x.event); } catch {} }
    return list;
  }, (jobs, done) => signedFiles.sendAgain(jobs, done, { until: Date.parse(proposal.settles_by) }));
}

function keepRulesAlive(crowdlock, signed) {
  if (!signedFiles?.postFile || !signedFiles.lastRepost) return;
  const relays = [...new Set([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? []), ...DEFAULT_RELAYS])];
  // Compared whole: a stranger's file with the same number isn't a copy of these.
  keepAlive(`${crowdlock.declaration.sha256}|rules`, relays, signed.byRelay, [{ key: JSON.stringify(signed.bundle) }], async (jobs, done) => {
    const { took = [] } = await signedFiles.postFile(signed.bundle, jobs.map((j) => j.url), { only: true }) ?? {};
    for (const url of took) await done(url, 1);
  });
}

/** Where a signed file's authority starts: the key its first handover is from, or the key that signed it. */
export function originOf(bundle) {
  const h = Array.isArray(bundle?.handovers) ? bundle.handovers : [];
  const k = h.length ? h[0]?.from : signerOf(bundle?.file ?? {});
  return typeof k === "string" ? k.toLowerCase() : null;
}

/**
 * The signed Crowdlocks among files found on the relays: one for each
 * fingerprint and starting key, at its newest genuine revision. Two with the
 * same fingerprint and different keys are both listed: which is real is for
 * the bitcoin locked under each, and the links people share, to say.
 */
export function signedCandidates(bundles, network = null) {
  const groups = new Map();
  for (const b of bundles ?? []) {
    const fp = b?.file?.declaration?.sha256;
    if (typeof fp !== "string" || !/^[0-9a-f]{64}$/.test(fp)) continue;
    if (network && b.file.network !== network) continue;
    let o = null;
    try { o = originOf(b); } catch {}
    if (!o) continue;
    const k = `${fp}|${o}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  const out = [];
  for (const [k, list] of groups) {
    const [fingerprint, anchor] = k.split("|");
    const pick = chooseFile(list, { anchor, fingerprint, linked: ANCHORS[fingerprint] ?? null });
    if (pick.ok) out.push({ fingerprint, anchor, bundles: list, revision: pick.chosen.revision, signer: pick.chosen.signer, name: pick.chosen.bundle.file.name });
  }
  return out;
}

/**
 * A website's spare copy of the members' records, if this Crowdlock's name is
 * a website's address. Only records are read from it, and rebuildRegister
 * checks each one's own signature, so the copy can be missing or old but can't
 * add anybody or change anything. Its rules are never read. [] if it has none.
 */
async function spareRecords(fileUrl, crowdlock, fetchImpl, waitMs) {
  const path = String(crowdlock.register?.registrations ?? "");
  if (!LINK.test(fileUrl) || !/^[\w./-]+\.json$/.test(path) || path.includes("..") || path.startsWith("/")) return [];
  const u = stripQuery(fileUrl), i = u.lastIndexOf("/crowdlocks/");
  const base = i >= 0 ? u.slice(0, i + 1) : u.slice(0, u.lastIndexOf("/") + 1);
  try {
    const r = await getLimited(fetchImpl, base + path, REGISTER_FILE, waitMs);
    return r.ok ? recordsFromRegister(JSON.parse(r.text)) : [];
  } catch { return []; }
}

const LARGE_KNOWN_FOR = 7 * 86400;

/**
 * Do these records, as fetchRecords read them, show a Crowdlock too small to
 * need its co-signer's count? Only if at least half its relays were read to
 * the end: relays that didn't answer prove nothing.
 */
export function tooFewToBeLarge(records) {
  const { byRelay = [], asked = 0 } = records;
  if (!asked || byRelay.filter((r) => r.complete).length * 2 < asked) return false;
  const joined = new Set(), locks = new Set();
  for (const { record: r } of records) if (r.type === "join") joined.add(String(r.address).toLowerCase()); else locks.add(`${r.owner_pubkey}|${r.cosigner_pubkey}|${r.locktime}`);
  return Math.max(joined.size, locks.size) < LARGE;
}

/**
 * The register, rebuilt from every copy of its records this phone can find:
 * the relays, its own last copy, and a website's spare copy. Saves the result,
 * and once a day posts again any record a relay has lost or will soon
 * drop. Null if nothing at all was found.
 */
async function rebuildFromEverywhere(crowdlock, fileUrl, fetchImpl, { peek = false, spareWaitMs = SPARE_WAIT_MS } = {}) {
  const fp = crowdlock.declaration.sha256;
  const relays = [...new Set([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? [])])];
  const saved = await Promise.resolve(signedFiles?.loadRegister?.(fp)).catch(() => null);
  // Too large for a phone to read whole? The co-signer's own count says, and then
  // only this phone's records are asked for. A computer reads it all (mostRecords).
  const read = (members) => Promise.resolve(members && !members.length ? [] : signedFiles?.records?.(fp, relays, undefined, members ? { members } : {})).then((x) => x ?? []).catch(() => []);
  const found = signedFiles?.mostRecords || !signedFiles?.counts ? null
    : newestCount([...await Promise.resolve(signedFiles.counts(fp, relays)).catch(() => []), ...(saved?.count ? [saved.count] : [])], crowdlock);
  let count = found && isLarge(found.count) ? found.count : null, large = saved?.large ?? 0, whole = null;
  // The co-signer's word alone doesn't make it large, or a co-signer could have
  // a small Crowdlock's phones stop adding up for themselves. Once a week the
  // records are read as for any other, and enough of them must be there.
  const today = Math.floor(Date.now() / 1000);
  if (count && !(large > today - LARGE_KNOWN_FOR && large <= today)) {
    whole = await read(null);
    if (tooFewToBeLarge(whole)) count = null; else large = today;
  }
  const members = count ? [...ours] : null;
  const own = ({ record }) => !members || members.includes(memberOf(record));
  const [onRelays, spare, proven] = await Promise.all([
    whole && !count ? whole : read(members),
    peek ? [] : spareRecords(fileUrl, crowdlock, fetchImpl, spareWaitMs),
    // The locks this phone has seen holding bitcoin: junk can't crowd those out.
    Promise.resolve(signedFiles?.seenLocks?.(fileUrl)).catch(() => null),
  ]);
  // What this phone already had goes first: one rebuild judges only so many
  // records, and a flood on the relays must not push those out.
  const items = [
    ...(saved?.registrations ? recordsFromRegister(saved.registrations) : []),
    ...spare,
    ...onRelays.map(({ record, at }) => ({ record, at })),
  ].filter(own);
  // The destinations list travels in the signed rules, each entry still
  // checked against the co-signer key and its stamp on the chain.
  const destinations = crowdlock.destinations ?? emptyDestinations(crowdlock);
  if (!items.length && !saved && !count) {
    // Nobody has joined yet, if enough of its relays answered and none holds a
    // record: a Crowdlock just started, which has to open for its first member.
    // Fewer than half answering proves nothing. Not kept, either way.
    const { answered = 0, asked = 0 } = onRelays;
    if (!asked || answered * 2 < asked) return null;
    return { registrations: rebuildRegister([], crowdlock).register, destinations };
  }
  // The same record from two places is one record: counted twice, it would use
  // up another's place.
  const once = new Map();
  for (const it of items) {
    const key = JSON.stringify(it.record), had = once.get(key);
    if (!had) once.set(key, it);
    else if (Number.isFinite(it.at) && !(had.at <= it.at)) once.set(key, { ...had, at: it.at });
  }
  const { register, left } = rebuildRegister([...once.values()], crowdlock, { proven, most: signedFiles?.mostRecords });
  // Nobody is dropped without a word: every total and every purchase says so,
  // and nothing is completed from a register that isn't whole.
  const incomplete = left > 0 ? "it has more members than can be read here, so some are missing" : null;
  if (peek || !signedFiles?.saveRegister) return { registrations: register, destinations, incomplete, count };
  try { await signedFiles.saveRegister(fp, { registrations: register, destinations, ...(count ? { count: found.content, large } : {}) }); } catch {}

  // Keep them alive. A lock nobody signed and never seen holding bitcoin may be
  // junk: it is left to whoever posted it.
  if (signedFiles.repost && signedFiles.lastRepost) {
    const heldTerms = new Set((Array.isArray(proven) ? proven : proven?.locks ?? []).map((l) => `${l.owner_pubkey}|${l.cosigner_pubkey}|${l.locktime}`));
    const worth = (r) => r.type !== "lock" || !!r.owner_signature || heldTerms.has(`${r.owner_pubkey}|${r.cosigner_pubkey}|${r.locktime}`);
    // In no fixed order, so two phones at it together don't both post the same ones first.
    const mine = recordsFromRegister(register).filter(({ record }) => worth(record))
      .map((x) => ({ ...x, key: JSON.stringify(x.record), r: Math.random() })).sort((a, b) => a.r - b.r);
    keepAlive(fp, relays, onRelays.byRelay, mine, (jobs, done) => signedFiles.repost(fp, jobs, done));
  }
  return { registrations: register, destinations, incomplete, count };
}

/** An empty destinations list for a Crowdlock, as its file describes it. */
export function emptyDestinations(c) {
  return { format: 1, instance: c.declaration.sha256, updated: null, minimum_age_days: c.destination_wait_days, entries: [] };
}

// ---------------------------------------------------------------------------
// Member since (James, 16 December 2026)
//
// A member's date is the block in which money first arrived in any of their
// locks on this Crowdlock: Bitcoin proves it, so nobody can backdate it. The
// date a sign-up record carries is said by whoever posted it, so it isn't
// used. A member who signed but never locked has no date ("Signed, no lock
// yet"); locks are what count. Taking a lock home and locking again doesn't
// change it: the first lock stays the first. Shown as month and year for
// every Crowdlock. Member numbers are no longer shown anywhere: rebuilt from
// records they can shift, and a number that shifts is worse than none.
// ---------------------------------------------------------------------------

const firstArrival = new Map(); // explorer + lock address -> unix seconds; a confirmed first payment never changes

/**
 * When money first arrived, in a block, in any of this member's locks on the
 * register: unix seconds, or null if none ever held any. One question (or a
 * few pages) per lock the first time, remembered after.
 */
export async function memberSince(crowdlock, register, address, fetchImpl = globalThis.fetch) {
  const who = String(address ?? "").toLowerCase();
  const mine = (Array.isArray(register?.locks) ? register.locks : []).filter((l) => String(l.member ?? "").toLowerCase() === who);
  if (!mine.length) return null;
  const chain = chainFor(crowdlock, fetchImpl);
  let earliest = null;
  for (const l of mine) {
    const key = `${explorerFor(crowdlock)} ${l.address}`;
    let at = firstArrival.get(key);
    if (at === undefined) {
      try {
        const h = await readHistory(() => chain.txs(l.address), (last) => chain.txsAfter(l.address, last));
        const times = h.txs
          .filter((t) => t.status?.confirmed && Number.isFinite(t.status?.block_time) && (t.vout ?? []).some((o) => o.scriptpubkey_address === l.address))
          .map((t) => t.status.block_time);
        at = times.length ? Math.min(...times) : null;
        // Only a complete history can say which payment was first.
        if (at !== null && h.complete) firstArrival.set(key, at);
      } catch { at = null; }
    }
    if (at !== null && (earliest === null || at < earliest)) earliest = at;
  }
  return earliest;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Member since November 2026", or "Signed, no lock yet". */
export function memberSinceText(at) {
  if (!Number.isFinite(at)) return "Signed, no lock yet";
  const d = new Date(at * 1000);
  return `Member since ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// ---------------------------------------------------------------------------
// Changing signed rules from the app (James, 18 December
// 2026): publishing a proposal or adding a destination is signing the next
// revision with it in. These build that next revision's rules; the co-signer
// signs them (signFileWith).
// ---------------------------------------------------------------------------

/** The rules of the last signed revision, with this proposal added. Throws if it can't be published. */
export function rulesWithProposal(previousFile, proposal) {
  const { revision: _r, ...rules } = previousFile;
  // A list in the first format (only test Crowdlocks have one) is left behind.
  const file = rules.proposals?.format === PROPOSALS_FORMAT ? rules.proposals : { format: PROPOSALS_FORMAT, instance: rules.declaration.sha256, proposals: [] };
  if (file.proposals.some((p) => p.hash === proposal.hash)) throw new Error("That proposal is already published.");
  const after = { ...file, proposals: [...file.proposals, proposal] };
  const r = checkProposals(after, rules);
  if (r.problems?.length) throw new Error(`That proposal can't be published: ${r.problems.join("; ")}`);
  return { ...rules, proposals: after };
}

/** The destinations list of the last signed revision (or an empty one), to add the next entry to. */
export function destinationsOf(previousFile) {
  return previousFile.destinations ?? emptyDestinations(previousFile);
}

/** The rules of the last signed revision, with this destinations list. */
export function rulesWithDestinations(previousFile, destinations) {
  const { revision: _r, ...rules } = previousFile;
  return { ...rules, destinations };
}

/**
 * The rules with a time against every older co-signer key that has none: a lock
 * first paid after its key was retired doesn't count (counted.mjs). A time once
 * written is never changed.
 */
function withRetirements(rules, now = Math.floor(Date.now() / 1000)) {
  const older = (rules.cosigner_keys ?? []).slice(0, -1), had = rules.cosigner_retired ?? {};
  if (older.every((k) => had[k] !== undefined)) return rules;
  return { ...rules, cosigner_retired: Object.fromEntries(older.map((k) => [k, had[k] ?? now])) };
}

/** The rules with a new co-signer key (and its xpub, if given) added as the newest. Adding never removes one. */
export function rulesWithCosignerKey(previousFile, key, xpub = null, now = undefined) {
  const { revision: _r, ...rules } = previousFile;
  const k = String(key).trim().toLowerCase();
  const keys = rules.cosigner_keys ?? [], xpubs = rules.cosigner_xpubs ?? [];
  const hasKey = keys.some((x) => x.slice(2) === k.slice(2));
  const x = xpub ? String(xpub).trim() : null;
  if (hasKey && (!x || xpubs.includes(x))) throw new Error("This Crowdlock already has that co-signer key.");
  const next = { ...rules, cosigner_keys: hasKey ? keys : [...keys, k] };
  const newXpubs = x && !xpubs.includes(x) ? [...xpubs, x] : xpubs;
  if (newXpubs.length) next.cosigner_xpubs = newXpubs;
  // A key that isn't one, or an xpub for some other key, would leave phones
  // refusing the whole Crowdlock, or a Ledger building locks nobody counts.
  if (!isPublicKey(k)) throw new Error("That isn't a real public key.");
  const xc = checkCosignerXpubs(next);
  if (!xc.ok) throw new Error(`That can't be added: ${xc.problems[0]}`);
  return withRetirements(next, now);
}

/** The rules with a new version of the declaration listed. Its text travels in the bundle beside them. */
export function rulesWithDeclarationVersion(previousFile, { sha256, reason, today }) {
  const { revision: _r, ...rules } = previousFile;
  const later = rules.declaration_versions ?? [];
  if ([rules.declaration, ...later].some((v) => v.sha256 === sha256)) throw new Error("That text is the same as a version already published.");
  const version = (later.length ? later[later.length - 1] : rules.declaration).version + 1;
  return { ...rules, declaration_versions: [...later, { version, file: `declaration-v${version}.txt`, sha256, published: today, reason: String(reason).trim() }] };
}

/** The settings a co-signer can change in signed rules (James, 21 December 2026). Everything else in the file is identity, keys or lists with jobs of their own. */
export const SETTINGS = ["name", "about", "max_commitment_fee", "minimum_counted_lock_sats", "lock_lengths_years",
  "gathering_window_max_days", "settlement_window_max_days", "destination_wait_days", "relays", "spare_relays"];

/**
 * The rules of the last signed revision with some settings changed. Throws,
 * saying why in plain words, if nothing changed or the change would break
 * something already published:
 *  - the fee limit can't come down once there are proposals: commitments
 *    already signed under the old limit would stop counting;
 *  - the destinations' waiting period can't change once there are any: it is
 *    what each was approved under, and what past payments are judged by;
 *  - the gathering and settling limits must still fit every proposal;
 *  - the shortest lock length can't go up: a lock counts only if it runs at
 *    least that long, so locks already made would stop counting;
 *  - the smallest amount that counts can't go up, for the same reason;
 *  - at least one relay must stay, or phones would lose the way from the old
 *    list to the new one.
 * Locks already made are never affected: their terms are in their own script.
 * An older co-signer key with no retirement time on record is given one.
 */
export function rulesWithSettings(previousFile, changes, now = undefined) {
  const { revision: _r, ...rules } = previousFile;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const next = { ...rules };
  let changed = 0;
  for (const [k, v] of Object.entries(changes ?? {})) {
    if (!SETTINGS.includes(k)) throw new Error(`${k} can't be changed here.`);
    if (v === undefined || same(rules[k], v)) continue;
    next[k] = v; changed++;
  }
  if (!changed) throw new Error("Nothing has been changed.");
  if (typeof next.name !== "string" || !next.name.trim()) throw new Error("It needs a name.");
  const proposals = rules.proposals ? checkProposals(rules.proposals, rules).proposals : [];
  if (proposals.length && next.max_commitment_fee < rules.max_commitment_fee) {
    throw new Error("The fee limit can't be lowered once there are proposals: commitments already signed under the old limit would stop counting.");
  }
  const shortest = (l) => Math.min(...(Array.isArray(l) && l.length ? l : [0]));
  if (shortest(next.lock_lengths_years) > shortest(rules.lock_lengths_years)) {
    throw new Error("The shortest lock length can't be taken away: locks already made at that length would stop counting.");
  }
  if (next.minimum_counted_lock_sats > rules.minimum_counted_lock_sats) {
    throw new Error("The smallest amount that counts can't be raised: smaller locks already made would stop counting. It can be lowered.");
  }
  if (next.destination_wait_days !== rules.destination_wait_days) {
    if (next.network === "mainnet" && next.destination_wait_days < 1) throw new Error("A new destination must wait at least 1 day. The wait is what gives members time to see an address they don't know.");
    if ((rules.destinations?.entries ?? []).length) throw new Error("The waiting period can't change once there are destinations: each was approved under it.");
    if (rules.destinations) next.destinations = { ...rules.destinations, minimum_age_days: next.destination_wait_days };
  }
  if (!same(next.relays, rules.relays)) {
    if (!(next.relays ?? []).some((r) => (rules.relays ?? []).includes(r))) throw new Error("Keep at least one of its relays, so phones on the old list can still find the new one.");
  }
  // A relay is live or spare, never both: one made live leaves the spares.
  if (Array.isArray(next.spare_relays)) {
    next.spare_relays = next.spare_relays.filter((r) => !(next.relays ?? []).includes(r));
    if (same(next, rules)) throw new Error("Nothing has been changed.");
  }
  const r = checkCrowdlock(next);
  if (!r.ok) throw new Error(`Those settings don't check: ${r.problems[0]}`);
  if (proposals.length) {
    const pc = checkProposals(rules.proposals, next);
    if (pc.problems?.length) throw new Error(`That would break a proposal already published: ${pc.problems[0]}`);
  }
  return withRetirements(next, now);
}

/** Are two links the same file? Host case and a trailing slash aside. */
function sameLink(a, b) {
  const norm = (u) => { try { const x = new URL(String(u)); return `${x.protocol}//${x.host.toLowerCase()}${x.pathname}${x.search}`; } catch { return null; } };
  const na = norm(a), nb = norm(b);
  return na !== null && nb !== null && na === nb;
}

/**
 * Load a Crowdlock and check it. Never throws: returns { ok: true, … } or
 * { ok: false, url, problems }.
 *
 * `url` is the name this phone files it under: "crowdlock:<fingerprint>", or,
 * for the ones the app ships with and any added before December 2026, the
 * address its file used to have. Nothing is read from that address but a spare
 * copy of the members' records.
 *
 * (`anchor`, `bundles`, `peek`: Find looking at one candidate, with the key and
 * copies it found. Nothing on this phone is used or changed.)
 *
 * @returns {Promise<{ ok: true, url: string, crowdlock: any, declarationText: string, versions: any[], statement: string, register: any, incomplete: string | null, count: any, destinations: any, proposals: any[], proposalProblems: string[], signed: { revision: number, signer: string } }
 *                 | { ok: false, url: string, problems: string[] }>}
 */
export async function loadCrowdlock(url, fetchImpl = globalThis.fetch, { anchor = null, bundles = null, peek = false, spareWaitMs = SPARE_WAIT_MS } = {}) {
  const fail = (...problems) => ({ ok: false, url, problems });
  const fileUrl = String(url ?? "").trim();
  let fingerprint = fingerprintOfId(fileUrl) ?? pinnedFingerprintFor(fileUrl);
  if (!fingerprint && signedFiles) { try { fingerprint = await signedFiles.fingerprintFor(fileUrl); } catch {} }
  if (!fingerprint) {
    return fail(/^https?:\/\//i.test(fileUrl)
      ? "That's a link to a website, and a website can't say what a Crowdlock's rules are. Ask whoever runs it for its own link: it starts with crowdlock:// or https://crowdlock.org/open/."
      : "That isn't a Crowdlock's link.");
  }
  const signed = await newestSignedFile(fingerprint, null, { anchor, bundles, peek });
  if (signed?.conflict) return fail(signed.conflict);
  if (!signed) return fail("No signed copy of its rules could be found, on its relays or on this phone. Check your connection, or turn off any VPN, and try again.");

  // The signed file and the declaration texts it carries, all checked already
  // against its co-signer's key (checkSigned).
  const crowdlock = signed.file, declarationText = signed.declarationText, versionTexts = signed.versionTexts;
  if (Array.isArray(crowdlock.declaration_versions) && crowdlock.declaration_versions.length > MOST_VERSIONS) {
    return fail(`it lists more than ${MOST_VERSIONS} versions of its declaration`);
  }
  if (!peek && signedFiles) {
    if (signed.newer) { try { await signedFiles.save(fingerprint, fileUrl, signed.bundle); } catch {} }
    keepRulesAlive(crowdlock, signed);
  }
  const fileCheck = checkCrowdlock(crowdlock, { declarationText, versionTexts });
  if (!fileCheck.ok) return fail(...fileCheck.problems);
  // An xpub that doesn't stand for one of its co-signer keys would have a
  // hardware wallet build a lock the register never counts.
  const xc = checkCosignerXpubs(crowdlock);
  if (!xc.ok) return fail(...xc.problems);

  // Every phone rebuilds the register from the records it can find, so all of
  // them agree and none depends on any one place.
  const rebuilt = await rebuildFromEverywhere(crowdlock, fileUrl, fetchImpl, { peek, spareWaitMs });
  if (!rebuilt) return fail(`Its rules are confirmed (signed by its co-signer, revision ${signed.revision}), but no copy of its register could be found, on its relays or on this phone. Check your connection and try again.`);
  const { registrations, destinations, incomplete = null, count = null } = rebuilt;
  const agree = checkRegisterFiles(crowdlock, { registrations, destinations });
  if (!agree.ok) return fail(...agree.problems);

  // Its proposals travel inside its signed rules: publishing one is signing a
  // new revision. A list that doesn't check is reported, not fatal.
  let proposals = [], proposalProblems = [];
  if (crowdlock.proposals) {
    const pc = checkProposals(crowdlock.proposals, crowdlock);
    proposals = pc.proposals; proposalProblems = pc.problems;
  }

  // Every version, oldest first, with its text and the line that signs it.
  const versions = versionsOf(crowdlock).map((v, i) => ({
    ...v, text: i === 0 ? declarationText : versionTexts[v.version], statement: membershipStatement(crowdlock, v.version),
  }));
  return {
    ok: true,
    url: fileUrl,
    crowdlock,
    // The current version's text: the words a new member signs.
    declarationText: versions[versions.length - 1].text,
    versions,
    statement: membershipStatement(crowdlock),
    register: registrations,
    // Why the register isn't whole, or null.
    incomplete,
    // Set for one too large for a phone: the co-signer's signed count of it, and
    // then `register` holds only this phone's own members and locks (tally.mjs).
    count,
    destinations,
    proposals,
    proposalProblems,
    // Which revision of its rules this is, and the key that signed it.
    signed: { revision: signed.revision, signer: signed.signer },
  };
}

// ---------------------------------------------------------------------------
// Sharing a Crowdlock
//
// A Crowdlock is known by its declaration's fingerprint and found on its
// relays. A link to one carries that fingerprint and its co-signer's PUBLIC
// key (never its words), which tells the app whose signature makes the rules
// real:
//   crowdlock://open?c=<fingerprint>&k=<co-signer public key>
//   https://crowdlock.org/open/#c=<fingerprint>&k=<co-signer public key>
// The key is already public: it is in the rules, on the register and in
// every lock on the chain. A phone's own camera reads the first from a QR code.
//
// A link people keep also carries every co-signer key the Crowdlock has had:
//   …&o=<key or xpub>,<key or xpub>
// With those and a wallet's recovery words (or its Ledger, which needs the
// xpub), a new phone finds the wallet's own locks from its payments, even when
// no relay has the rules any more (findOwnLocks in wallet/locks.mjs). They are
// used for finding locks and nothing else: never to believe rules, and never
// to make a lock. An app from before this ignores them.
// ---------------------------------------------------------------------------

const ID = /^crowdlock:([0-9a-f]{64})$/;
const PUBKEY = /^0[23][0-9a-f]{64}$/;
/** The name the app files a Crowdlock under. */
export function idFor(fingerprint) { return `crowdlock:${String(fingerprint).toLowerCase()}`; }
/** The same, or, for one the app ships with, the name it has always had. */
export function nameFor(fingerprint) { const fp = String(fingerprint).toLowerCase(); return PINNED[fp] ?? idFor(fp); }
/** The fingerprint inside such a name, or null. */
export function fingerprintOfId(url) { const m = ID.exec(String(url ?? "").trim()); return m ? m[1] : null; }

/** The fingerprint and co-signer key a link carries, or null if it carries none. */
export function signedTargetOf(link) {
  const t = String(link ?? "").trim();
  const m = /^crowdlock:\/\/open\?(.+)$/i.exec(t) ?? /^https:\/\/[^\s/?#]+\/open\/?#(.+)$/i.exec(t);
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const fp = String(q.get("c") ?? "").toLowerCase(), key = String(q.get("k") ?? "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(fp) && PUBKEY.test(key) ? { fingerprint: fp, key } : null;
}

/** Every co-signer key in a Crowdlock's rules, newest first, with its xpub where there is one: [{ key, xpub }]. */
export function cosignersOf(rules) {
  return [...(rules?.cosigner_keys ?? [])].reverse().map((k) => ({ key: String(k).toLowerCase(), xpub: xpubForKey(rules, k) }));
}

const MOST_LINK_KEYS = 20;
/** The co-signer keys a link carries, for finding this wallet's own locks: [{ key, xpub }]. */
export function cosignersInLink(link) {
  const target = signedTargetOf(link);
  const pinned = pinnedFingerprintFor(fileUrlFromOpenLink(link) ?? "");
  const all = new Map();
  if (target) {
    const q = new URLSearchParams(String(link).trim().replace(/^[^?#]*[?#]/, ""));
    for (const x of String(q.get("o") ?? "").split(",").slice(0, MOST_LINK_KEYS)) {
      const key = keyFromXpub(x) ?? (isPublicKey(x) ? x.trim().toLowerCase() : null);
      if (key && !all.get(key)?.xpub) all.set(key, { key, xpub: keyFromXpub(x) ? x.trim() : null });
    }
  }
  for (const key of [target?.key, ANCHORS[pinned]]) if (key && !all.has(key)) all.set(key, { key, xpub: null });
  return [...all.values()];
}

/**
 * The links that open a signed Crowdlock: in the app, and on the web for people
 * without it. Given its rules, they carry its co-signer keys too: the ones to keep.
 */
export function signedLinksFor(fingerprint, key, rules = null) {
  const others = cosignersOf(rules).map((c) => c.xpub ?? c.key).filter((x) => x !== key);
  const q = `c=${fingerprint}&k=${key}${others.length ? `&o=${others.join(",")}` : ""}`;
  return { app: `crowdlock://open?${q}`, web: `https://crowdlock.org/open/#${q}` };
}

/**
 * What a link opens: the name the phone files that Crowdlock under, or null.
 * One the app ships with is always filed under its own name, however it was
 * reached, so it is never listed twice.
 *
 * crowdlock://add?url=… is the older link, made when Crowdlocks lived on
 * websites. The Kop Fund's join page has used it, and printed codes last, so it
 * still opens a Crowdlock this app ships with.
 */
export function fileUrlFromOpenLink(link) {
  const target = signedTargetOf(link);
  if (target) return nameFor(target.fingerprint);
  const m = /^crowdlock:\/\/add\?url=([^&#\s]+)/i.exec(String(link ?? "").trim());
  if (!m) return null;
  let u;
  try { u = decodeURIComponent(m[1]); } catch { return null; }
  // A link shared before a Crowdlock moved still opens it, at its new name.
  return LINK.test(u) ? movedUrl(u, MOVED_ADDRESSES) : null;
}

/**
 * A newer version of the declaration this member hasn't signed: what to show
 * them, or null. `previous` is the newest version they have signed, and
 * `changes` compares its lines with the current version's.
 */
export function newVersionToSign(loaded, address) {
  if (!loaded?.ok) return null;
  const me = membershipOf(loaded.register, address);
  if (!me) return null;
  const cur = currentVersion(loaded.crowdlock);
  if (hasSigned(loaded.crowdlock, me, cur.version)) return null;
  const mine = signedVersions(loaded.crowdlock, me);
  const previous = loaded.versions.find((v) => v.version === mine[mine.length - 1]) ?? loaded.versions[0];
  const current = loaded.versions.find((v) => v.version === cur.version);
  return { current, previous, changes: lineChanges(previous.text ?? "", current.text ?? "") };
}

/** The newest version of the declaration this member has signed, with its text. */
export function versionSignedBy(loaded, member) {
  const mine = signedVersions(loaded.crowdlock, member);
  return loaded.versions.find((v) => v.version === mine[mine.length - 1]) ?? loaded.versions[0];
}

/** May this member commit to this proposal? Only with the version it was published under. */
export function mayCommitTo(loaded, member, proposal) {
  return !!member && hasSigned(loaded.crowdlock, member, proposalVersion(proposal, loaded.crowdlock));
}

/**
 * Old against new, line by line: [{ kind: "same" | "gone" | "new", text }].
 * The longest run of lines the two share is kept as "same"; everything else
 * is a line taken out or put in. Plain and small on purpose: a declaration is
 * a page, not a codebase.
 * @returns {{ kind: "same" | "gone" | "new", text: string }[]}
 */
export function lineChanges(oldText, newText) {
  const a = String(oldText).replace(/\n$/, "").split("\n"), b = String(newText).replace(/\n$/, "").split("\n");
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: "same", text: a[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ kind: "gone", text: a[i++] });
    else out.push({ kind: "new", text: b[j++] });
  }
  while (i < n) out.push({ kind: "gone", text: a[i++] });
  while (j < m) out.push({ kind: "new", text: b[j++] });
  return out;
}

/** Is this address a member, and which number? */
export function membershipOf(register, address) {
  const a = String(address).toLowerCase();
  return (register.members ?? []).find((m) => String(m.address).toLowerCase() === a) ?? null;
}

/**
 * Where the app reads the chain for a Crowdlock: its own block explorer for
 * the Crowdlock's network (with its backup), and never the address the
 * Crowdlock's file names as `chain_api`. A total is only worth showing if
 * nobody with something to gain chose who counted it: a founder who could
 * name the explorer could name one of their own that reports locks which
 * don't exist, and hides the releases the co-signer's record is there to show.
 * Throws for a network this app has no explorer for.
 */
export function explorerFor(crowdlock) {
  const api = EXPLORERS[crowdlock?.network];
  if (!api) throw new Error(`this app has no block explorer for the ${crowdlock?.network} network`);
  return api;
}
const chainFor = (crowdlock, fetchImpl) => {
  const api = explorerFor(crowdlock);
  return esploraChain(api, fetchImpl, undefined, { backup: BACKUP_EXPLORERS[api] ?? "" });
};

/**
 * The committed total, by the counting rule: confirmed coins at every lock
 * whose date is still ahead, which meets the minimum, and which was to stay
 * shut for at least the shortest length on offer (counted.mjs). Read from the app's
 * own explorer (see explorerFor), never from anything the register or the
 * Crowdlock's file claims.
 *
 * The only count of people it gives is committed members: members holding at
 * least one lock that counts. A count of signatures is never shown, because a
 * signature costs nothing to make; anyone who wants that number can count the
 * published register.
 *
 * `tooShort` lists the locks left out only because they run too short, and
 * `underOldKey` those made with a co-signer key already retired.
 */
export async function committedTotal(loaded, fetchImpl = globalThis.fetch, now = Math.floor(Date.now() / 1000), { chain: asked = /** @type {any} */ (null), onLock = (_lock, _sats) => {} } = {}) {
  const { crowdlock, register } = loaded;
  const chain = asked ?? chainFor(crowdlock, fetchImpl);
  const seen = new Set();
  const committed = new Set();
  const tooShort = [], underOldKey = [];
  let sats = 0n, counted = 0, notLocks = 0;
  for (const lock of register.locks ?? []) {
    const address = String(lock.address).toLowerCase();
    if (seen.has(address) || !(lock.locktime > now)) continue;
    seen.add(address);
    // A register is a file, and a file can say anything: a record only counts
    // if it really is a lock of this Crowdlock (its address is the lock its
    // terms make, co-signed by this Crowdlock). The chain is not asked about
    // one that isn't.
    const genuine = lockIsGenuine(lock, { crowdlock, register, hrp: lockHrp(crowdlock) });
    if (!genuine.ok) { notLocks++; continue; }
    const coins = (await chain.utxos(lock.address)).filter((c) => c.confirmed);
    const total = coins.reduce((s, c) => s + BigInt(c.value), 0n);
    if (total >= BigInt(crowdlock.minimum_counted_lock_sats)) {
      const times = coins.map((c) => c.at).filter((t) => Number.isFinite(t));
      const context = {
        crowdlock, register, hrp: lockHrp(crowdlock), now, arrived: times.length ? Math.min(...times) : null,
        history: (a) => readHistory(() => chain.txs(a), (last) => chain.txsAfter(a, last)),
      };
      if (!(await runsLongEnough(lock, context))) { tooShort.push(address); continue; }
      if (!(await keyWasInUse(lock, context))) { underOldKey.push(address); continue; }
      sats += total; counted++; onLock(lock, total);
      // Its owner, worked out from the lock's own key and not read from the
      // record's label, is a committed member if they are a member at all.
      if (genuine.member) committed.add(genuine.owner);
    }
  }
  // Too large to add up here: this was only about our own locks.
  if (loaded.count) return { sats: BigInt(loaded.count.sats), locks: loaded.count.locks, members: loaded.count.lockers, notLocks, tooShort, underOldKey, countedAt: loaded.count.at };
  return { sats, locks: counted, members: committed.size, notLocks, tooShort, underOldKey };
}

/** The start of an id, as a count's list gives it. */
export const shortId = (id) => String(id).toLowerCase().slice(0, 32);

/** Entries from a count's list: this member's own, and `picks` at random, each as likely as its share of the money. { mine, picked } */
export async function lookInCount(loaded, root, { member = /** @type {string | null} */ (null), picks = 3, random = Math.random } = {}) {
  const relays = [...new Set([...(loaded.crowdlock.relays ?? []), ...(loaded.crowdlock.spare_relays ?? [])])], had = new Map();
  const page = async (name) => { if (!had.has(name)) had.set(name, Promise.resolve(signedFiles.page(name, relays))); return had.get(name); };
  const mine = member && root ? await entriesOf(root, member, page) : [], picked = new Map();
  for (let i = 0; root && i < picks; i++) { const e = await entryAt(root, Math.floor(random() * root[3]), page); if (e) picked.set(`${e[0]} ${e[1]}`, e); }
  return { mine, picked: [...picked.values()] };
}

/** A register of these members alone, from their records on the relays. */
export async function registerOf(loaded, members) {
  const { crowdlock } = loaded, relays = [...new Set([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? [])])];
  const got = await signedFiles.records(crowdlock.declaration.sha256, relays, undefined, { members });
  const items = [...recordsFromRegister(loaded.register), ...got].filter(({ record }) => members.includes(memberOf(record)));
  return rebuildRegister(items, crowdlock).register;
}

/**
 * In a very large Crowdlock: a few of the locks the co-signer counted, picked at
 * random, looked up here. { picked, held, wrong }: `held` how many hold at least
 * what the count says, `wrong` whether the list itself doesn't fit what was signed.
 */
export async function sampleLocks(loaded, { picks = 3, random = Math.random, fetchImpl = globalThis.fetch, now = Math.floor(Date.now() / 1000) } = {}) {
  let picked;
  try { ({ picked } = await lookInCount(loaded, loaded.count.root, { picks, random })); } catch (e) { return { picked: 0, held: 0, wrong: e?.wrong === true }; }
  const register = await registerOf(loaded, [...new Set(picked.map((e) => e[0]))]).catch(() => ({ locks: [] }));
  let held = 0;
  for (const [, id, sats] of picked) {
    const lock = register.locks.find((l) => shortId(l.address) === id);
    // One whose date has come since the count is no evidence either way.
    try { if (lock && (lock.locktime <= now || (await committedTotal({ ...loaded, count: null, register: { ...register, locks: [lock] } }, fetchImpl, now)).sats >= BigInt(sats))) held++; } catch {}
  }
  return { picked: picked.length, held, wrong: false };
}

const CLOSED_AFTER = 3 * 3600;
const closedRecords = new Map();

/**
 * The co-signer's record: every lock on the register that the co-signer helped
 * open before its date, other than for a purchase (method/js/release.mjs: every
 * output a listed destination, money staying locked, or a marker). Read from the
 * chain alone. Which locks it reads about comes from the register and from
 * `remembered`, the locks this phone has seen holding bitcoin (locksSeen): one
 * not on the register today is still read.
 * Returns { releases: [{ address, member, txid, at, sats, paidTo, confirmed, cosigner, removed? }], unreadable, held }:
 * `held`, the addresses of those whose history showed bitcoin arriving, for locksSeen.
 * @param {any} loaded
 * @param {any} [fetchImpl]
 * @param {number} [now]
 * @param {{ remembered?: any }} [options]
 */
export async function coSignerRecord(loaded, fetchImpl = globalThis.fetch, now = Math.floor(Date.now() / 1000), { remembered = null } = {}) {
  const { crowdlock, register, destinations } = loaded;
  const chain = chainFor(crowdlock, fetchImpl);
  const seen = new Set();
  const releases = [];
  const held = [];
  let unreadable = 0;
  // A payment counts as a purchase only to a destination stamped on the
  // chain, so the stamps are read once for the whole page.
  const entries = destinations?.entries ?? [];
  let stamps = {};
  try { stamps = await stampsFor(entries, [...new Set(entries.filter((e) => e.op === "add").map((e) => e.address))], (id) => chain.tx(id)); } catch {}
  // Every genuine lock on the register, and every lock this phone saw there
  // before that has since gone from it (not a lock of this Crowdlock, and
  // never seen as one: nothing of the co-signer's to record).
  const watched = locksToWatch(loaded, remembered);
  for (const lock of watched.locks) {
    const address = String(lock.address).toLowerCase();
    if (seen.has(address)) continue;
    seen.add(address);
    try {
      // Only a spend before the lock's date can be a release, so once a lock is
      // well past its date its record is closed: what was read then is kept for
      // as long as the app is open, and a page doesn't re-ask about every lock
      // the register has ever held. (The margin covers how far a block's own
      // time can sit from the real time.)
      const key = `${explorerFor(crowdlock)} ${address}`;
      const closed = lock.locktime + CLOSED_AFTER < now;
      let txs = closed ? closedRecords.get(key) : undefined;
      if (!txs) {
        // The whole history: a release can't be pushed out of sight by
        // small payments to the lock's address after it.
        const h = await readHistory(() => chain.txs(lock.address), (last) => chain.txsAfter(lock.address, last));
        txs = h.txs;
        if (!h.complete) unreadable++;
        else if (closed) closedRecords.set(key, txs);
      }
      if (everHeld(lock.address, txs)) held.push(address);
      // The network's clock for spends in blocks stamped just after the date.
      const clocks = await clocksFor(lock, txs, (h) => chain.block(h));
      let undecided = false;
      for (const r of earlyReleases(lock, txs, { destinations: destinations ?? null, crowdlock, register, stamps, clocks, hrp: lockHrp(crowdlock) }, now)) {
        if (r.undecided) { undecided = true; continue; }
        releases.push({ address: lock.address, member: lock.member ?? null, ...r, ...(lock.removed ? { removed: true } : {}) });
      }
      if (undecided) unreadable++;
    } catch { unreadable++; }
  }
  return { releases, unreadable, held };
}

// ---------------------------------------------------------------------------
// Locks this phone has seen on a register. The rules are the method's own
// (method/js/release.mjs), shared with the website; here they are given the
// app's address prefix for the network.
// ---------------------------------------------------------------------------

/** The locks to read the co-signer's record for: the register's, and those this phone saw there before. */
export function locksToWatch(loaded, remembered = null) {
  return watchLocks({ crowdlock: loaded.crowdlock, register: loaded.register, remembered, hrp: lockHrp(loaded.crowdlock) });
}

/** What this phone remembers now: the terms of locks seen holding bitcoin (`held`, from coSignerRecord). */
export function locksSeen(loaded, remembered = null, held = []) {
  return seenLocks({ held, crowdlock: loaded.crowdlock, register: loaded.register, remembered, hrp: lockHrp(loaded.crowdlock) });
}

// ---------------------------------------------------------------------------
// Copies.
//
// A lock counts for the Crowdlock whose co-signer key it names. Nothing stops
// a second Crowdlock's file naming the same key, or the same declaration, and
// every lock of the first then counts for the copy too, so a stranger's file
// could show The Kop Fund's money as its own in Find. Which of two such files
// is the real one cannot be read from the
// files. So: one the app or the person already has is believed over one that
// is merely announced, and where neither is, both are marked.
// ---------------------------------------------------------------------------

/**
 * Mark the copies among found Crowdlocks.
 *   items    [{ url, name, sats, members, declaration, cosigners }]
 *   trusted  links the app ships with, or the person has already added
 * Returns the items with:
 *   copyOf   the name of a trusted Crowdlock it shares a declaration or a
 *            co-signer key with. Its locked total is that Crowdlock's, so it
 *            is shown as nothing.
 *   sharesWith  the name of another found Crowdlock it shares one with,
 *            where neither is trusted: the totals stand, with a warning.
 */
export function markCopies(items, trusted = []) {
  const keysOf = (it) => [`d:${it.declaration}`, ...(it.cosigners ?? []).map((k) => `k:${String(k).slice(2).toLowerCase()}`)];
  const believed = new Map();
  for (const it of items) if (trusted.includes(it.url)) for (const k of keysOf(it)) if (!believed.has(k)) believed.set(k, it);
  const firstSeen = new Map();
  return items.map((it) => {
    if (trusted.includes(it.url)) return it;
    const keys = keysOf(it);
    const real = keys.map((k) => believed.get(k)).find(Boolean);
    if (real) return { ...it, sats: 0n, members: 0, copyOf: real.name };
    const other = keys.map((k) => firstSeen.get(k)).find((x) => x && x.url !== it.url);
    for (const k of keys) if (!firstSeen.has(k)) firstSeen.set(k, it);
    return other ? { ...it, sharesWith: other.name } : it;
  }).map((it, _i, all) => {
    // The first of an untrusted pair is marked too, once its pair is known.
    if (it.copyOf || it.sharesWith || trusted.includes(it.url)) return it;
    const keys = new Set(keysOf(it));
    const pair = all.find((x) => x.url !== it.url && !trusted.includes(x.url) && keysOf(x).some((k) => keys.has(k)));
    return pair ? { ...it, sharesWith: pair.name } : it;
  }).map((it, _i, all) => {
    // Among those sharing a declaration or key, one with strictly the most
    // bitcoin locked is believed and the rest are copies of it: a copy brings
    // its own key, and locks count only under the key they name. A tie,
    // nothing locked on either side say, keeps the warning on both.
    if (!it.sharesWith) return it;
    const keys = new Set(keysOf(it));
    const group = all.filter((x) => x.sharesWith && !x.unread && keysOf(x).some((k) => keys.has(k)));
    if (it.unread || group.length < 2) return it;
    const top = group.reduce((a, b) => (b.sats > a.sats ? b : a));
    if (top.sats <= 0n || group.filter((x) => x.sats === top.sats).length > 1) return it;
    if (top.url === it.url) { const { sharesWith: _s, ...rest } = it; return rest; }
    const { sharesWith: _s, ...rest } = it;
    return { ...rest, sats: 0n, members: 0, copyOf: top.name, outranked: true };
  });
}


/**
 * The Crowdlock counting rule, where it explains the minimum. The rule is one
 * of the method's general documents, the same for every Crowdlock; only the
 * minimum's size is each Crowdlock's own (minimum_counted_lock_sats).
 */

/**
 * Pounds per bitcoin right now, for an indicative figure only — never a
 * headline, never stored. Real bitcoin only: test coins have no value.
 * Returns a number, or null if there is no honest figure to give.
 */
export async function poundsPerBtc(crowdlock, fetchImpl = globalThis.fetch) {
  if (crowdlock.network !== "mainnet") return null;
  try {
    const r = await fetchImpl(`${EXPLORERS.mainnet}/v1/prices`, { cache: "no-store" });
    const gbp = (await r.json()).GBP;
    return typeof gbp === "number" && gbp > 0 ? gbp : null;
  } catch { return null; }
}

/** "0.002 BTC" — a minimum written without the trailing zeros. */
export function shortBtc(sats) {
  const v = BigInt(sats);
  const frac = (v % 100000000n).toString().padStart(8, "0").replace(/0+$/, "");
  return `${v / 100000000n}${frac ? "." + frac : ""} BTC`;
}

/**
 * This member's locks on the register, as the app's lock terms. Only records
 * that really are a lock of this Crowdlock whose owner key is this member's
 * own: the address is rebuilt from the terms, and the owner is worked out
 * from the key, never read from the record's `member` label, which a
 * register could set to show any funded address as a member's lock.
 */
export function locksOnRegister(register, memberAddress, crowdlock) {
  const a = String(memberAddress).toLowerCase();
  return (register.locks ?? [])
    .filter((l) => { const g = lockIsGenuine(l, { crowdlock, register, hrp: lockHrp(crowdlock) }); return g.ok && g.owner === a; })
    .map((l) => ({ address: String(l.address).toLowerCase(), locktime: l.locktime, cosignerPubkey: l.cosigner_pubkey, recordSigned: typeof l.owner_signature === "string" }));
}

// ---------------------------------------------------------------------------
// A Crowdlock's destination rules, as this phone last saw them
//
// Which addresses a purchase may pay, and how long a new one waits, are
// whatever the newest signed rules say. Whoever holds the co-signer key could
// add an address of their own, set the wait to none, or cut a revocation off
// the end of the list. So the phone keeps what it saw, says when any of it
// changes, a new destination included, and pauses committing and co-signing
// until the person has looked.
// ---------------------------------------------------------------------------

/** What this phone remembers of a loaded Crowdlock's destination rules. */
export function rulesOf(loaded) {
  const c = loaded?.crowdlock ?? {};
  const entries = Array.isArray(loaded?.destinations?.entries) ? loaded.destinations.entries : [];
  let head = null;
  try { head = entries.length ? destinationHash(entries[entries.length - 1]) : null; } catch { head = "unreadable"; }
  return {
    wait: c.destination_wait_days ?? null,
    entries: entries.length,
    head,
    hashes: entries.map((e) => { try { return destinationHash(e); } catch { return "unreadable"; } }),
    // What each entry says, for naming one that is new.
    names: entries.map((e) => (e?.op === "add" ? `${String(e.text ?? "").slice(0, 80)}, ${e.address}` : null)),
    // The largest fee a commitment may leave, which also decides what the
    // early-release record lets pass as a purchase. (A proposal's target is in
    // its fingerprint, so it can't change.)
    fee: typeof c.max_commitment_fee === "number" ? c.max_commitment_fee : null,
  };
}

/**
 * What changed since `seen` (null the first time: nothing to compare).
 * Returns { changed, notes }: one plain sentence per change. A new
 * destination is one: that is how a thief with the co-signer key would point
 * members' money at themselves. A revocation isn't: it can only stop a payment.
 */
export function rulesChanges(seen, now) {
  if (!seen || typeof seen !== "object") return { changed: false, notes: [] };
  const notes = [];
  for (const name of (now.names ?? []).slice(seen.entries ?? 0)) if (name) notes.push(`A new address was added that a purchase may pay: ${name}.`);
  if (seen.wait !== now.wait) notes.push(`The waiting period before a new destination can be paid went from ${seen.wait} to ${now.wait} days.`);
  const kept = (seen.hashes ?? []).every((h, i) => now.hashes[i] === h);
  if (now.entries < (seen.entries ?? 0)) notes.push(`The destinations list is shorter than when you last looked (${now.entries} entries, was ${seen.entries}). Nothing is ever meant to be taken off it: a revocation may have been removed.`);
  else if (!kept) notes.push("An earlier entry in the destinations list has been rewritten. Nothing on it is ever meant to change.");
  // Only where this phone has something to compare: rules remembered before
  // these were kept say nothing about them.
  if ("fee" in seen && seen.fee !== now.fee) {
    const pc = (v) => (typeof v === "number" ? `${+(v * 100).toFixed(4)}%` : "not set");
    notes.push(`The largest network fee a commitment may leave went from ${pc(seen.fee)} to ${pc(now.fee)} of what it commits. The same limit decides what the co-signer's record lets pass as a purchase.`);
  }
  return { changed: notes.length > 0, notes };
}

/**
 * Order found Crowdlocks the way the register counts: committed bitcoin
 * first, then committed members, then name. Neither can be faked by
 * announcing, so a flood of junk announcements sinks to the bottom.
 */
export function rankFound(items) {
  return [...items].sort((a, b) =>
    (b.sats > a.sats ? 1 : b.sats < a.sats ? -1 : 0) || (b.members - a.members) || String(a.name).localeCompare(String(b.name)));
}

/** Does a found Crowdlock match what was typed in the search box? */
export function matchesSearch(item, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return true;
  return `${item.name} ${item.about ?? ""}`.toLowerCase().includes(q);
}

/**
 * The co-signer key new locks name: the newest in the list. Older keys stay
 * listed so the locks already naming them keep counting.
 */
export function newestCosigner(crowdlock) {
  const keys = crowdlock?.cosigner_keys ?? [];
  return keys.length ? keys[keys.length - 1] : undefined;
}

/**
 * What changed in a Crowdlock's co-signer keys since this phone last looked.
 * `seen` is the list it saw then, or null the first time (nothing to compare,
 * so nothing to warn about). Compared on the x-coordinate, as the checks are.
 */
export function keyChanges(seen, now, expected = []) {
  if (!Array.isArray(seen)) return { added: [], removed: [], changed: false };
  const x = (list) => new Set((list ?? []).map((k) => String(k).toLowerCase().slice(2)));
  // `expected` is a key this phone added itself: no warning when it appears,
  // and none before the new revision has come back from the relays either.
  const before = x([...seen, ...(expected ?? [])]), after = x(now);
  const added = (now ?? []).filter((k) => !before.has(String(k).toLowerCase().slice(2)));
  const removed = seen.filter((k) => !after.has(String(k).toLowerCase().slice(2)));
  return { added, removed, changed: added.length + removed.length > 0 };
}
