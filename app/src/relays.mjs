// Posting a signed registration or lock to a Crowdlock's Nostr relays, and
// reading them back (method/js/records.mjs). Network code only: the record is
// already signed by the key module, or is pure facts about the chain. Signing
// the wrapping Nostr event and the relay protocol are nostr-tools', with a
// throwaway Nostr key each time — the Nostr signature is transport only.

import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { Relay } from "nostr-tools/relay";
import { recordEventTemplate, recordFromEvent, RECORD_KIND, MEMBER_TAG } from "../../method/js/records.mjs";
import { FILE_KIND, fileEventTemplate, bundleFromEvent } from "../../method/js/rulebook.mjs";
import { commitmentEventTemplate, commitmentFromEvent, oncePerRecord, PROPOSAL_TAG } from "../../method/js/proposals.mjs";

import { hrpFor } from "../../method/js/lockrecord.mjs";
import { COUNT_TAG, PAGE_TAG, isPage } from "../../method/js/tally.mjs";
import { readBack } from "../../method/js/readback.mjs";

const TIMEOUT = 12000;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("no answer")), ms))]);

/**
 * Post one record to every relay the Crowdlock names.
 * Returns { ok, accepted, total, failures } — ok if at least one relay took it.
 */
// Relays the person added under More → Advanced: added to every list, never replacing it.
let mine = [];
export function setMyRelays(list) { mine = Array.isArray(list) ? [...list] : []; }
const plus = (list) => [...new Set([...(list ?? []), ...mine])];
/** A list of relays with the person's own added. */
export const withMyRelays = plus;

/** Does this relay answer? Connects and closes. */
export async function testRelay(url, ms = 8000) {
  let relay;
  try { relay = await withTimeout(Relay.connect(url), ms); return true; }
  catch { return false; }
  finally { try { relay?.close(); } catch {} }
}

export async function postToRelays(crowdlock, record) {
  const relays = crowdlock.relays ?? [];
  const event = finalizeEvent(
    recordEventTemplate(record, crowdlock.declaration.sha256, Math.floor(Date.now() / 1000)),
    generateSecretKey(),
  );
  const results = await Promise.all(plus(relays).map(async (url) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(url), TIMEOUT);
      await withTimeout(relay.publish(event), TIMEOUT);
      return { url, ok: true };
    } catch (e) { return { url, ok: false, reason: String(e?.message ?? e) }; }
    finally { try { relay?.close(); } catch {} }
  }));
  const accepted = results.filter((r) => r.ok).length;
  return { ok: accepted > 0, accepted, total: results.length, failures: results.filter((r) => !r.ok) };
}

/**
 * Post a commitment, or a completed transaction, to the Crowdlock's relays.
 * Returns { ok, accepted, total, event }, `event` the post itself.
 */
export async function postCommitment(crowdlock, item) {
  const event = finalizeEvent(commitmentEventTemplate(item, crowdlock.declaration.sha256, Math.floor(Date.now() / 1000)), generateSecretKey());
  const results = await Promise.all(plus(crowdlock.relays).map(async (url) => {
    let relay;
    try { relay = await withTimeout(Relay.connect(url), TIMEOUT); await withTimeout(relay.publish(event), TIMEOUT); return true; }
    catch { return false; }
    finally { try { relay?.close(); } catch {} }
  }));
  const accepted = results.filter(Boolean).length;
  return { ok: accepted > 0, accepted, total: results.length, event: bare(event) };
}

// Reading a very large Crowdlock on a computer: up to two million posts from one
// relay, for up to an hour.
const DEEP = { maxPages: 4000, budget: 3600000 };
const DEEP_WAIT = 30000, DEEP_TRIES = 3;

/**
 * Ask a relay for a page and take no answer but a finished one: a page cut short
 * is asked for again, and after three tries the reading stops and says it is
 * incomplete. The Nostr signature on each post isn't checked: it is transport
 * only, made with a throwaway key, and what is inside carries its own.
 */
