// What the phone keeps, all of it in the system's encrypted keystore (Android
// Keystore, via expo-secure-store): never in plain app storage, never sent
// anywhere. If the app is deleted it is gone from the phone, which is why the
// recovery words are written down first, and why restoring from them must work.
import * as SecureStore from "expo-secure-store";
import { moveRecords } from "./moves.mjs";

// ---------------------------------------------------------------------------
// The wallet, in two entries
//
//   WALLET  what the app needs to show the wallet: its public account, or a
//           Ledger's details. Not secret. Read at every start.
//   SECRET  the recovery words (a words wallet only; a Ledger keeps its own
//           key). Read only at the moment something is signed. Where the
//           phone has a fingerprint or face unlock, the keystore hands the
//           words over only after the person passes it ("locked").
//
// A locked entry is thrown away by the phone itself if a fingerprint or face
// is added or removed in its settings: reading it then gives nothing, and the
// person types their recovery words again. That is the phone's own rule, and
// the safe one.
// ---------------------------------------------------------------------------
const WALLET = "crowdlock.wallet.v2";
const SECRET = "crowdlock.secret.v2";
// Before 16 November 2026 one entry held either the words or a Ledger's details.
const OLD = "crowdlock.words.v1";

/** Can this phone lock the words to a fingerprint or face? (It needs one set up, of the strong kind.) */
export function canLock(): boolean {
  try { return SecureStore.canUseBiometricAuthentication(); } catch { return false; }
}

async function writeWords(words: string, lock: boolean): Promise<void> {
  await SecureStore.deleteItemAsync(SECRET).catch(() => {});
  await SecureStore.setItemAsync(SECRET, words, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    ...(lock ? { requireAuthentication: true, authenticationPrompt: "Confirm it's you, to lock this wallet to you" } : {}),
  });
}

/** The saved wallet, as the public text the app starts from; null if there is none. */
export async function loadWalletText(): Promise<string | null> {
  return SecureStore.getItemAsync(WALLET);
}

/** What an install from before the two entries saved: the words, or a Ledger's details. */
export async function loadOldEntry(): Promise<string | null> {
  return SecureStore.getItemAsync(OLD);
}

/**
 * Save a words wallet. The words are locked to the person's fingerprint or
 * face where the phone can (it asks for it now); if they cancel, or the phone
 * can't, the words are saved unlocked and the lock can be turned on later.
 * `textFor(locked)` gives the public text to save beside them. Returns it.
 */
export async function saveWordsWallet(words: string, textFor: (locked: boolean) => string, lock = canLock()): Promise<string> {
  let locked = lock;
  try { await writeWords(words, locked); }
  catch (e) {
    if (!locked) throw e;
    locked = false;
    await writeWords(words, false);
  }
  // Unlocked words can be read back, so they are: if the phone did not keep them, say so now.
  if (!locked && (await SecureStore.getItemAsync(SECRET)) !== words) throw new Error("the phone did not save the recovery words");
  const text = textFor(locked);
  await SecureStore.setItemAsync(WALLET, text);
  await SecureStore.deleteItemAsync(OLD).catch(() => {});
  return text;
}

/** Save a Ledger wallet: only its public details; any words on this phone are forgotten. */
export async function saveLedgerWallet(text: string): Promise<void> {
  await SecureStore.setItemAsync(WALLET, text);
  await SecureStore.deleteItemAsync(SECRET).catch(() => {});
  await SecureStore.deleteItemAsync(OLD).catch(() => {});
}

/**
 * The recovery words, for signing. On a locked wallet the phone asks for the
 * fingerprint or face first, showing `prompt`; cancelling rejects. Null means
 * the phone no longer has them (see the note above about changed fingerprints).
 */
export async function readWords(prompt: string): Promise<string | null> {
  const words = await SecureStore.getItemAsync(SECRET, { authenticationPrompt: prompt });
  if (words) return words;
  // An install from before the two entries whose move didn't finish.
  const old = await SecureStore.getItemAsync(OLD);
  return old && !old.startsWith("ledger:") ? old : null;
}

export async function forgetWallet(): Promise<void> {
  await SecureStore.deleteItemAsync(WALLET);
  await SecureStore.deleteItemAsync(SECRET);
  await SecureStore.deleteItemAsync(OLD);
}

