// Loading and checking Crowdlocks. Network code only: nothing here sees a key.
//
// The app has no Crowdlock written into it. It starts from a list of links,
// and a fan can add any other Crowdlock by pasting a link to its file, hosted
// anywhere. Whether from the starting list or pasted in, every Crowdlock is
// checked here with exactly the code the register page uses (method/js/crowdlock.mjs)
// before the app will show it or let anybody sign anything:
//
//   * the file is complete and coherent
//   * its declaration really hashes to the fingerprint the file claims
//   * its register files agree with it about which declaration they are
//
// A Crowdlock that fails is refused, with the reason shown. So the starting
// list is a convenience, not a permission: we decide nothing about which
// Crowdlocks exist.
//
// WHERE A CROWDLOCK'S OTHER FILES ARE. A Crowdlock file is published at
// <site>/crowdlocks/<name>.json, and the paths inside it (declaration, register)
// are relative to <site>/ — that is how this project's own files are laid out.
// A file published anywhere else has its paths read relative to its own folder.

import { chooseFile, signerOf } from "../../method/js/rulebook.mjs";
import { rebuildRegister, recordsFromRegister } from "../../method/js/rebuild.mjs";
import { checkCrowdlock, checkHome, checkRegisterFiles, membershipStatement, versionsOf, currentVersion, signedVersions, hasSigned } from "../../method/js/crowdlock.mjs";
import { proposalVersion, stampsFor, destinationHash, relayOnlyCommitments as relayOnly, RELAY_ONLY_PER_LOCK } from "../../method/js/proposals.mjs";
import { checkProposals } from "../../method/js/proposals.mjs";
import { esploraChain, EXPLORERS, BACKUP_EXPLORERS } from "./wallet/esplora.mjs";
import { earlyReleases, readHistory, clocksFor, locksToWatch as watchLocks, locksSeen as seenLocks } from "../../method/js/release.mjs";
import { checkCosignerXpubs, NETWORKS } from "./wallet/core.mjs";
import { lockIsGenuine, hrpFor } from "../../method/js/lockrecord.mjs";
import { memberAddressForOwnerKey } from "../../method/js/verify.mjs";

// The prefix a Crowdlock's addresses carry, as the wallet knows its network.
const lockHrp = (crowdlock) => NETWORKS[crowdlock?.network]?.network?.bech32 ?? hrpFor(crowdlock?.network);

// This build's starting list and counting-rule link live in ./build.mjs, the
// one file that differs between builds of the app.
export { STARTING_LIST, COUNTING_RULE_URL, MOVED_ADDRESSES } from "./build.mjs";
import { OWN_DOMAINS, MOVED_ADDRESSES } from "./build.mjs";
import { movedUrl } from "./moves.mjs";