function askDeep(relay, wanted) {
  relay.verifyEvent = () => true;
  const once = (filter) => new Promise((resolve, reject) => {
    const events = [], started = Date.now();
    const sub = relay.subscribe([{ ...wanted, ...filter }], {
      onevent(e) { events.push(e); },
      // Answered first, then closed: closing calls onclose.
      oneose() { if (Date.now() - started >= DEEP_WAIT - 100) reject(new Error("no answer")); else resolve(events); sub.close(); },
      onclose() { reject(new Error("the relay stopped")); },
      eoseTimeout: DEEP_WAIT,
    });
  });
  return async (filter) => {
    for (let n = 1; ; n++) {
      try { return await once(filter); }
      catch (e) { if (n === DEEP_TRIES || !relay.connected) throw e; await new Promise((r) => setTimeout(r, 2000 * n)); }
    }
  };
}

// This phone's own commitments, as posted: read beside what the relays hold, in
// case they have all dropped them. Set once by the app at start.
let ownPosts = async (_proposal) => [];
export function connectOwnPosts(load) { ownPosts = load; }

/**
 * Every commitment, completed payment and notice posted for this proposal,
 * from every relay, each once, oldest first: { items, complete }. Says nothing
 * about whether any is valid: readPile (method/js/pile.mjs) checks each.
 * `complete` is false when no relay could be read to the end. Each item carries
 * its `event`, and `byRelay` says which posts each relay has (as fetchRecords).
 * `deep`: read every relay to its end, however long it takes (askDeep).
 * `members`: only what is labelled as these addresses'.
 */
export async function fetchCommitments(crowdlock, proposal, { deep = false, members = /** @type {string[] | null} */ (null) } = {}) {
  const fingerprint = crowdlock.declaration.sha256;
  const opens = Date.parse(proposal.opens) / 1000;
  const found = [];
  const keep = (e) => { const item = commitmentFromEvent(e, fingerprint, proposal.hash, hrpFor(crowdlock.network)); if (item) found.push({ ...item, event: bare(e) }); };
  const byRelay = await Promise.all(plus([...(crowdlock.relays ?? []), ...(crowdlock.spare_relays ?? [])]).map(async (u) => {
    const held = { url: u, complete: false, posted: new Map() };
    let relay, cut = false;
    try {
      relay = await withTimeout(Relay.connect(u), TIMEOUT);
      const wanted = { kinds: [RECORD_KIND], [`#${PROPOSAL_TAG}`]: [proposal.hash], ...(members ? { [`#${MEMBER_TAG}`]: members } : {}) };
      const ask = deep ? askDeep(relay, wanted) : (filter) => withTimeout(new Promise((resolve) => {
        const events = [], started = Date.now();
        const sub = relay.subscribe([{ ...wanted, ...filter }], {
          onevent(e) { events.push(e); },
          oneose() { if (Date.now() - started >= SAID_NOTHING) cut = true; sub.close(); resolve(events); },
        });
      }), TIMEOUT);
      const r = await readBack(ask, opens, deep ? DEEP : {});
      // Held is held, however old: the same post can't be made any newer.
      for (const e of r.events) { keep(e); held.posted.set(e.id, Date.now() / 1000); }
      held.read = r.complete;
      held.complete = r.complete && !cut;
    } catch {}
    finally { try { relay?.close(); } catch {} }
    return held;
  }));
  try { for (const e of await ownPosts(proposal)) keep(e); } catch {}
  return { items: oncePerRecord(found, proposal), complete: byRelay.some((r) => r.read), byRelay };
}

// How long a page waits on any one relay for signed files: every Crowdlock
// page asks, so a silent relay must not hold it up for long. The phone's own
// copy covers the gap.
const SIGNED_FILE_WAIT = 4000;

