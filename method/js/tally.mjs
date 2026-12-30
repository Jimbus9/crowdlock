// The co-signer's count of a very large Crowdlock (spec/counting-rule.md, "A very large Crowdlock").
//
// A phone works out a Crowdlock's totals for itself: every signature, every
// coin. With a hundred thousand members it can't. So the co-signer's computer
// does it, and signs what it found. The count says what is locked and what is
// committed to each proposal, and it is tied to the whole list of who holds what:
// change one entry and the signed count no longer fits. So
//
//   a member's phone can look up its own entries and see they are there;
//   any phone can pick entries at random and check those in full, each picked
//   as often as its share of the money, so invented money is likely to be hit;
//   anybody with a computer can fetch the list whole and check all of it.
//
// The list is cut into pages. A page is named by the hash of what it says, and
// a page of pages gives each one's name, how many entries it has and what they
// come to. The count signs the name of the top page. Pure: no network, no clock.

import { sha256 } from "./vendor/noble-hashes/sha256.js";
import { verifyMembership, memberAddressForOwnerKey } from "./verify.mjs";
import { hrpFor } from "./lockrecord.mjs";

/** The label a count is posted under (the Crowdlock's fingerprint), and a page's (its name). Not "x": a count is not a member's record. */
export const COUNT_TAG = "c", PAGE_TAG = "h";
/** From this many members or locks, a phone goes by the co-signer's count. */
export const LARGE = 2000;
/** Entries on a page: about 30 KB, half of what relays commonly take. */
export const ON_A_PAGE = 300;
const LARGEST = 200_000, DEEPEST = 6, HEX64 = /^[0-9a-f]{64}$/;
const whole = (x) => Number.isSafeInteger(x) && x >= 0;
const hashOf = (text) => Array.from(sha256(new TextEncoder().encode(text)), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The list of [member's address, id, sats] as pages: { root, pages }. `id` is the
 * start of a payment's id or a lock's address. `root` is null for an empty list, else
 * [name, first entry, entries, sats]; `pages` maps each name to its text. Entries
 * run in order and none comes twice, so nobody's money can be counted twice.
 */
const keyOf = (e) => `${e[0]} ${e[1]}`;
export function pagesOf(entries, size = ON_A_PAGE) {
  const pages = new Map();
  const cut = (list, what, sizeOf) => {
    const out = [];
    for (let i = 0; i < list.length; i += size) {
      const part = list.slice(i, i + size), text = JSON.stringify({ [what]: part }), name = hashOf(text);
      pages.set(name, text);
      out.push([name, what === "list" ? keyOf(part[0]) : part[0][1], ...sizeOf(part)]);
    }
    return out;
  };
  const sum = (part, k) => part.reduce((n, x) => n + x[k], 0);
  let level = cut([...entries].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1)), "list", (part) => [part.length, sum(part, 2)]);
  while (level.length > 1) level = cut(level, "pages", (part) => [sum(part, 2), sum(part, 3)]);
  return { root: level[0] ?? null, pages };
}

const entryOk = (e) => Array.isArray(e) && e.length === 3 && typeof e[0] === "string" && typeof e[1] === "string" && e[0].length <= 100 && e[1].length <= 100 && whole(e[2]);
const placeOk = (e) => Array.isArray(e) && e.length === 4 && HEX64.test(String(e[0])) && typeof e[1] === "string" && whole(e[2]) && whole(e[3]);

/** Is this text the page with this name? */
export const isPage = (text, name) => typeof text === "string" && text.length <= LARGEST && hashOf(text) === name;

// A page, checked against what the one above says of it. `getPage(name)` gives its
// text, or null if it can't be found just now. `before`: where the next page starts.
async function openPage(place, getPage, before) {
  const text = await getPage(place[0]);
  if (text === null || text === undefined) throw new Error("a page of the count couldn't be found just now");
  if (!isPage(text, place[0])) throw new Error("a page of the count isn't what the co-signer signed");
  const p = JSON.parse(text), list = p.list ?? null, rows = list ?? p.pages;
  const bad = () => { throw Object.assign(new Error("the co-signer's count doesn't add up"), { wrong: true }); };
  if (!Array.isArray(rows) || !rows.length || !rows.every(list ? entryOk : placeOk)) bad();
  const keys = rows.map(list ? keyOf : (x) => x[1]), n = list ? rows.length : rows.reduce((a, x) => a + x[2], 0), sats = rows.reduce((a, x) => a + x[list ? 2 : 3], 0);
  if (n !== place[2] || sats !== place[3] || keys[0] !== place[1] || keys.some((k, i) => k >= (keys[i + 1] ?? before ?? "~"))) bad();
  return { list, places: list ? null : rows };
}

