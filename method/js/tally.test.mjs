// The co-signer's count of a very large Crowdlock (tally.mjs): what a phone can
// look up in it, and that one that has been tampered with, or that a dishonest
// co-signer made not to add up, is found out.
//
// Run: node method/js/tally.test.mjs

import { pagesOf, entriesOf, entryAt, isPage, readCount, isLarge, LARGE } from "./tally.mjs";
import { sha256 } from "./vendor/noble-hashes/sha256.js";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(76)} ${ok ? "" : detail}`); };
const throws = async (f, wrong) => { try { await f(); return false; } catch (e) { return !!e.wrong === wrong; } };

const who = (i) => `tb1q${String(i).padStart(38, "0")}`, id = (i) => String(i).padStart(32, "f");
const entries = [];
for (let i = 0; i < 2000; i++) entries.push([who((i * 7) % 1500), id(i), 1000 + i]);
const total = entries.reduce((n, e) => n + e[2], 0);
const { root, pages } = pagesOf(entries, 20), get = async (n) => pages.get(n) ?? null;
check("The top says how many entries there are and what they come to", root[2] === 2000 && root[3] === total);
check("Every page is known by the hash of what it says", [...pages].every(([k, v]) => isPage(v, k)) && !isPage(pages.get(root[0]) + " ", root[0]));
check("The same list in another order is the same count", pagesOf([...entries].reverse(), 20).root[0] === root[0]);
let all = true;
for (let i = 0; i < 1500; i += 13) { const mine = await entriesOf(root, who(i), get); if (JSON.stringify(mine) !== JSON.stringify(entries.filter((e) => e[0] === who(i)).sort((a, b) => (a[1] < b[1] ? -1 : 1)))) all = false; }
check("Anybody finds all of their own entries, however many pages they are on", all);
const many = pagesOf(Array.from({ length: 200 }, (_, i) => [who(i < 150 ? 5 : i), id(i), 10]), 20);
check("…a member with more than a page of them too", (await entriesOf(many.root, who(5), async (n) => many.pages.get(n))).length === 150);
check("A stranger to it finds none", (await entriesOf(root, who(9999), get)).length === 0 && (await entriesOf(null, who(1), get)).length === 0);
{
  let at = 0, ok = true;
  const sorted = [...entries].sort((a, b) => (`${a[0]} ${a[1]}` < `${b[0]} ${b[1]}` ? -1 : 1));
  for (const [i, e] of sorted.entries()) { if (i % 37 === 0) for (const n of [at, at + e[2] - 1]) if (JSON.stringify(await entryAt(root, n, get)) !== JSON.stringify(e)) ok = false; at += e[2]; }
  check("Every sat belongs to one entry, so a pick falls on each by its share of the money", ok && (await entryAt(root, total, get)) === null && (await entryAt(root, -1, get)) === null);
}
check("A page that can't be found is not called a lie", await throws(() => entriesOf(root, who(3), async () => null), false));
check("A page changed on the way is refused", await throws(() => entriesOf(root, who(3), async (n) => pages.get(n).replace("1", "2")), false));

// A dishonest co-signer signs a top page that its list doesn't bear out.
const hash = (text) => Array.from(sha256(new TextEncoder().encode(text)), (b) => b.toString(16).padStart(2, "0")).join("");
const made = new Map(), page = (o) => { const text = JSON.stringify(o); made.set(hash(text), text); return hash(text); }, seen = async (n) => made.get(n) ?? null;
const a = [who(1), id(1), 100], b = [who(2), id(2), 100], key = (e) => `${e[0]} ${e[1]}`;
const lies = {
  "more money than its entries hold": [page({ list: [a, b] }), key(a), 2, 300],
  "more entries than are there": [page({ list: [a, b] }), key(a), 3, 200],
  "one entry twice on a page": [page({ list: [a, a] }), key(a), 2, 200],
  "entries out of order, where nobody would find them": [page({ list: [b, a] }), key(b), 2, 200],
  "a page counted twice": [page({ pages: [[page({ list: [a, b] }), key(a), 2, 200], [page({ list: [a, b] }), key(a), 2, 200]] }), key(a), 4, 400],
  "a page said to start where it doesn't": [page({ pages: [[page({ list: [b] }), key(a), 1, 100]] }), key(a), 1, 100],
  "a page running on into the next one's entries": [page({ pages: [[page({ list: [a, [who(3), id(3), 100]] }), key(a), 2, 200], [page({ list: [b] }), key(b), 1, 100]] }), key(a), 3, 300],
  "a sum less than nothing": [page({ list: [a, [who(2), id(2), -50]] }), key(a), 2, 50],
};
for (const [what, top] of Object.entries(lies)) check(`Found out: ${what}`, await throws(() => entryAt(top, 0, seen), true), JSON.stringify(top));

const c = { network: "testnet4", cosigner_keys: ["02" + "a1".repeat(32)], declaration: { sha256: "ab".repeat(32) } };
check("Junk is never a count, and never throws", [null, "", "{}", "[]", "x".repeat(300000), JSON.stringify({ type: "count", body: "{}", address: "tb1q", signature: "" })].every((x) => readCount(/** @type {any} */ (x), c) === null));
check(`Phones go by it from ${LARGE} members or locks`, isLarge({ members: LARGE, locks: 0 }) && isLarge({ members: 1, locks: LARGE }) && !isLarge({ members: LARGE - 1, locks: LARGE - 1 }) && !isLarge(null));

console.log("-".repeat(84));
console.log(failures === 0 ? "A count can be looked into by a phone, and one that lies is found out." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