/**
 * Every signed Crowdlock file posted for this fingerprint (spec/signed-file.md),
 * from every relay asked, each once. Says nothing about whether any is
 * genuine: the caller checks them (chooseFile in method/js/rulebook.mjs).
 *
 * Reads back past the newest: until 31 December 2026 it took one answer of 50,
 * so 50 junk posts hid the real rules from a new phone.
 */
export async function fetchSignedFiles(fingerprint, relays, ms = SIGNED_FILE_WAIT) {
  const seen = new Map(), PAGE = 100, PAGES = 8;
  const byRelay = await Promise.all(plus(relays).map(async (u) => {
    const held = { url: u, complete: false, posted: new Map() };
    let relay, cut = false;
    try {
      relay = await withTimeout(Relay.connect(u), ms);
      const take = (e) => { const b = keepBundle(seen, e, fingerprint); if (b) notePosted(held.posted, JSON.stringify(b), e.created_at); };
      const ask = (filter) => withTimeout(new Promise((resolve) => {
        const events = [], started = Date.now();
        const sub = relay.subscribe([{ kinds: [FILE_KIND], "#x": [fingerprint], ...filter }], {
          // Kept as it comes: a relay that never says it has finished still helps.
          onevent(e) { events.push({ id: e.id, created_at: e.created_at }); take(e); },
          oneose() { if (Date.now() - started >= SAID_NOTHING) cut = true; sub.close(); resolve(events); },
        });
      }), ms);
      const read = await readBack(ask, 0, { limit: PAGE, maxPages: PAGES, budget: ms });
      held.complete = read.complete && !cut;
    } catch {}
    finally { try { relay?.close(); } catch {} }
    return held;
  }));
  // What each relay holds, so that one missing the rules can be given them.
  return Object.assign([...seen.values()], { byRelay });
}

// nostr-tools stops waiting after 4.4 seconds and says the relay has finished,
// whether or not it has. An answer that took this long proves nothing missing.
const SAID_NOTHING = 4000;

/** Note when a relay's newest copy of something was posted. A date still to come is made up, and would keep a fading record looking fresh. */
function notePosted(posted, key, at) {
  if (at > Date.now() / 1000 + 86400) return;
  if (!(posted.get(key) >= at)) posted.set(key, at);
}

/** Keep a bundle read from an event, once per content. Returns it, or null if it isn't one. */
function keepBundle(seen, e, fingerprint) {
  const b = seen.get(e.content) ?? bundleFromEvent(e, fingerprint);
  if (b) seen.set(e.content, b);
  return b;
}

/**
 * Every signed Crowdlock file on these relays, for Find. Says nothing about
 * whether any is genuine: signedCandidates and loadCrowdlock check each.
 */
export async function fetchAllSignedFiles(relays, ms = SIGNED_FILE_WAIT * 2) {
  const seen = new Map();
  await Promise.all(plus(relays).map(async (u) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(u), ms);
      await withTimeout(new Promise((resolve) => {
        const sub = relay.subscribe([{ kinds: [FILE_KIND], "#t": ["crowdlock"], limit: 1000 }], {
          onevent(e) {
            const fp = Array.isArray(e?.tags) ? e.tags.find((t) => t[0] === "x")?.[1] : null;
            if (typeof fp === "string") keepBundle(seen, e, fp);
          },
          oneose() { sub.close(); resolve(); },
        });
      }), ms);
    } catch {}
    finally { try { relay?.close(); } catch {} }
  }));
  return [...seen.values()];
}

/**
 * Post a signed Crowdlock file to these relays, and the person's own unless
 * `only`. Returns { ok, accepted, total, took }, `took` the relays that have it.
 */