// ---------------------------------------------------------------------------
// Co-signer keys kept on this phone
//
// A co-signer signs on this same online phone whatever happens, so typing its
// 12 words in afresh each time protects nothing: it only brings the paper out
// and puts the words in front of eyes and keyboards again. So a co-signer may
// keep its key here instead, one entry per key, each locked to the
// fingerprint or face (never unlocked: a phone without one can't keep it).
// Like the wallet's, an entry is thrown away by the phone if its fingerprints
// or faces change; the words are then typed again once. The paper stays the
// backup. The test app and the real app are separate installs, so each keeps
// only its own network's keys.
//
//   COSIGNERS            the public keys kept (not secret)
//   crowdlock.cosigner.  one entry per key, holding its words
// ---------------------------------------------------------------------------
const COSIGNERS = "crowdlock.cosigners.v1";
const cosignerEntry = (pub: string) => `crowdlock.cosigner.${pub.toLowerCase()}`;

/** The co-signer keys kept on this phone, by public key. */
export async function keptCosignerKeys(): Promise<string[]> {
  try { const v = JSON.parse((await SecureStore.getItemAsync(COSIGNERS)) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}

/** Keep a co-signer key's words on this phone, locked to the fingerprint or face (it asks for it now). */
export async function keepCosignerKey(pub: string, words: string): Promise<void> {
  if (!canLock()) throw new Error("This phone has no fingerprint or face unlock set up, so it can't keep a co-signer key safely. Type the words each time instead.");
  const p = pub.toLowerCase();
  await SecureStore.deleteItemAsync(cosignerEntry(p)).catch(() => {});
  await SecureStore.setItemAsync(cosignerEntry(p), words, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    requireAuthentication: true, authenticationPrompt: "Confirm it's you, to keep this co-signer key on this phone",
  });
  const all = await keptCosignerKeys();
  if (!all.includes(p)) await SecureStore.setItemAsync(COSIGNERS, JSON.stringify([...all, p]));
}

/**
 * A kept co-signer key's words, for signing, after the fingerprint or face
 * check (cancelling rejects). Null if the phone no longer has them, and the
 * key is then no longer listed as kept.
 */
export async function readCosignerWords(pub: string, prompt: string): Promise<string | null> {
  const words = await SecureStore.getItemAsync(cosignerEntry(pub), { requireAuthentication: true, authenticationPrompt: prompt });
  if (!words) await forgetCosignerKey(pub);
  return words;
}

export async function forgetCosignerKey(pub: string): Promise<void> {
  const p = pub.toLowerCase();
  await SecureStore.deleteItemAsync(cosignerEntry(p)).catch(() => {});
  await SecureStore.setItemAsync(COSIGNERS, JSON.stringify((await keptCosignerKeys()).filter((x) => x !== p)));
}

// How fast the fan wants their transactions to confirm: slow, normal or fast.
// Only a preference, so it is kept beside the rest, not with the words.
const FEE_SPEED = "crowdlock.feespeed.v1";
export type FeeSpeed = "slow" | "normal" | "fast";

export async function loadFeeSpeed(): Promise<FeeSpeed> {
  try { const v = await SecureStore.getItemAsync(FEE_SPEED); return v === "slow" || v === "fast" ? v : "normal"; } catch { return "normal"; }
}

export async function saveFeeSpeed(v: FeeSpeed): Promise<void> {
  try { await SecureStore.setItemAsync(FEE_SPEED, v); } catch {}
}

// Light or dark: the phone's own setting, or the fan's own choice. Only a preference.
const LOOK = "crowdlock.look.v1";
export type SavedLook = "phone" | "light" | "dark";

export async function loadLook(): Promise<SavedLook> {
  try { const v = await SecureStore.getItemAsync(LOOK); return v === "light" || v === "dark" ? v : "phone"; } catch { return "phone"; }
}

export async function saveLook(v: SavedLook): Promise<void> {
  try { await SecureStore.setItemAsync(LOOK, v); } catch {}
}

// The Crowdlocks on this phone, each added by the fan. Not secret,
// but kept beside the words so removing the wallet removes them too.
const ADDED = "crowdlock.added.v1";

export async function loadAddedCrowdlocks(): Promise<string[]> {
  try { return JSON.parse((await SecureStore.getItemAsync(ADDED)) ?? "[]"); } catch { return []; }
}

export async function saveAddedCrowdlocks(urls: string[]): Promise<void> {
  await SecureStore.setItemAsync(ADDED, JSON.stringify(urls));
}

// Every install used to list one Crowdlock from the start (LISTED_BEFORE in
// build.mjs). A phone that already has a wallet when this first runs is one of
// those, and keeps it on its list. A new install starts with none. Runs once,
// and is noted only when it is done, so one that fails is tried again.
const LIST_KEPT = "crowdlock.listkept.v1";

export async function keepOldList(listedBefore: string): Promise<void> {
  try {
    if (await SecureStore.getItemAsync(LIST_KEPT)) return;
    if ((await SecureStore.getItemAsync(WALLET)) || (await SecureStore.getItemAsync(OLD))) {
      const added = JSON.parse((await SecureStore.getItemAsync(ADDED)) ?? "[]");
      if (!added.includes(listedBefore)) await saveAddedCrowdlocks([listedBefore, ...added]);
    }
    await SecureStore.setItemAsync(LIST_KEPT, "yes");
  } catch {}
}

export async function forgetAddedCrowdlocks(): Promise<void> {
  await SecureStore.deleteItemAsync(ADDED);
}

// The terms of every lock this wallet makes: which Crowdlock, the address, the
// date and the co-signer. Saved BEFORE the money is sent, because the terms
// are what let the money come home: without the date nobody can rebuild the
// lock. A new phone can find a lock again from the register, or from the
// wallet's own payments and the co-signer key in the Crowdlock's link
// (findOwnLocks); this copy means this phone needs neither.
// A lock's terms, kept on the phone: with these and the wallet's own key, a
// lock can be taken home after its date with nothing from anybody else, the
// Crowdlock's own website included. `cosignerXpub` is what a Ledger needs to
// do that; `name` is only for showing the lock when its Crowdlock can't be
// loaded. Both are filled in whenever the Crowdlock is next read.
export type SavedLock = { crowdlock: string; address: string; locktime: number; cosignerPubkey: string; cosignerXpub?: string; name?: string };
const LOCKS = "crowdlock.locks.v1";

export async function loadSavedLocks(): Promise<SavedLock[]> {
  try { return JSON.parse((await SecureStore.getItemAsync(LOCKS)) ?? "[]"); } catch { return []; }
}

export async function saveLock(lock: SavedLock): Promise<void> {
  const all = await loadSavedLocks();
  if (!all.some((l) => l.address === lock.address)) all.push(lock);
  await SecureStore.setItemAsync(LOCKS, JSON.stringify(all));
  // Read it back: if the phone did not keep it, the money must not be sent.
  if (!(await loadSavedLocks()).some((l) => l.address === lock.address)) {
    throw new Error("the phone did not save the lock's terms, so nothing was sent");
  }
}

/**
 * Keep these locks' terms on the phone: any it doesn't hold yet (a lock made
 * on the website, or before the app was reinstalled, is found on the register
 * and kept from then on), and a co-signer xpub or a name it was missing.
 * Never removes or changes a lock's own terms. Never throws: reading a
 * Crowdlock must not fail because the phone's store is full. But it says
 * whether every lock is now kept, read back to be sure, so the screen can say
 * when one isn't: a lock whose terms aren't kept here can't be taken home
 * while its site is down.
 */
export async function rememberLocks(locks: SavedLock[]): Promise<boolean> {
  try {
    const all = await loadSavedLocks();
    let changed = false;
    for (const l of locks) {
      const have = all.find((x) => x.address === l.address);
      if (!have) { all.push(l); changed = true; continue; }
      if (l.cosignerXpub && have.cosignerXpub !== l.cosignerXpub) { have.cosignerXpub = l.cosignerXpub; changed = true; }
      if (l.name && have.name !== l.name) { have.name = l.name; changed = true; }
    }
    if (changed) await SecureStore.setItemAsync(LOCKS, JSON.stringify(all));
    const kept = await loadSavedLocks();
    return locks.every((l) => kept.some((x) => x.address === l.address));
  } catch { return false; }
}

export async function forgetSavedLocks(): Promise<void> {
  await SecureStore.deleteItemAsync(LOCKS);
}

// The co-signer keys this phone last saw for each Crowdlock, so it can say when
// they change. Not secret. A change is a public commit anyone can read; this is
// what makes somebody look at it.
const SEEN_KEYS = "crowdlock.seenkeys.v1";

export async function loadSeenKeys(url: string): Promise<string[] | null> {
  try { return JSON.parse((await SecureStore.getItemAsync(SEEN_KEYS)) ?? "{}")[url] ?? null; } catch { return null; }
}

export async function saveSeenKeys(url: string, keys: string[]): Promise<void> {
  let all: Record<string, string[]> = {};
  try { all = JSON.parse((await SecureStore.getItemAsync(SEEN_KEYS)) ?? "{}"); } catch {}
  all[url] = keys;
  await SecureStore.setItemAsync(SEEN_KEYS, JSON.stringify(all));
}

// A Crowdlock's destination rules as this phone last saw them: its
// destinations list, its waiting period, its fee limit and targets (see
// rulesOf in src/crowdlocks.mjs). Not secret. A change is what makes somebody
// look before committing or co-signing.
const SEEN_RULES = "crowdlock.seenrules.v1";

export async function loadSeenRules(url: string): Promise<any | null> {
  try { return JSON.parse((await SecureStore.getItemAsync(SEEN_RULES)) ?? "{}")[url] ?? null; } catch { return null; }
}

export async function saveSeenRules(url: string, rules: any): Promise<void> {
  let all: Record<string, any> = {};
  try { all = JSON.parse((await SecureStore.getItemAsync(SEEN_RULES)) ?? "{}"); } catch {}
  all[url] = rules;
  await SecureStore.setItemAsync(SEEN_RULES, JSON.stringify(all));
}

// The locks this phone has seen holding bitcoin, for each Crowdlock: their terms
// only (owner key, co-signer key, date), which are public. The co-signer's
// record goes on checking them whether or not the register lists them, and junk
// can't crowd them off this phone's register (locksSeen in src/crowdlocks.mjs).
// At most 500.
const SEEN_LOCKS = "crowdlock.seenlocks.v1";

export async function loadSeenLocks(url: string): Promise<any> {
  try { return JSON.parse((await SecureStore.getItemAsync(SEEN_LOCKS)) ?? "{}")[url] ?? null; } catch { return null; }
}

export async function saveSeenLocks(url: string, locks: any): Promise<void> {
  let all: Record<string, any> = {};
  try { all = JSON.parse((await SecureStore.getItemAsync(SEEN_LOCKS)) ?? "{}"); } catch {}
  all[url] = locks;
  await SecureStore.setItemAsync(SEEN_LOCKS, JSON.stringify(all));
}

// Keys this phone added itself, waiting to be read back in the rules. Kept
// apart from what it has seen: treating an added key as already seen made an
// older copy of the rules look like the key had been removed.
const EXPECTED_KEYS = "crowdlock.expectedkeys.v1";

export async function loadExpectedKeys(url: string): Promise<string[]> {
  try { return JSON.parse((await SecureStore.getItemAsync(EXPECTED_KEYS)) ?? "{}")[url] ?? []; } catch { return []; }
}

export async function saveExpectedKeys(url: string, keys: string[]): Promise<void> {
  let all: Record<string, string[]> = {};
  try { all = JSON.parse((await SecureStore.getItemAsync(EXPECTED_KEYS)) ?? "{}"); } catch {}
  if (keys.length) all[url] = keys; else delete all[url];
  await SecureStore.setItemAsync(EXPECTED_KEYS, JSON.stringify(all));
}

// What a Ledger has approved (each lock's rules, once) and its fingerprint.
// Not secret — it proves nothing without the device — but keeping it means
// the device isn't asked to approve the same lock twice.
const LEDGER_STORE = "crowdlock.ledgerstore.v1";

export async function loadLedgerStore(): Promise<any> {
  try { return JSON.parse((await SecureStore.getItemAsync(LEDGER_STORE)) ?? "{}"); } catch { return {}; }
}

export async function saveLedgerStore(store: any): Promise<void> {
  await SecureStore.setItemAsync(LEDGER_STORE, JSON.stringify(store ?? {}));
}

export async function forgetLedgerStore(): Promise<void> {
  await SecureStore.deleteItemAsync(LEDGER_STORE);
}

// New versions of a declaration this wallet has signed and a relay has taken,
// and when, until the register shows them. Without this, closing the app
// straight after signing brings back the card asking for the signature. Kept
// for a day only: a relay can take a record and lose it, and if the register
// still doesn't have it by then, asking again is right. Not secret.
const SENT_SIGNATURES = "crowdlock.sentsignatures.v1";
const SENT_SIGNATURE_MS = 24 * 60 * 60 * 1000;

async function readSentSignatures(now: number): Promise<Record<string, number>> {
  try {
    const all = JSON.parse((await SecureStore.getItemAsync(SENT_SIGNATURES)) ?? "{}") ?? {};
    // One dated in the future (the phone's clock was put back) counts for nothing.
    return Object.fromEntries(Object.entries(all).filter(([, at]) => typeof at === "number" && at <= now && now - at < SENT_SIGNATURE_MS)) as Record<string, number>;
  } catch { return {}; }
}

/** Was this signature sent from this phone in the last day? */
export async function sentLately(what: string, now = Date.now()): Promise<boolean> {
  return Object.hasOwn(await readSentSignatures(now), what);
}

/** Note a signature a relay has taken. Never call this for one that couldn't be sent. */
export async function saveSentSignature(what: string, now = Date.now()): Promise<void> {
  const all = await readSentSignatures(now);
  all[what] = now;
  await SecureStore.setItemAsync(SENT_SIGNATURES, JSON.stringify(all));
}

export async function forgetSentSignatures(): Promise<void> {
  await SecureStore.deleteItemAsync(SENT_SIGNATURES);
}

// This phone's own commitments, exactly as posted, by proposal, until its
// settling ends: relays can drop them first, and then only this copy is left to
// give back (keepPileAlive in crowdlocks.mjs). Public, like any commitment.
const OWN_POSTS = "crowdlock.ownposts.v1";

async function readOwnPosts(now: number): Promise<Record<string, { until: number; events: any[] }>> {
  try {
    const all: Record<string, any> = JSON.parse((await SecureStore.getItemAsync(OWN_POSTS)) ?? "{}") ?? {};
    return Object.fromEntries(Object.entries(all).filter(([, x]) => Array.isArray(x?.events) && x.until > now));
  } catch { return {}; }
}

export async function loadOwnPosts(proposal: { hash: string }, now = Date.now()): Promise<any[]> {
  return (await readOwnPosts(now))[proposal.hash]?.events ?? [];
}

let lastOwnPost: Promise<unknown> = Promise.resolve(); // one change at a time, as above
export function keepOwnPost(proposal: { hash: string; settles_by: string }, event: any, now = Date.now()): Promise<void> {
  const next = lastOwnPost.then(async () => {
    const all = await readOwnPosts(now), until = Date.parse(proposal.settles_by);
    const events = all[proposal.hash]?.events ?? [];
    if (!(until > now) || events.some((e) => e.id === event.id)) return;
    all[proposal.hash] = { until, events: [...events, event] };
    await SecureStore.setItemAsync(OWN_POSTS, JSON.stringify(all));
  });
  lastOwnPost = next.catch(() => {});
  return next;
}

export async function forgetOwnPosts(): Promise<void> {
  await SecureStore.deleteItemAsync(OWN_POSTS);
}

// When a Crowdlock's address has changed, refile everything above that is
// kept under its old address (see ./moves.mjs). Run at every start, before
// anything reads these records; running it again changes nothing. A failure
// leaves the records as they were, under the old address, to try next start.
export async function moveSavedRecords(moves: string[][]): Promise<boolean> {
  try {
    const read = async (key: string, empty: string) => JSON.parse((await SecureStore.getItemAsync(key)) ?? empty);
    const before = {
      locks: await read(LOCKS, "[]"),
      seen: await read(SEEN_KEYS, "{}"),
      expected: await read(EXPECTED_KEYS, "{}"),
      added: await read(ADDED, "[]"),
    };
    const after = moveRecords(before, moves);
    if (!after.changed) return false;
    // Lock terms first, and checked, because they are the ones that matter.
    await SecureStore.setItemAsync(LOCKS, JSON.stringify(after.locks));
    const kept = await loadSavedLocks();
    if (kept.length !== after.locks.length) return false;
    await SecureStore.setItemAsync(SEEN_KEYS, JSON.stringify(after.seen));
    await SecureStore.setItemAsync(EXPECTED_KEYS, JSON.stringify(after.expected));
    await SecureStore.setItemAsync(ADDED, JSON.stringify(after.added));
    return true;
  } catch { return false; }
}

// The newest signed file of each Crowdlock this phone has accepted
// (spec/signed-file.md), by declaration fingerprint, and which links have led
// to which fingerprint. Public: kept so a Crowdlock still opens when its
// every relay is silent, and so nothing older is ever accepted
// after it.
const SIGNED_FILES = "crowdlock.signedfiles.v1";

async function readSigned(): Promise<{ byFp: Record<string, any>; urls: Record<string, string>; anchors: Record<string, string>; links: Record<string, string> }> {
  try { const x = JSON.parse((await SecureStore.getItemAsync(SIGNED_FILES)) ?? "{}"); return { byFp: x.byFp ?? {}, urls: x.urls ?? {}, anchors: x.anchors ?? {}, links: x.links ?? {} }; }
  catch { return { byFp: {}, urls: {}, anchors: {}, links: {} }; }
}

/**
 * The co-signer public key a link named for a Crowdlock this phone had never
 * seen: where trust in its rules starts. Never replaced: a later link can't
 * swap in another key, and once a signed file is accepted its signer counts.
 * The newest link's key is noted beside it, for one thing only: saying which
 * side is real if an old key has handed the Crowdlock to two (chooseFile).
 * `link` false: one picked in Find, which nobody vouched for.
 */
export async function saveLinkedAnchor(fingerprint: string, key: string, link = true): Promise<void> {
  const all = await readSigned();
  if (link) all.links[fingerprint] = key;
  if (!all.anchors[fingerprint] && !all.byFp[fingerprint]) all.anchors[fingerprint] = key;
  await SecureStore.setItemAsync(SIGNED_FILES, JSON.stringify(all));
}

export async function loadLinkedAnchor(fingerprint: string): Promise<string | null> {
  return (await readSigned()).anchors[fingerprint] ?? null;
}

export async function loadNewestLink(fingerprint: string): Promise<string | null> {
  return (await readSigned()).links[fingerprint] ?? null;
}

export async function loadSignedFile(fingerprint: string): Promise<any | null> {
  return (await readSigned()).byFp[fingerprint] ?? null;
}

export async function saveSignedFile(fingerprint: string, url: string, bundle: any): Promise<void> {
  const all = await readSigned();
  all.byFp[fingerprint] = bundle;
  all.urls[url] = fingerprint;
  await SecureStore.setItemAsync(SIGNED_FILES, JSON.stringify(all));
}

export async function fingerprintForLink(url: string): Promise<string | null> {
  return (await readSigned()).urls[url] ?? null;
}

// The register of each Crowdlock with signed rules, as this phone last
// rebuilt it, by declaration fingerprint, and when this phone last posted its
// records again. Public, like the register itself: kept so the register still
// opens when no relay has it, and so its records can be posted
// again before relays drop them.
const REGISTERS = "crowdlock.registers.v1";

async function readRegisters(): Promise<Record<string, any>> {
  try { return JSON.parse((await SecureStore.getItemAsync(REGISTERS)) ?? "{}"); } catch { return {}; }
}

export async function loadSavedRegister(fingerprint: string): Promise<any | null> {
  return (await readRegisters())[fingerprint]?.register ?? null;
}

// One change at a time: two at once would each write back what they read, and
// the later would undo the earlier. Relays finish being posted to at any moment.
let lastChange: Promise<unknown> = Promise.resolve();
function changeRegisters(key: string, change: Record<string, any>): Promise<void> {
  const next = lastChange.then(async () => {
    const all = await readRegisters();
    all[key] = { ...(all[key] ?? {}), ...change };
    await SecureStore.setItemAsync(REGISTERS, JSON.stringify(all));
  });
  lastChange = next.catch(() => {});
  return next;
}

export async function saveRegisterCopy(fingerprint: string, register: any): Promise<void> {
  await changeRegisters(fingerprint, { register });
}

/** When this was last posted again: a Crowdlock's records, its rules, or either on one relay (keepAlive in crowdlocks.mjs). */
export async function lastRepostOf(what: string): Promise<number | null> {
  return (await readRegisters())[what]?.reposted ?? null;
}

export async function setLastRepostOf(what: string, when: number): Promise<void> {
  await changeRegisters(what, { reposted: when });
}

// More → About this app → Advanced: your own block explorer and relays (src/advanced.mjs).
const ADVANCED = "crowdlock.advanced.v1";
export type AdvancedSettings = { explorer: string | null; onlyMine: boolean; relays: string[] };
export async function loadAdvanced(): Promise<AdvancedSettings | null> {
  try { const t = await SecureStore.getItemAsync(ADVANCED); return t ? JSON.parse(t) : null; } catch { return null; }
}
export async function saveAdvanced(a: AdvancedSettings): Promise<void> {
  await SecureStore.setItemAsync(ADVANCED, JSON.stringify(a));
}

// Notes about locking that are shown before a first lock and not every time:
// nobody outside has reviewed the code yet, and tax rules differ by country.
// Both stay in Help, under Lock.
const LOCK_NOTES = "crowdlock.locknotes.v1";
export async function lockNotesSeen(): Promise<boolean> { return (await SecureStore.getItemAsync(LOCK_NOTES)) === "seen"; }
export async function saveLockNotesSeen(): Promise<void> { await SecureStore.setItemAsync(LOCK_NOTES, "seen"); }
