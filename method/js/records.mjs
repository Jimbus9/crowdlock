// Registrations and locks as they travel on public Nostr relays: how a record
// is wrapped in a post, and how one is read back out.
//
// A member's app signs a record and posts it to the relays the Crowdlock file
// names, labelled with the Crowdlock's declaration fingerprint. Each phone
// collects what is so labelled and builds the register from it (rebuild.mjs).
// Nothing here trusts the relay or the poster: the Nostr signature on the post
// is transport only, and reading a record says nothing about whether it is
// valid.
//
// This file is pure: no network, no clock.

import { memberAddressForOwnerKey } from "./verify.mjs";

/** The Nostr event kind a Crowdlock record is posted as (a "regular" kind relays store). */
export const RECORD_KIND = 3713;

/** The tag that labels a record with its Crowdlock: the declaration's sha256. */
export const FINGERPRINT_TAG = "x";

/**
 * The tag that says which member a record is about, by address, so that a phone
 * can ask a relay for its own and not for a hundred thousand (tally.mjs). Only a
 * label: anybody can write any address there, and nothing is judged by it.
 */
export const MEMBER_TAG = "m";
/** The member a record is about, or null if it won't say. */
export function memberOf(record) {
  try { return record.type === "join" ? String(record.address).trim().toLowerCase() : memberAddressForOwnerKey(record.owner_pubkey, String(record.address).toLowerCase().split("1")[0]); } catch { return null; }
}

/**
 * The content and tags of a Nostr event carrying one record. The caller wraps
 * these in an event and signs it with a throwaway Nostr key.
 *   record: { type: "join", address, signature }
 *        or { type: "lock", owner_pubkey, cosigner_pubkey, locktime, address }
 */
export function recordEventTemplate(record, fingerprint, createdAt) {
  const member = memberOf(record);
  return {
    kind: RECORD_KIND,
    created_at: createdAt,
    tags: [[FINGERPRINT_TAG, fingerprint], ["t", "crowdlock"], ...(member ? [[MEMBER_TAG, member]] : [])],
    content: JSON.stringify({ crowdlock: fingerprint, ...record }),
  };
}

/**
 * Read a record back out of an event, or null if it is not a well-formed
 * record for this Crowdlock. Says nothing yet about whether it is VALID.
 */
export function recordFromEvent(event, fingerprint) {
  if (!event || event.kind !== RECORD_KIND || typeof event.content !== "string") return null;
  if (event.content.length > 2000) return null;
  if (!Array.isArray(event.tags) || !event.tags.some((t) => t[0] === FINGERPRINT_TAG && t[1] === fingerprint)) return null;
  let c;
  try { c = JSON.parse(event.content); } catch { return null; }
  if (!c || c.crowdlock !== fingerprint) return null;
  if (c.type === "join" && typeof c.address === "string" && typeof c.signature === "string") {
    return { type: "join", address: c.address, signature: c.signature };
  }
  if (c.type === "lock" && typeof c.owner_pubkey === "string" && typeof c.cosigner_pubkey === "string"
      && Number.isInteger(c.locktime) && typeof c.address === "string") {
    const r = { type: "lock", owner_pubkey: c.owner_pubkey, cosigner_pubkey: c.cosigner_pubkey, locktime: c.locktime, address: c.address };
    // A signature that is there is kept as it came, whatever it is, so that a
    // malformed one is refused rather than quietly dropped and the record
    // taken unsigned. prepareLock checks it.
    if (c.owner_signature !== undefined) r.owner_signature = typeof c.owner_signature === "string" ? c.owner_signature.slice(0, 400) : String(c.owner_signature).slice(0, 400);
    return r;
  }
  return null;
}