export async function postSignedFile(bundle, relays, { only = false } = {}) {
  const asked = only ? relays : plus(relays);
  const event = finalizeEvent(fileEventTemplate(bundle, Math.floor(Date.now() / 1000)), generateSecretKey());
  const results = await Promise.all(asked.map(async (url) => {
    let relay;
    try { relay = await withTimeout(Relay.connect(url), TIMEOUT); await withTimeout(relay.publish(event), TIMEOUT); return true; }
    catch { return false; }
    finally { try { relay?.close(); } catch {} }
  }));
  const took = asked.filter((_, i) => results[i]);
  return { ok: took.length > 0, accepted: took.length, total: asked.length, took };
}

// ---------------------------------------------------------------------------
// A Crowdlock's records, read and kept alive with no inbox
// (method/js/rebuild.mjs). Relays drop posts, some after about a month, so phones
// post the records they hold again. A record posted again says, in its
// "since" field, the date it was first seen: the event's own time is now, or
// a relay pruning by age would drop it straight away. Either date is only
// what the poster says; rebuild.mjs uses the earliest it is given.
// ---------------------------------------------------------------------------

const RECORD_WINDOW = 90 * 86400;
const sinceSeconds = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) / 1000 : null);

/**
 * Every join and lock record posted for this Crowdlock in the last 90 days,
 * from every relay asked. [{ record, at, key }], one per distinct record,
 * `at` the earliest time any copy gives. Says nothing about whether any is
 * genuine: rebuildRegister checks them.
 *
 * Also on the list: `answered` and `asked`, how many relays; and `byRelay`,
 * [{ url, complete, posted }], what each one holds: `posted` maps a record's
 * key to when its newest copy there was posted, and `complete` is false when
 * a record not in it may be there all the same.
 */
export async function fetchRecords(fingerprint, relays, ms = 8000, { deep = false, members = /** @type {string[] | null} */ (null) } = {}) {
  const found = new Map(), asked = plus(relays);
  let answered = 0;
  const since = Math.floor(Date.now() / 1000) - RECORD_WINDOW;
  const byRelay = await Promise.all(asked.map(async (u) => {
    const held = { url: u, complete: false, posted: new Map() };
    let relay, cut = false;
    try {
      relay = await withTimeout(Relay.connect(u), ms);
      const wanted = { kinds: [RECORD_KIND], "#x": [fingerprint], ...(members ? { [`#${MEMBER_TAG}`]: members } : {}) };
      const ask = deep ? askDeep(relay, wanted) : (filter) => withTimeout(new Promise((resolve) => {
        const events = [], started = Date.now();
        const sub = relay.subscribe([{ ...wanted, ...filter }], {
          onevent(e) { events.push(e); },
          oneose() { if (Date.now() - started >= SAID_NOTHING) cut = true; sub.close(); resolve(events); },
        });
      }), ms);
      // Back to the start of the window, not only the newest posts, for as
      // long as a page can reasonably wait.
      const read = await readBack(ask, since, deep ? DEEP : { budget: ms });
      for (const e of read.events) {
        const record = recordFromEvent(e, fingerprint);
        if (!record) continue;
        let said = null;
        try { said = sinceSeconds(JSON.parse(e.content).since); } catch {}
        const at = Math.min(e.created_at, said ?? Infinity);
        const key = JSON.stringify(record);
        const before = found.get(key);
        if (!before || at < before.at) found.set(key, { record, at, key });
        notePosted(held.posted, key, e.created_at);
      }
      held.complete = read.complete && !cut;
      answered++;
    } catch {}
    finally { try { relay?.close(); } catch {} }
    return held;
  }));
  // How many relays answered, so that none found can be told from none asked.
  return Object.assign([...found.values()], { answered, asked: asked.length, byRelay });
}

// Between one record and the next on the same relay: a burst looks like spam,
// and a free relay may cut it off.
const BETWEEN_POSTS = 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const CHUNK = 20; // how many to look for on the relay at a time, just before posting them

/** The posts a relay has that fit this filter, or none if it doesn't say. */
const askRelay = (relay, filter) => withTimeout(new Promise((resolve) => {
  const events = [];
  const sub = relay.subscribe([filter], { onevent(e) { events.push(e); }, oneose() { sub.close(); resolve(events); } });
}), 5000).catch(() => []);

