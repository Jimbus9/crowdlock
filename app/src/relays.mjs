// Posting a signed registration or lock to a Crowdlock's Nostr relays, for its
// own repository to collect (method/js/inbox.mjs). Network code only: the record is
// already signed by the key module, or is pure facts about the chain. Signing
// the wrapping Nostr event and the relay protocol are nostr-tools', with a
// throwaway Nostr key each time — the Nostr signature is transport only.

import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { Relay } from "nostr-tools/relay";
import { recordEventTemplate, announcementTemplate, announcementFromEvent, ANNOUNCE_KIND, ANNOUNCE_TAG, RECORD_KIND } from "../../method/js/inbox.mjs";
import { FILE_KIND, fileEventTemplate, bundleFromEvent } from "../../method/js/rulebook.mjs";
import { commitmentEventTemplate, commitmentFromEvent, cleanRecord, PROPOSAL_TAG } from "../../method/js/proposals.mjs";

const TIMEOUT = 12000;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("no answer")), ms))]);

/**
 * Post one record to every relay the Crowdlock names.
 * Returns { ok, accepted, total, failures } — ok if at least one relay took it.
 */
export async function postToRelays(crowdlock, record) {
  const relays = crowdlock.relays ?? [];
  const event = finalizeEvent(
    recordEventTemplate(record, crowdlock.declaration.sha256, Math.floor(Date.now() / 1000)),
    generateSecretKey(),
  );
  const results = await Promise.all(relays.map(async (url) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(url), TIMEOUT);
      await withTimeout(relay.publish(event), TIMEOUT);
      return { url, ok: true };
    } catch (e) { return { url, ok: false, reason: String(e?.message ?? e) }; }
    finally { try { relay?.close(); } catch {} }
  }));
  const accepted = results.filter((r) => r.ok).length;
  return { ok: accepted > 0, accepted, total: relays.length, failures: results.filter((r) => !r.ok) };
}

/** Announce a Crowdlock on relays, so the Find screen can show it. Returns how many took it. */
export async function announce(relays, { url, name, about, network }) {
  const event = finalizeEvent(announcementTemplate({ url, name, about, network }, Math.floor(Date.now() / 1000)), generateSecretKey());
  const results = await Promise.all(relays.map(async (u) => {
    let relay;
    try { relay = await withTimeout(Relay.connect(u), TIMEOUT); await withTimeout(relay.publish(event), TIMEOUT); return true; }
    catch { return false; }
    finally { try { relay?.close(); } catch {} }
  }));
  return results.filter(Boolean).length;
}

/**
 * Every Crowdlock announced on these relays in the last 120 days: the newest
 * announcement for each link, newest first. Says nothing about whether any of
 * them is genuine — the caller loads and checks each one.
 */
export async function fetchAnnouncements(relays, since = Math.floor(Date.now() / 1000) - 120 * 86400) {
  const byUrl = new Map();
  await Promise.all(relays.map(async (u) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(u), TIMEOUT);
      await withTimeout(new Promise((resolve) => {
        const sub = relay.subscribe([{ kinds: [ANNOUNCE_KIND], "#t": [ANNOUNCE_TAG], since, limit: 500 }], {
          onevent(e) {
            const a = announcementFromEvent(e);
            if (a && (!byUrl.has(a.url) || byUrl.get(a.url).at < a.at)) byUrl.set(a.url, a);
          },
          oneose() { sub.close(); resolve(); },
        });
      }), TIMEOUT);
    } catch {}
    finally { try { relay?.close(); } catch {} }
  }));
  return [...byUrl.values()].sort((a, b) => b.at - a.at);
}

/**
 * Post a commitment, or a completed transaction, to the Crowdlock's relays.
 * Returns { ok, accepted, total }.
 */
export async function postCommitment(crowdlock, item) {
  const event = finalizeEvent(commitmentEventTemplate(item, crowdlock.declaration.sha256, Math.floor(Date.now() / 1000)), generateSecretKey());
  const results = await Promise.all((crowdlock.relays ?? []).map(async (url) => {
    let relay;
    try { relay = await withTimeout(Relay.connect(url), TIMEOUT); await withTimeout(relay.publish(event), TIMEOUT); return true; }
    catch { return false; }
    finally { try { relay?.close(); } catch {} }
  }));
  const accepted = results.filter(Boolean).length;
  return { ok: accepted > 0, accepted, total: results.length };
}

/**
 * Every commitment and completed transaction posted for this proposal, from
 * every relay, each once, oldest first. Says nothing about whether any is
 * valid: the caller checks each.
 */
export async function fetchCommitments(crowdlock, proposalHash, since = 0) {
  const fingerprint = crowdlock.declaration.sha256;
  const seen = new Map();
  await Promise.all((crowdlock.relays ?? []).map(async (u) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(u), TIMEOUT);
      await withTimeout(new Promise((resolve) => {
        const sub = relay.subscribe([{ kinds: [RECORD_KIND], [`#${PROPOSAL_TAG}`]: [proposalHash], since, limit: 2000 }], {
          onevent(e) {
            const item = commitmentFromEvent(e, fingerprint, proposalHash);
            if (!item) return;
            // The whole record, not its payment alone: a copy with another
            // lock or remainder beside the same payment, dated earlier, must
            // not take the real one's place. A notice is told apart by its
            // whole self too, so a junk one can't take a genuine one's place.
            const key = item.type === "commitment" ? JSON.stringify(cleanRecord(item.record) ?? item.record) : item.type === "notice" ? `notice ${JSON.stringify(item.notice)}` : item.tx;
            if (!seen.has(key) || seen.get(key).at > item.at) seen.set(key, item);
          },
          oneose() { sub.close(); resolve(); },
        });
      }), TIMEOUT);
    } catch {}
    finally { try { relay?.close(); } catch {} }
  }));
  return [...seen.values()].sort((a, b) => a.at - b.at);
}

// How long a page waits on any one relay for signed files: every Crowdlock
// page asks, so a silent relay must not hold it up for long. The phone's own
// copy covers the gap.
const SIGNED_FILE_WAIT = 4000;

/**
 * Every signed Crowdlock file posted for this fingerprint (spec/signed-file.md),
 * from every relay asked, each once. Says nothing about whether any is
 * genuine: the caller checks them (chooseFile in method/js/rulebook.mjs).
 */
export async function fetchSignedFiles(fingerprint, relays, ms = SIGNED_FILE_WAIT) {
  const seen = new Map();
  await Promise.all(relays.map(async (u) => {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(u), ms);
      await withTimeout(new Promise((resolve) => {
        const sub = relay.subscribe([{ kinds: [FILE_KIND], "#x": [fingerprint], limit: 50 }], {
          onevent(e) {
            const b = bundleFromEvent(e, fingerprint);
            if (b) seen.set(e.content, b);
          },
          oneose() { sub.close(); resolve(); },
        });
      }), ms);
    } catch {}
    finally { try { relay?.close(); } catch {} }
  }));
  return [...seen.values()];
}

/** Post a signed Crowdlock file to these relays. Returns { ok, accepted, total }. */
export async function postSignedFile(bundle, relays) {
  const event = finalizeEvent(fileEventTemplate(bundle, Math.floor(Date.now() / 1000)), generateSecretKey());
  const results = await Promise.all(relays.map(async (url) => {
    let relay;
    try { relay = await withTimeout(Relay.connect(url), TIMEOUT); await withTimeout(relay.publish(event), TIMEOUT); return true; }
    catch { return false; }
    finally { try { relay?.close(); } catch {} }
  }));
  const accepted = results.filter(Boolean).length;
  return { ok: accepted > 0, accepted, total: results.length };
}