/** One member's entries on the list. */
export async function entriesOf(root, member, getPage, before = null, deep = 0) {
  if (!root || deep > DEEPEST) return [];
  const p = await openPage(root, getPage, before);
  if (p.list) return p.list.filter((e) => e[0] === member);
  const out = [];
  for (const [i, x] of p.places.entries()) {
    const next = p.places[i + 1]?.[1] ?? before;
    if (x[1] >= `${member}!` || (next && next <= `${member} `)) continue; // "!" is what comes after a space
    out.push(...await entriesOf(x, member, getPage, next, deep + 1));
  }
  return out;
}

/** The entry holding the list's `n`th sat: a random `n` picks each entry as often as its share of the money. */
export async function entryAt(root, n, getPage, before = null, deep = 0) {
  if (!root || deep > DEEPEST || !(n >= 0 && n < root[3])) return null;
  const p = await openPage(root, getPage, before), k = p.list ? 2 : 3, rows = p.list ?? p.places;
  for (const [i, x] of rows.entries()) {
    if (n < x[k]) return p.list ? x : entryAt(x, n, getPage, rows[i + 1]?.[1] ?? before, deep + 1);
    n -= x[k];
  }
  return null;
}

/** What the co-signer key signs: this Crowdlock, and the count's exact words. */
export const countLine = (fingerprint, body) => `${fingerprint}|count|${hashOf(body)}`;

/**
 * A count read from what somebody posted, or null if the newest co-signer key
 * didn't sign it, or it isn't laid out as one:
 *   { at, members, locks, lockers, sats, root, proposals: [{ hash, count, sats, sent, sentCount, paid, paidCount, root }] }
 * `locks`, `lockers` and `sats` are the locks that count, their owners and what they hold.
 */
export function readCount(content, crowdlock, now = Date.now() / 1000) {
  try {
    if (typeof content !== "string" || content.length > LARGEST) return null;
    const c = JSON.parse(content), key = crowdlock.cosigner_keys.at(-1), hrp = hrpFor(crowdlock.network);
    if (c?.type !== "count" || typeof c.body !== "string" || c.address !== memberAddressForOwnerKey(key, hrp)) return null;
    const b = JSON.parse(c.body), rootOk = (r, sats) => (r === null ? sats === 0 : placeOk(r) && r[3] === sats);
    if (!whole(b.at) || b.at > now + 7200 || ![b.members, b.locks, b.lockers, b.sats].every(whole) || !rootOk(b.root, b.sats) || !Array.isArray(b.proposals)) return null;
    if (!b.proposals.every((p) => HEX64.test(String(p?.hash)) && [p.count, p.sats, p.sent, p.sentCount, p.paid, p.paidCount].every(whole) && rootOk(p.root, p.sats + p.sent + p.paid))) return null;
    if (!verifyMembership({ address: c.address, signature: c.signature, message: countLine(crowdlock.declaration.sha256, c.body), hrp }).valid) return null;
    return b;
  } catch { return null; }
}

/** The newest genuine count among these: { count, content }, or null. Each is checked only until one passes, newest first. */
export function newestCount(contents, crowdlock, now = Date.now() / 1000) {
  const at = (x) => { try { const n = JSON.parse(JSON.parse(x).body).at; return whole(n) && n <= now + 7200 ? n : -1; } catch { return -1; } };
  const list = [...new Set(contents)].map((content) => ({ content, at: at(content) })).filter((x) => x.at >= 0).sort((a, b) => b.at - a.at);
  for (const { content } of list.slice(0, 200)) { const count = readCount(content, crowdlock, now); if (count) return { count, content }; }
  return null;
}

/** Is this Crowdlock, by its count, too large for a phone to add up itself? */
export const isLarge = (count) => !!count && Math.max(count.members, count.locks) >= LARGE;