/**
 * Send each relay what it lacks: `jobs` is [{ url, items }]. One connection a
 * relay, one post at a time. `lacking(relay, items)` looks again just before
 * each few are sent, since another phone may have sent them meanwhile. A relay
 * that says to slow down, hangs up or refuses three running is left alone. One
 * that refuses a post for its age (nostr.mom, at about 40 days) isn't offered
 * anything older, and still gets the newer ones.
 * Returns [{ url, took }], how many each relay took, and tells `onRelay` the
 * same as each one finishes.
 */
function sendSlowly(jobs, eventFor, lacking, onRelay, between, until = Infinity) {
  return Promise.all(jobs.map(async ({ url, items }) => {
    let relay, took = 0, refused = 0, tried = 0, tooOld = 0;
    try {
      relay = await withTimeout(Relay.connect(url), TIMEOUT);
      sending: for (let from = 0; from < items.length; from += CHUNK) {
        for (const item of await lacking(relay, items.slice(from, from + CHUNK))) {
          const event = eventFor(item);
          if (event.created_at <= tooOld) continue;
          if (tried++) await wait(between);
          if (Date.now() >= until) break sending;
          try { await withTimeout(relay.publish(event), TIMEOUT); took++; refused = 0; }
          catch (e) {
            if (relay.connected && /too (early|old)/i.test(String(e?.message ?? e))) { tooOld = Math.max(tooOld, event.created_at); continue; }
            if (!relay.connected || ++refused === 3 || /rate|slow down|too (many|fast|much)/i.test(String(e?.message ?? e))) break sending;
          }
        }
      }
    } catch {}
    finally { try { relay?.close(); } catch {} }
    await onRelay(url, took);
    return { url, took };
  }));
}

/**
 * Post records again, each with the date it was first seen: `jobs` is
 * [{ url, items: [{ record, at }] }], what each relay lacks (sendSlowly).
 */
export async function repostRecords(fingerprint, jobs, onRelay = async (_url, _took) => {}, between = BETWEEN_POSTS) {
  const day = (at) => (Number.isFinite(at) && at > 0 ? new Date(at * 1000).toISOString().slice(0, 10) : undefined);
  const now = Math.floor(Date.now() / 1000);
  // The same post for every relay, so ones that share posts keep it once.
  const events = new Map();
  const eventFor = ({ record, at }) => {
    const key = JSON.stringify(record);
    if (!events.has(key)) events.set(key, finalizeEvent(recordEventTemplate({ ...record, since: day(at) }, fingerprint, now), generateSecretKey()));
    return events.get(key);
  };
  // Posted here in the last hour, by any phone.
  const lacking = async (relay, items) => {
    const lately = new Set((await askRelay(relay, { kinds: [RECORD_KIND], "#x": [fingerprint], since: now - 3600, limit: 500 }))
      .map((e) => JSON.stringify(recordFromEvent(e, fingerprint))));
    return items.filter((x) => !lately.has(JSON.stringify(x.record)));
  };
  return sendSlowly(jobs, eventFor, lacking, onRelay, between);
}

/**
 * Give relays back posts they lack, exactly as first posted: `jobs` is
 * [{ url, items: [{ event }] }]. A relay that has one already keeps one copy.
 * Nothing is sent after `until` (milliseconds).
 */
export async function sendAgain(jobs, onRelay = async (_url, _took) => {}, { between = BETWEEN_POSTS, until = Infinity } = {}) {
  const lacking = async (relay, items) => {
    const has = new Set((await askRelay(relay, { ids: items.map((x) => x.event.id), limit: items.length })).map((e) => e.id));
    return items.filter((x) => !has.has(x.event.id));
  };
  return sendSlowly(jobs, (x) => bare(x.event), lacking, onRelay, between, until);
}