// Links are handled as plain text rather than with URL objects: a phone's
// JavaScript engine has an incomplete URL implementation, and these few rules
// are all that is needed.
const LINK = /^https:\/\/[^\s/?#]+\/[^\s]*$/;
const stripQuery = (u) => u.split(/[?#]/)[0];

/** Where a Crowdlock file's relative paths start from. */
export function baseFor(fileUrl) {
  const u = stripQuery(fileUrl);
  const i = u.lastIndexOf("/crowdlocks/");
  return i >= 0 ? u.slice(0, i + 1) : u.slice(0, u.lastIndexOf("/") + 1);
}

/** A path from inside a Crowdlock file, as a full link. */
export function resolvePath(path, base) {
  const p = String(path ?? "");
  if (/^https:\/\//.test(p)) return p;
  if (p.includes("..") || p.startsWith("/")) throw new Error(`refusing the path ${p}`);
  return base + p;
}

// A Crowdlock's files come from wherever its link points, and Find loads
// every announced Crowdlock without being asked, so a link may be hostile.
// Each file is given a time limit and a size limit: a server that never
// answers, or answers without end, costs one Crowdlock its place on the list
// and nothing else.
const LOAD_LIMIT_MS = 20000;
const SMALL_FILE = 300000;      // a Crowdlock file, a declaration, a proposals file
const REGISTER_FILE = 50000000; // registrations and destinations grow with the members
const MOST_VERSIONS = 50;

/** One file, within the limits: { ok, status, text }. Throws on silence or an oversized file. */
async function getLimited(fetchImpl, u, maxChars, limitMs = LOAD_LIMIT_MS) {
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
 * Load a Crowdlock from a link and check it. Never throws: returns
 * { ok: true, url, crowdlock, statement, register } or { ok: false, url, problems }.
 *
 * @returns {Promise<{ ok: true, url: string, crowdlock: any, declarationText: string, versions: any[], statement: string, register: any, destinations: any, proposals: any[], proposalProblems: string[] }
 *                 | { ok: false, url: string, problems: string[] }>}
 */
/** The Crowdlocks this app ships with: declaration fingerprint → the one link each lives at. */
export const PINNED = {
  "3a0a0bca96ec2161d98ff9da05ae885d6b8d68e55ed412bc85dcc7fb16209b96": "https://thekopfund.org/crowdlocks/kop-fund.json",
  "29f943a5bf2c110200cb33d0299b00960b19f10f1942d14699aec154b39316df": "https://crowdlock.org/crowdlocks/kop-fund-testnet4.json",
};

// ---------------------------------------------------------------------------
// Signed files (spec/signed-file.md)
//
// A Crowdlock's rules no longer have to come from its website. Its file,
// signed by its newest co-signer key and numbered, is posted to relays and
// kept on this phone; the newest genuine one wins wherever it was found.
// Authority starts from a co-signer key the app already trusts: the one it
// ships with for the Crowdlocks below, or the signer of the last signed file
// this phone accepted. When a Crowdlock has a signed file, an unsigned copy
// of its file on a website is ignored.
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
  "wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://nostr.mom",
  "wss://offchain.pub", "wss://relay.snort.social", "wss://nostr-pub.wellorder.net", "wss://relay.nostr.bg",
];

let signedFiles = null;
/**
 * Set once by the app at start: where signed files are kept and how relays
 * are read. { load(fp), save(fp, url, bundle), fingerprintFor(url), fetch(fp, relays),
 * records(fp, relays), repost(fp, relays, items), loadRegister(fp), saveRegister(fp, r),
 * lastRepost(fp), setLastRepost(fp, t) }.
 * Left unset (as in tests), loading works from websites exactly as before.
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
  const anchor = forced ?? ANCHORS[fingerprint] ?? (stored ? signerOf(stored.file) : null) ?? linked;
  if (!anchor) return null;
  const asked = [...new Set([...(relays ?? []), ...(stored?.file?.relays ?? []), ...DEFAULT_RELAYS])];
  let found = given ?? [];
  if (!given) { try { found = await signedFiles.fetch(fingerprint, asked); } catch {} }
  const pick = chooseFile(found, { anchor, fingerprint, current: stored });
  if (!pick.ok) return pick.conflict ? { conflict: pick.problems[0] } : null;
  // When the relays last had a copy of this revision posted, to keep it there.
  const posted = Math.max(0, ...found.filter((b) => b?.file?.revision === pick.chosen.revision).map((b) => b.postedAt ?? 0));
  return { ...pick.chosen, newer: pick.newer, posted };
}

// How often a phone checks that a Crowdlock's signed rules are still on the
// relays, and how old the newest copy there may be before it posts them again.
// Find reads Crowdlocks from the relays, so rules that fade from them fade from Find.
const RULES_CHECK_EVERY = 7 * 86400;
const RULES_REPOST_AFTER = 30 * 86400;

function keepRulesAlive(crowdlock, signed) {
  if (!signedFiles?.postFile || !signedFiles.lastRepost) return;
  const fp = crowdlock.declaration.sha256, key = `${fp}|rules`;
  const relays = [...new Set([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? []), ...DEFAULT_RELAYS])];
  (async () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      const last = await signedFiles.lastRepost(key);
      if (last && now - last < RULES_CHECK_EVERY) return;
      if ((signed.posted ?? 0) < now - RULES_REPOST_AFTER) await signedFiles.postFile(signed.bundle, relays);
      await signedFiles.setLastRepost(key, now);
    } catch {}
  })();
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
    const pick = chooseFile(list, { anchor, fingerprint });
    if (pick.ok) out.push({ fingerprint, anchor, bundles: list, revision: pick.chosen.revision, signer: pick.chosen.signer, name: pick.chosen.bundle.file.name });
  }
  return out;
}

// How often a phone posts a Crowdlock's records again, and how old a
// record's newest copy on the relays may get before it is posted again
// (relays drop posts after about 90 days).
const REPOST_EVERY = 86400;
const REPOST_AFTER = 45 * 86400;
const MOST_REPOSTS = 200;

/**
 * The register, rebuilt from every copy of its records this phone can find,
 * and the destinations list from the website or this phone's last copy.
 * Saves the result, and once a day posts again any record the relays have
 * lost or will soon drop. Null if nothing at all was found.
 */
async function rebuildFromEverywhere(crowdlock, webRegister, webDestinations, peek = false) {
  const fp = crowdlock.declaration.sha256;
  const relays = [...new Set([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? [])])];
  let saved = null, onRelays = [];
  try { saved = await signedFiles.loadRegister(fp); } catch {}
  try { onRelays = await signedFiles.records(fp, relays); } catch {}
  const items = [
    ...onRelays.map(({ record, at }) => ({ record, at })),
    ...(saved?.registrations ? recordsFromRegister(saved.registrations) : []),
    ...(webRegister ? recordsFromRegister(webRegister) : []),
  ];
  // The destinations list travels in the signed rules (each entry still
  // checked against the attestor keys and its stamp on the chain); before a
  // Crowdlock's rules carry one, the website's or this phone's last copy.
  const destinations = crowdlock.destinations ?? webDestinations ?? saved?.destinations ?? emptyDestinations(crowdlock);
  if (!items.length && !saved && !webRegister) return null;
  const { register } = rebuildRegister(items, crowdlock);
  if (peek) return { registrations: register, destinations, from: "rebuilt" };
  try { await signedFiles.saveRegister(fp, { registrations: register, destinations }); } catch {}

  // Keep them alive: what the relays lack, or hold only in old copies.
  (async () => {
    try {
      const last = await signedFiles.lastRepost(fp);
      const now = Math.floor(Date.now() / 1000);
      if (last && now - last < REPOST_EVERY) return;
      const fresh = new Map(onRelays.map((x) => [x.key, x.lastPosted ?? 0]));
      const mine = recordsFromRegister(register).filter(({ record }) => (fresh.get(JSON.stringify(record)) ?? 0) < now - REPOST_AFTER);
      if (mine.length) await signedFiles.repost(fp, relays, mine.slice(0, MOST_REPOSTS));
      await signedFiles.setLastRepost(fp, now);
    } catch {}
  })();
  return { registrations: register, destinations, from: "rebuilt" };
}

/** An empty destinations list for a Crowdlock, as its file describes it. */
export function emptyDestinations(c) {
  const hrp = c.network === "mainnet" ? "bc" : c.network === "regtest" ? "bcrt" : "tb";
  return {
    format: 1, instance: c.declaration.sha256, updated: null,
    minimum_age_days: c.destination_wait_days, threshold: c.attestor_threshold,
    attestors: (c.attestor_keys ?? []).map((k) => memberAddressForOwnerKey(k, hrp)),
    entries: [],
  };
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
// Changing signed rules from the app, with no repository (James, 18 December
// 2026): publishing a proposal or adding a destination is signing the next
// revision with it in. These build that next revision's rules; the co-signer
// signs them (signFileWith).
// ---------------------------------------------------------------------------

/** The rules of the last signed revision, with this proposal added. Throws if it can't be published. */
export function rulesWithProposal(previousFile, proposal) {
  const { revision: _r, ...rules } = previousFile;
  const file = rules.proposals ?? { format: "crowdlock-proposals/1", instance: rules.declaration.sha256, proposals: [] };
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

/** The rules with a new co-signer key (and its xpub, if given) added as the newest. Adding never removes one. */
export function rulesWithCosignerKey(previousFile, key, xpub = null) {
  const { revision: _r, ...rules } = previousFile;
  const k = String(key).trim().toLowerCase();
  const keys = rules.cosigner_keys ?? [], xpubs = rules.cosigner_xpubs ?? [];
  const hasKey = keys.some((x) => x.slice(2) === k.slice(2));
  const x = xpub ? String(xpub).trim() : null;
  if (hasKey && (!x || xpubs.includes(x))) throw new Error("This Crowdlock already has that co-signer key.");
  const next = { ...rules, cosigner_keys: hasKey ? keys : [...keys, k] };
  const newXpubs = x && !xpubs.includes(x) ? [...xpubs, x] : xpubs;
  if (newXpubs.length) next.cosigner_xpubs = newXpubs;
  return next;
}

/** The rules with a new attestor key; a destination then needs a majority of them. Refused once destinations exist. */
export function rulesWithAttestorKey(previousFile, key) {
  const { revision: _r, ...rules } = previousFile;
  if ((rules.destinations?.entries ?? []).length) throw new Error("Its destinations list already has entries, and adding an attestor would mean attesting every one of them again.");
  const k = String(key).trim().toLowerCase();
  const keys = rules.attestor_keys ?? [];
  if (keys.some((x) => x.slice(2) === k.slice(2))) throw new Error("This Crowdlock already has that attestor key.");
  const newKeys = [...keys, k];
  const next = { ...rules, attestor_keys: newKeys, attestor_threshold: Math.floor(newKeys.length / 2) + 1 };
  if (rules.destinations) {
    const hrp = rules.network === "mainnet" ? "bc" : rules.network === "regtest" ? "bcrt" : "tb";
    next.destinations = { ...rules.destinations, threshold: next.attestor_threshold, attestors: newKeys.map((x) => memberAddressForOwnerKey(x, hrp)) };
  }
  return next;
}

/** The rules with a new version of the declaration listed. Its text travels in the bundle beside them. */
export function rulesWithDeclarationVersion(previousFile, { sha256, reason, today }) {
  const { revision: _r, ...rules } = previousFile;
  const later = rules.declaration_versions ?? [];
  if ([rules.declaration, ...later].some((v) => v.sha256 === sha256)) throw new Error("That text is the same as a version already published.");
  const version = (later.length ? later[later.length - 1] : rules.declaration).version + 1;
  return { ...rules, declaration_versions: [...later, { version, file: `declaration-v${version}.txt`, sha256, published: today, reason: String(reason).trim() }] };
}

/** The settings a co-signer can change in signed rules, with no website (James, 21 December 2026). Everything else in the file is identity, keys or lists with jobs of their own. */
export const SETTINGS = ["name", "about", "max_commitment_fee", "minimum_counted_lock_sats", "lock_lengths_years",
  "gathering_window_max_days", "settlement_window_max_days", "destination_wait_days", "relays"];

/**
 * The rules of the last signed revision with some settings changed. Throws,
 * saying why in plain words, if nothing changed or the change would break
 * something already published:
 *  - the fee limit can't come down once there are proposals: commitments
 *    already signed under the old limit would stop counting;
 *  - the destinations' waiting period can't change once there are any: it is
 *    what each was approved under, and what past payments are judged by;
 *  - the gathering and settling limits must still fit every proposal;
 *  - at least one relay must stay, or phones would lose the way from the old
 *    list to the new one.
 * Locks already made are never affected: their terms are in their own script.
 */
export function rulesWithSettings(previousFile, changes) {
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
  const proposals = rules.proposals?.proposals ?? [];
  if (proposals.length && next.max_commitment_fee < rules.max_commitment_fee) {
    throw new Error("The fee limit can't be lowered once there are proposals: commitments already signed under the old limit would stop counting.");
  }
  if (next.destination_wait_days !== rules.destination_wait_days) {
    if ((rules.destinations?.entries ?? []).length) throw new Error("The waiting period can't change once there are destinations: each was approved under it.");
    if (rules.destinations) next.destinations = { ...rules.destinations, minimum_age_days: next.destination_wait_days };
  }
  if (!same(next.relays, rules.relays)) {
    if (!(next.relays ?? []).some((r) => (rules.relays ?? []).includes(r))) throw new Error("Keep at least one of its relays, so phones on the old list can still find the new one.");
    if (Array.isArray(rules.spare_relays)) next.spare_relays = rules.spare_relays.filter((r) => !next.relays.includes(r));
  }
  const r = checkCrowdlock(next);
  if (!r.ok) throw new Error(`Those settings don't check: ${r.problems[0]}`);
  if (proposals.length) {
    const pc = checkProposals(rules.proposals, next);
    if (pc.problems?.length) throw new Error(`That would break a proposal already published: ${pc.problems[0]}`);
  }
  return next;
}

/** Are two links the same file? Host case and a trailing slash aside. */
function sameLink(a, b) {
  const norm = (u) => { try { const x = new URL(String(u)); return `${x.protocol}//${x.host.toLowerCase()}${x.pathname}${x.search}`; } catch { return null; } };
  const na = norm(a), nb = norm(b);
  return na !== null && nb !== null && na === nb;
}

export async function loadCrowdlock(url, fetchImpl = globalThis.fetch, { limitMs = LOAD_LIMIT_MS, cameFrom = null, websiteOnly = false, anchor = null, bundles = null, peek = false } = {}) {
  const fail = (...problems) => ({ ok: false, url, problems });
  const fileUrl = String(url ?? "").trim();
  if (/^http:\/\//i.test(fileUrl)) return fail("a Crowdlock link must start with https://");
  const idFp = fingerprintOfId(fileUrl);
  if (!idFp && !LINK.test(fileUrl)) return fail("that is not a link");

  const getText = async (u, max = SMALL_FILE) => { const r = await getLimited(fetchImpl, u, max, limitMs); if (!r.ok) throw new Error(`${r.status} from ${u}`); return r.text; };
  const getJson = async (u, max = SMALL_FILE) => JSON.parse(await getText(u, max));

  let crowdlock, webProblem = null;
  if (idFp) webProblem = "it has no website, and no signed copy of its rules was found on its relays or on this phone";
  else try { crowdlock = await getJson(fileUrl); }
  catch (e) {
    webProblem = String(e.message).startsWith("404 ")
      ? "There's no Crowdlock file at that link. Check it was copied in full."
      : `could not load the Crowdlock file: ${e.message}`;
  }

  // The signed file, if this Crowdlock has one, wins over the website's copy;
  // and it is how a Crowdlock opens when its website is down.
  let fingerprint = idFp ?? crowdlock?.declaration?.sha256 ?? pinnedFingerprintFor(fileUrl);
  if (!fingerprint && signedFiles) { try { fingerprint = await signedFiles.fingerprintFor(fileUrl); } catch {} }
  // (websiteOnly: the website's own copy, for a co-signer about to sign it.)
  const signed = websiteOnly ? null : await newestSignedFile(fingerprint, crowdlock?.relays, { anchor, bundles, peek });
  if (signed?.conflict) return fail(signed.conflict);
  if (!crowdlock && !signed) return fail(webProblem);

  // Where it lives. The Crowdlocks this app ships with are pinned: their
  // declaration's fingerprint is tied here to the one link they live at, so a
  // copy of one, whatever its file says and whoever its co-signer, opens the
  // real one instead: a home signature alone can't stop a copy that brings its
  // own co-signer and signs its own address. Any other Crowdlock that says where
  // it lives, signed by every one of its co-signer keys (checkHome), is
  // opened from there. Either way the phone goes to the real one, once.
  // Decided before anything else of the file is fetched, so a copy missing
  // its other files still leads to the real one.
  // (Only when this link's own file loaded: with the website down, the
  // signed file is what opens, wherever it was found.)
  const pinned = PINNED[crowdlock?.declaration?.sha256];
  const lives = pinned ?? (crowdlock?.home && checkHome(crowdlock).ok ? crowdlock.home.url : null);
  if (crowdlock && lives && sameLink(lives, fileUrl) === false) {
    if (cameFrom) return fail(`it says it lives at ${lives}, but opening that gave a file that says otherwise`);
    const real = await loadCrowdlock(lives, fetchImpl, { limitMs, cameFrom: fileUrl });
    // Only the same Crowdlock: the same declaration, at the place it names.
    if (real.ok && real.crowdlock?.declaration?.sha256 !== crowdlock.declaration?.sha256) {
      return fail(`it says it lives at ${lives}, but the Crowdlock there is a different one`);
    }
    return real.ok ? { ...real, cameFrom: fileUrl } : fail(`This is a copy of a Crowdlock that lives at ${lives}, and that one couldn't be opened: ${real.problems?.[0] ?? "it didn't load"}`);
  }
  const base = baseFor(fileUrl);
  let declarationText;
  let versionTexts = {};
  const listed = (signed ? signed.file : crowdlock)?.declaration_versions;
  if (Array.isArray(listed) && listed.length > MOST_VERSIONS) {
    return fail(`it lists more than ${MOST_VERSIONS} versions of its declaration`);
  }
  if (signed) {
    // The signed file and the declaration texts it carries, all checked
    // already (checkSigned). The website's copy, if any, is set aside.
    crowdlock = signed.file;
    declarationText = signed.declarationText;
    versionTexts = signed.versionTexts;
    if (!peek) {
      if (signed.newer) { try { await signedFiles.save(crowdlock.declaration.sha256, fileUrl, signed.bundle); } catch {} }
      keepRulesAlive(crowdlock, signed);
    }
  } else {
    try { declarationText = await getText(resolvePath(crowdlock?.declaration?.file, base)); }
    catch (e) { return fail(`could not load its declaration: ${e.message}`); }

    // Later versions of its declaration, each checked against its fingerprint.
    for (const v of Array.isArray(crowdlock?.declaration_versions) ? crowdlock.declaration_versions : []) {
      try { versionTexts[v.version] = await getText(resolvePath(v.file, base)); }
      catch (e) { return fail(`could not load version ${v?.version} of its declaration: ${e.message}`); }
    }
  }

  const fileCheck = checkCrowdlock(crowdlock, { declarationText, versionTexts });
  // An xpub that doesn't stand for one of its co-signer keys would have a
  // hardware wallet build a lock the register never counts.
  if (fileCheck.ok) { const xc = checkCosignerXpubs(crowdlock); if (!xc.ok) return fail(...xc.problems); }
  if (!fileCheck.ok) return fail(...fileCheck.problems);



  let registrations, destinations, registerFrom = "website";
  let webRegisterProblem = null;
  try {
    if (idFp) throw new Error("it has no website");
    registrations = await getJson(resolvePath(crowdlock.register.registrations, base), REGISTER_FILE);
    destinations = await getJson(resolvePath(crowdlock.register.destinations, base), REGISTER_FILE);
  } catch (e) {
    if (!signed) return fail(`could not load its register: ${e.message}`);
    webRegisterProblem = e.message;
  }
  // A Crowdlock with signed rules has no inbox writing its website's
  // register: every phone rebuilds it from the records it can find (the
  // relays, this phone's own copy, the website's if it answered), so all of
  // them agree and none depends on any one of them.
  if (signed && signedFiles?.records) {
    const rebuilt = await rebuildFromEverywhere(crowdlock, registrations, destinations, peek);
    if (!rebuilt) {
      return fail(`Its rules are confirmed (signed by its co-signer, revision ${signed.revision}), but no copy of its register could be found: the website said ${webRegisterProblem ?? "nothing"}, and no relay or saved copy had it`);
    }
    ({ registrations, destinations } = rebuilt);
    registerFrom = rebuilt.from;
  }
  if (!registrations || !destinations) {
    return fail(`Its rules are confirmed (signed by its co-signer, revision ${signed?.revision}), but its register couldn't be loaded: ${webRegisterProblem}`);
  }

  const agree = checkRegisterFiles(crowdlock, { registrations, destinations });
  if (!agree.ok) return fail(...agree.problems);

  // Proposals, if it publishes any. A proposals file that doesn't check is
  // reported, not fatal: the Crowdlock itself is still fine to show.
  let proposals = [], proposalProblems = [];
  if (signed) {
    // A Crowdlock with signed rules publishes its proposals inside them
    // (James, 18 December 2026): publishing one is signing a new revision.
    // A website's proposals file is set aside, like its copy of the rules.
    if (crowdlock.proposals) {
      const pc = checkProposals(crowdlock.proposals, crowdlock);
      proposals = pc.proposals; proposalProblems = pc.problems;
    }
  } else if (crowdlock.register.proposals) {
    try {
      const r = await getLimited(fetchImpl, resolvePath(crowdlock.register.proposals, base), SMALL_FILE * 10, limitMs);
      if (r.ok) {
        const pc = checkProposals(JSON.parse(r.text), crowdlock);
        proposals = pc.proposals; proposalProblems = pc.problems;
      } else if (r.status !== 404) proposalProblems = [`could not load its proposals: ${r.status}`];
    } catch (e) { proposalProblems = [`could not load its proposals: ${e.message}`]; }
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
    destinations,
    proposals,
    proposalProblems,
    // Where its rules came from: a signed file (and which revision), or the website alone.
    signed: signed ? { revision: signed.revision, signer: signed.signer } : null,
    // Where its register came from: "website", or "rebuilt" from the records
    // this phone found (relays, its own copy, the website's).
    registerFrom,
  };
}

// ---------------------------------------------------------------------------
// Sharing a Crowdlock
//
// crowdlock://add?url=<the Crowdlock file's link> opens this app straight onto
// that Crowdlock, checked like any other before it is shown. A phone's own
// camera reads it from a QR code; a web page can use it as a button. It only
// ever carries a link — the app decides nothing from it but where to look.
// ---------------------------------------------------------------------------

/** The app link that opens a Crowdlock in the app. */
export function openLinkFor(fileUrl) {
  return `crowdlock://add?url=${encodeURIComponent(fileUrl)}`;
}

// ---------------------------------------------------------------------------
// Crowdlocks with no website (James, 19 December 2026). A Crowdlock whose
// rules are signed needs no address at all: it is known by its declaration's
// fingerprint, "crowdlock:<fingerprint>", and found on its relays. A link to
// one carries that fingerprint and its co-signer's PUBLIC key (never its
// words), which tells the app whose signature makes the rules real:
//   crowdlock://open?c=<fingerprint>&k=<co-signer public key>
//   https://crowdlock.org/open/#c=<fingerprint>&k=<co-signer public key>
// The key is already public: it is in the rules, on the register and in
// every lock on the chain.
// ---------------------------------------------------------------------------

const ID = /^crowdlock:([0-9a-f]{64})$/;
const PUBKEY = /^0[23][0-9a-f]{64}$/;
/** The name the app keeps a Crowdlock with no website under. */
export function idFor(fingerprint) { return `crowdlock:${String(fingerprint).toLowerCase()}`; }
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

/** The links that open a signed Crowdlock: in the app, and on the web for people without it. */
export function signedLinksFor(fingerprint, key) {
  const q = `c=${fingerprint}&k=${key}`;
  return { app: `crowdlock://open?${q}`, web: `https://crowdlock.org/open/#${q}` };
}

/** The Crowdlock file link inside an app link, or null if it isn't one. */
export function fileUrlFromOpenLink(link) {
  const signedTarget = signedTargetOf(link);
  if (signedTarget) return idFor(signedTarget.fingerprint);
  const m = /^crowdlock:\/\/add\?url=([^&#\s]+)/i.exec(String(link ?? "").trim());
  if (!m) return null;
  let u;
  try { u = decodeURIComponent(m[1]); } catch { return null; }
  // A link shared before a Crowdlock moved still opens it, at its new address.
  return LINK.test(u) ? movedUrl(u, MOVED_ADDRESSES) : null;
}

/** Where to send people when sharing: the Crowdlock's own page if it names one, else its site. */
export function shareLinkFor(loaded) {
  const site = loaded.crowdlock?.site;
  return typeof site === "string" && /^https:\/\//.test(site) ? site : baseFor(loaded.url);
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
 * whose date is still ahead and which meets the minimum. Read from the app's
 * own explorer (see explorerFor), never from anything the register or the
 * Crowdlock's file claims.
 *
 * The only count of people it gives is committed members: members holding at
 * least one lock that counts. A count of signatures is never shown, because a
 * signature costs nothing to make; anyone who wants that number can count the
 * published register.
 */
export async function committedTotal(loaded, fetchImpl = globalThis.fetch, now = Math.floor(Date.now() / 1000)) {
  const { crowdlock, register } = loaded;
  const chain = chainFor(crowdlock, fetchImpl);
  const seen = new Set();
  const committed = new Set();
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
      sats += total; counted++;
      // Its owner, worked out from the lock's own key and not read from the
      // record's label, is a committed member if they are a member at all.
      if (genuine.member) committed.add(genuine.owner);
    }
  }
  return { sats, locks: counted, members: committed.size, notLocks };
}

const CLOSED_AFTER = 3 * 3600;
const closedRecords = new Map();

/**
 * The co-signer's record: every lock on the register that the co-signer helped
 * open before its date, other than for a purchase (method/js/release.mjs: every
 * output a listed destination, money staying locked, or a marker). Read from the
 * chain alone. Which locks it reads about comes from the register and from
 * `remembered`, the locks this phone saw on the register before (locksSeen):
 * a lock taken off the register is still read, and counted in `gone`.
 * Returns { releases: [{ address, member, txid, at, sats, paidTo, confirmed, cosigner, removed? }], unreadable, gone }.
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
  // `rewritten`: the locks this phone saw before are not all still there as
  // they were. Then the record cannot be called clean, whatever it found.
  return { releases, unreadable, gone: watched.gone.length, rewritten: watched.rewritten };
}

// ---------------------------------------------------------------------------
// Locks this phone has seen on a register, and commitments that are only on
// the relays. The rules are the method's
// own (method/js/release.mjs, method/js/proposals.mjs), shared with the
// website; here they are given the app's address prefix for the network.
// ---------------------------------------------------------------------------

/** The locks to read the co-signer's record for: the register's, and those this phone saw there before. */
export function locksToWatch(loaded, remembered = null) {
  return watchLocks({ crowdlock: loaded.crowdlock, register: loaded.register, remembered, hrp: lockHrp(loaded.crowdlock) });
}

/** What this phone remembers of a register's locks now: their terms. */
export function locksSeen(loaded, remembered = null) {
  return seenLocks({ crowdlock: loaded.crowdlock, register: loaded.register, remembered, hrp: lockHrp(loaded.crowdlock) });
}

export { RELAY_ONLY_PER_LOCK };

/** Of what the relays hold for a proposal, what this phone goes on to check. */
export function relayOnlyCommitments(found, { crowdlock, register, inPile = new Set(), proposal = null }) {
  return relayOnly(found, { crowdlock, register, inPile, hrp: lockHrp(crowdlock), proposal });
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
    .map((l) => ({ address: String(l.address).toLowerCase(), locktime: l.locktime, cosignerPubkey: l.cosigner_pubkey }));
}

// ---------------------------------------------------------------------------
// A Crowdlock's destination rules, as this phone last saw them
//
// Who attests a destination, how many must, how long one waits, and the
// destinations list itself are all whatever the Crowdlock's repository says
// today. Whoever can write to it could name an attestor of their own, set the
// wait to none, or cut a revocation off the end of the list. So the phone
// keeps what it saw, says when any of it changes, and pauses committing and
// co-signing until the person has looked.
// ---------------------------------------------------------------------------

/** What this phone remembers of a loaded Crowdlock's destination rules. */
export function rulesOf(loaded) {
  const c = loaded?.crowdlock ?? {};
  const entries = Array.isArray(loaded?.destinations?.entries) ? loaded.destinations.entries : [];
  let head = null;
  try { head = entries.length ? destinationHash(entries[entries.length - 1]) : null; } catch { head = "unreadable"; }
  return {
    attestors: [...(c.attestor_keys ?? [])].map((k) => String(k).toLowerCase()).sort(),
    threshold: c.attestor_threshold ?? null,
    wait: c.destination_wait_days ?? null,
    entries: entries.length,
    head,
    hashes: entries.map((e) => { try { return destinationHash(e); } catch { return "unreadable"; } }),
    // Two more numbers the file's writer could change unseen: the largest fee
    // a commitment may leave, which also decides
    // what the early-release record lets pass as a purchase; and each
    // proposal's target, which is outside its hash and decides "the target
    // is met" and whether the co-signer's button is live.
    fee: typeof c.max_commitment_fee === "number" ? c.max_commitment_fee : null,
    // Where it says it lives: dropped or changed later is worth saying.
    home: typeof c.home?.url === "string" ? c.home.url : null,
    targets: Object.fromEntries((Array.isArray(loaded?.proposals) ? loaded.proposals : [])
      .filter((p) => typeof p?.hash === "string" && Number.isInteger(p?.target?.sats))
      .map((p) => [p.hash, p.target.sats])),
    titles: Object.fromEntries((Array.isArray(loaded?.proposals) ? loaded.proposals : [])
      .filter((p) => typeof p?.hash === "string").map((p) => [p.hash, String(p.title ?? "a proposal").slice(0, 60)])),
  };
}

/**
 * What to remember when nothing changed: the rules as they are now, with
 * each proposal's target kept at the HIGHEST this phone has seen. A target is
 * restated as the price moves, so a small fall is ordinary; remembering the
 * highest means one walked down in small steps is still noticed.
 */
export function rulesKept(seen, now) {
  const targets = { ...(now.targets ?? {}) };
  for (const [hash, sats] of Object.entries(seen?.targets ?? {})) if (hash in targets && sats > targets[hash]) targets[hash] = sats;
  return { ...now, targets };
}

/**
 * What changed since `seen` (null the first time: nothing to compare).
 * Returns { changed, notes }: one plain sentence per change. Adding entries
 * to the end of the list is how it grows and is not a change.
 */
export function rulesChanges(seen, now) {
  if (!seen || typeof seen !== "object") return { changed: false, notes: [] };
  const notes = [];
  const added = now.attestors.filter((k) => !(seen.attestors ?? []).includes(k));
  const removed = (seen.attestors ?? []).filter((k) => !now.attestors.includes(k));
  for (const k of added) notes.push(`An attestor was added: ${k.slice(0, 10)}…${k.slice(-8)}. An attestor approves where committed money may be paid.`);
  for (const k of removed) notes.push(`An attestor was removed: ${k.slice(0, 10)}…${k.slice(-8)}.`);
  if (seen.threshold !== now.threshold) notes.push(`The number of attestors a destination needs went from ${seen.threshold} to ${now.threshold}.`);
  if (seen.wait !== now.wait) notes.push(`The waiting period before a new destination can be paid went from ${seen.wait} to ${now.wait} days.`);
  const kept = (seen.hashes ?? []).every((h, i) => now.hashes[i] === h);
  if (now.entries < (seen.entries ?? 0)) notes.push(`The destinations list is shorter than when you last looked (${now.entries} entries, was ${seen.entries}). Nothing is ever meant to be taken off it: a revocation may have been removed.`);
  else if (!kept) notes.push("An earlier entry in the destinations list has been rewritten. Nothing on it is ever meant to change.");
  // Only where this phone has something to compare: rules remembered before
  // these two were kept say nothing about them.
  if ("home" in seen && seen.home && seen.home !== now.home) {
    notes.push(now.home
      ? `It said it lived at ${seen.home}, and now says ${now.home}.`
      : `It said it lived at ${seen.home}, signed by its co-signer, and no longer says where it lives. A copy put up somewhere else would look like this.`);
  }
  if ("fee" in seen && seen.fee !== now.fee) {
    const pc = (v) => (typeof v === "number" ? `${+(v * 100).toFixed(4)}%` : "not set");
    notes.push(`The largest network fee a commitment may leave went from ${pc(seen.fee)} to ${pc(now.fee)} of what it commits. The same limit decides what the co-signer's record lets pass as a purchase.`);
  }
  for (const [hash, was] of Object.entries(seen.targets ?? {})) {
    const is = now.targets?.[hash];
    if (Number.isInteger(is) && is * 2 < was) {
      notes.push(`The target of "${now.titles?.[hash] ?? "a proposal"}" was cut from ${was} to ${is} sats, to less than half. A target is restated as the price moves, but not by that much: with a lower target, far less has to be committed before the co-signer completes.`);
    }
  }
  return { changed: notes.length > 0, notes };
}

/**
 * Put a lock on the Crowdlock's register, through its lock endpoint. Needs the
 * lock's money to have confirmed. Returns { ok: true } or { ok: false, error }.
 * "Already on the register" counts as success.
 */
export async function submitLock(crowdlock, { ownerPubkey, cosignerPubkey, locktime, address }, fetchImpl = globalThis.fetch) {
  if (!crowdlock.lock_endpoint) {
    return { ok: false, error: "this Crowdlock has no lock endpoint — submit the lock by pull request instead" };
  }
  try {
    const res = await fetchImpl(crowdlock.lock_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ owner_pubkey: ownerPubkey, cosigner_pubkey: cosignerPubkey, locktime, address }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) return { ok: true };
    if (res.status === 409 && /already on the register/.test(body.error ?? "")) return { ok: true };
    return { ok: false, error: body.error ?? `the register answered ${res.status}` };
  } catch {
    return { ok: false, error: "could not reach the register — the lock is safe, it will be tried again" };
  }
}

/**
 * Send a signed registration to the Crowdlock's join endpoint.
 * Returns { ok: true, n } or { ok: false, error }.
 */
export async function submitJoin(crowdlock, { address, signature }, fetchImpl = globalThis.fetch) {
  if (!crowdlock.join_endpoint) {
    return { ok: false, error: "this Crowdlock has no join endpoint — submit your registration by pull request instead" };
  }
  try {
    const res = await fetchImpl(crowdlock.join_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address, signature }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) return { ok: true, n: body.n };
    return { ok: false, error: body.error ?? `the register answered ${res.status}`, alternative: body.alternative };
  } catch {
    return { ok: false, error: "could not reach the register — your signature is fine, try again in a moment" };
  }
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
 * The GitHub repository behind a Crowdlock published on GitHub Pages, from
 * its file's link — or null if it isn't hosted that way.
 */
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
  // and none while the website hasn't caught up with it yet either.
  const before = x([...seen, ...(expected ?? [])]), after = x(now);
  const added = (now ?? []).filter((k) => !before.has(String(k).toLowerCase().slice(2)));
  const removed = seen.filter((k) => !after.has(String(k).toLowerCase().slice(2)));
  return { added, removed, changed: added.length + removed.length > 0 };
}

/** The public history of a Crowdlock's file on GitHub, where any key change shows who made it. */
export function historyLinkFor(fileUrl) {
  const where = repoFromFileUrl(fileUrl), path = pathInRepo(fileUrl);
  return where && path ? `https://github.com/${where.owner}/${where.repo}/commits/main/${path}` : null;
}

/** Where a Crowdlock's file sits inside its repository, from its link. */
export function pathInRepo(fileUrl, domains = OWN_DOMAINS) {
  const u = String(fileUrl ?? "");
  const site = ownDomainOf(u, domains);
  if (site) { const rest = u.slice(site.length).split(/[?#]/)[0]; return rest ? decodeURIComponent(rest) : null; }
  const m = /^https:\/\/[a-z0-9-]+\.github\.io\/[A-Za-z0-9._-]+\/(.+)$/i.exec(u);
  return m ? decodeURIComponent(m[1].split(/[?#]/)[0]) : null;
}

/** The GitHub repository behind a Crowdlock file's link: from a github.io address, or a site on its own domain the build knows. */
export function repoFromFileUrl(fileUrl, domains = OWN_DOMAINS) {
  const site = ownDomainOf(String(fileUrl ?? ""), domains);
  if (site) return { ...domains[site] };
  const m = /^https:\/\/([a-z0-9-]+)\.github\.io\/([A-Za-z0-9._-]+)\//i.exec(String(fileUrl ?? ""));
  return m ? { owner: m[1], repo: m[2] } : null;
}

function ownDomainOf(u, domains) {
  return Object.keys(domains ?? {}).find((site) => u.startsWith(site)) ?? null;
}

/**
 * What a Crowdlock's published inbox version means, given the app's.
 *   "source"   The Crowdlock method's reference repository, where this code is written — never offered an update
 *   "current"  up to date
 *   "behind"   an update is available
 *   "unknown"  not made by the app
 * `published` is the text of its method/relay/VERSION, or null if there is none.
 */
export function versionStatus(published, appVersion, hasInbox) {
  const v = typeof published === "string" ? published.trim() : null;
  if (v === "source") return "source";
  if (v === null) return hasInbox ? "behind" : "unknown";   // made before versions existed
  return v >= appVersion ? "current" : "behind";
}

/** The changes a Crowdlock on `published` would get by updating. */
export function changesSince(published, changes) {
  const v = typeof published === "string" ? published.trim() : "";
  return changes.filter((c) => c.version > v);
}
