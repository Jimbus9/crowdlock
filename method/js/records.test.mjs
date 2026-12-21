// Records and announcements read back out of Nostr posts.
//
// Run: node method/js/records.test.mjs

import { RECORD_KIND, recordEventTemplate, recordFromEvent, ANNOUNCE_KIND, ANNOUNCE_TAG, announcementFromEvent } from "./records.mjs";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(70)} ${detail}`); };

const fp = "a".repeat(64);
const join = { type: "join", address: "tb1qx", signature: "sig" };
const lock = { type: "lock", owner_pubkey: "02aa", cosigner_pubkey: "03bb", locktime: 1800000000, address: "tb1qlock" };
const back = (r, over = {}) => recordFromEvent({ ...recordEventTemplate(r, fp, 1), ...over }, fp);

check("A registration reads back as it was posted", JSON.stringify(back(join)) === JSON.stringify(join));
check("So does a lock, with its owner's signature if it has one", JSON.stringify(back(lock)) === JSON.stringify(lock) && back({ ...lock, owner_signature: "s" }).owner_signature === "s");
check("A malformed signature is kept, to be refused, not dropped", back({ ...lock, owner_signature: 7 }).owner_signature === "7");
check("Anything a poster adds is not kept", !("extra" in back({ ...join, extra: 1 })));
check("A record for another Crowdlock is not read", recordFromEvent(recordEventTemplate(join, "b".repeat(64), 1), fp) === null);
check("…nor one whose label and contents disagree", back(join, { content: JSON.stringify({ crowdlock: "b".repeat(64), ...join }) }) === null);
check("Another kind, junk, or an oversized post is not read", back(join, { kind: RECORD_KIND + 1 }) === null && back(join, { content: "{" }) === null && back({ ...join, signature: "x".repeat(2000) }) === null);
check("A lock with a date that isn't a whole number is not read", back({ ...lock, locktime: "soon" }) === null);

const ann = (o) => ({ kind: ANNOUNCE_KIND, created_at: 5, tags: [["t", ANNOUNCE_TAG]], content: JSON.stringify(o) });
const good = { url: "https://x.example/crowdlocks/pub.json", name: "The Pub Fund", about: "A pub.", network: "testnet4" };
check("An announcement reads back", announcementFromEvent(ann(good))?.name === "The Pub Fund");
check("One pointing anywhere but an https .json file is ignored", ["http://x.example/a.json", "https://x.example/a.html", "javascript:1", "https://x.example/a.json?x=1"].every((url) => announcementFromEvent(ann({ ...good, url })) === null));
check("One with no name, or junk, is ignored", announcementFromEvent(ann({ ...good, name: "" })) === null && announcementFromEvent({ ...ann(good), content: "nope" }) === null);

console.log(failures === 0 ? "\nRecords read back as posted, and nothing else does." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