// ---------------------------------------------------------------------------
// The co-signer's count of a very large Crowdlock (method/js/tally.mjs)
// ---------------------------------------------------------------------------

/**
 * Everything posted as a count of this Crowdlock, the newest few hundred from each
 * relay. Says nothing about whether any is genuine. Opening a Crowdlock waits for
 * this, so once one relay has answered the others have half a second more.
 */
export async function fetchCounts(fingerprint, relays, ms = 8000) {
  const found = new Set();
  let first = () => {};
  const soon = new Promise((r) => { first = () => setTimeout(r, 500); });
  await Promise.race([soon, Promise.all(plus(relays).map(async (u) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(u), ms);
      for (const e of await askRelay(relay, { kinds: [RECORD_KIND], [`#${COUNT_TAG}`]: [fingerprint], limit: 200 })) found.add(e.content);
      first();
    } catch {}
    finally { try { relay?.close(); } catch {} }
  }))]);
  return [...found];
}

/** One page of a count, from whichever relay has it first, or null. A page is known by its hash, so no relay is believed. */
export async function fetchPage(name, relays, ms = 8000) {
  const one = async (u) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(u), ms);
      const e = (await askRelay(relay, { kinds: [RECORD_KIND], [`#${PAGE_TAG}`]: [name], limit: 20 })).find((x) => isPage(x.content, name));
      if (!e) throw new Error("not here");
      return e.content;
    } finally { try { relay?.close(); } catch {} }
  };
  return new Promise((done) => { Promise.all(plus(relays).map((u) => one(u).then(done, () => {}))).then(() => done(null)); });
}

/**
 * Post a count: its pages, then, once every page is on some relay, the count
 * itself. `pages` is [[name, text]]. One post at a time to each relay, waiting
 * when it says to slow down. Returns { ok, took, missing, held }: `took` how many
 * relays have the count, `missing` how many pages no relay took, and `held` the
 * names of those that are up.
 */
export async function postCount(fingerprint, relays, pages, content, { between = BETWEEN_POSTS, onProgress = (_n, _of) => {} } = {}) {
  const now = Math.floor(Date.now() / 1000), sign = (tags, text) => finalizeEvent({ kind: RECORD_KIND, created_at: now, tags: [...tags, ["t", "crowdlock-count"]], content: text }, generateSecretKey());
  const events = pages.map(([name, text]) => [name, sign([[PAGE_TAG, name]], text)]), held = new Set();
  let told = 0;
  await Promise.all(plus(relays).map(async (u) => {
    let relay, bad = 0;
    const send = async (event) => {
      for (let n = 1; ; n++) {
        try { if (!relay?.connected) relay = await withTimeout(Relay.connect(u), TIMEOUT); await withTimeout(relay.publish(event), TIMEOUT); return true; }
        catch { if (n === 3) return false; await wait(between * 10 * n); }
      }
    };
    let n = 0;
    for (const [name, event] of events) {
      if (n++) await wait(between);
      if (await send(event)) { held.add(name); bad = 0; } else if (++bad === 3) break;
      if (n > told) { told = n; onProgress(n, events.length); }
    }
    try { relay?.close(); } catch {}
  }));
  const missing = events.length - held.size;
  if (missing) return { ok: false, took: 0, missing, held };
  const last = sign([[COUNT_TAG, fingerprint]], content);
  const took = (await Promise.all(plus(relays).map(async (u) => {
    let relay;
    try { relay = await withTimeout(Relay.connect(u), TIMEOUT); await withTimeout(relay.publish(last), TIMEOUT); return true; } catch { return false; } finally { try { relay?.close(); } catch {} }
  }))).filter(Boolean).length;
  return { ok: took > 0, took, missing, held };
}

/** A post as Nostr defines it, and nothing a relay or this app added. */
function bare({ id, pubkey, created_at, kind, tags, content, sig }) { return { id, pubkey, created_at, kind, tags, content, sig }; }
