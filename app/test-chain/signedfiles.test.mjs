// The app's loader and signed Crowdlock files (spec/signed-file.md): it opens a
// Crowdlock from its signed rules and nothing else, whatever a website says,
// ignores fakes, never goes back to an older revision, and refuses two
// different files signed with one number.
//
// Run: node signedfiles.test.mjs   (needs no chain, no network)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { newCosignerWords, cosignerKeyFromWords, signFileWith } from "../src/wallet/core.mjs";
import { loadCrowdlock, connectSignedFiles, DEFAULT_RELAYS, ANCHORS, memberSince, memberSinceText, rulesWithProposal, destinationsOf, rulesWithDestinations, idFor, fingerprintOfId, signedTargetOf, signedLinksFor, fileUrlFromOpenLink, rulesWithCosignerKey, rulesWithDeclarationVersion, rulesWithSettings, repostPlan, signedCandidates, originOf, markCopies } from "../src/crowdlocks.mjs";
import { declarationHash, canonicalise } from "../../method/js/crowdlock.mjs";
import { proposalHash, fieldsOf, PROPOSALS_FORMAT } from "../../method/js/proposals.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SITE = "https://crowdlock.org/";
const URL_ = `${SITE}crowdlocks/kop-fund-testnet4.json`;

let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(70)} ${detail}`);
};

// Keys only this test holds; the test Crowdlock's file is served with them as its co-signer keys.
const wordsA = newCosignerWords(), wordsB = newCosignerWords(), wordsThief = newCosignerWords();
const keyA = cosignerKeyFromWords(wordsA).publicKey, keyB = cosignerKeyFromWords(wordsB).publicKey, keyThief = cosignerKeyFromWords(wordsThief).publicKey;
const base = JSON.parse(readFileSync(join(REPO, "crowdlocks/kop-fund-testnet4.json"), "utf8"));
const fp = base.declaration.sha256;
const rulesWith = (keys, extra = {}) => { const f = { ...base, cosigner_keys: keys, ...extra }; delete f.cosigner_xpubs; delete f.home; return f; };
const declarations = {};
for (const d of [base.declaration, ...(base.declaration_versions ?? [])]) declarations[d.sha256] = readFileSync(join(REPO, d.file), "utf8");
ANCHORS[fp] = keyA;

/** The site, serving this repository, with the Crowdlock file replaced or missing. */
const site = ({ file = rulesWith([keyA]), down = false, registerDown = false } = {}) => async (url) => {
  const u = String(url);
  if (!u.startsWith(SITE)) return new Response("not found", { status: 404 });
  const path = u.slice(SITE.length).split("?")[0];
  if (path === "crowdlocks/kop-fund-testnet4.json") return down ? new Response("blocked", { status: 403 }) : new Response(JSON.stringify(file), { status: 200 });
  if (registerDown && path.startsWith("crowdlocks/test/")) return new Response("blocked", { status: 403 });
  try { return new Response(readFileSync(join(REPO, path)), { status: 200 }); }
  catch { return new Response("not found", { status: 404 }); }
};

/** A phone: its own store, and relays that answer with `onRelays`. */
let stored = {}, urls = {}, onRelays = [], records = [], savedRegisters = {}, reposted = [], lastRepost = {}, linked = {}, postedFiles = [], postedTo = [], repostedTo = {}, seenHeld = null;
const phone = (withRegister = false) => connectSignedFiles({
  loadAnchor: async (f) => linked[f] ?? null,
  postFile: async (b, relays) => { postedFiles.push(b); postedTo = relays; return { ok: true, accepted: relays.length, total: relays.length, took: relays }; },
  load: async (f) => stored[f] ?? null,
  save: async (f, url, b) => { stored[f] = b; urls[url] = f; },
  fingerprintFor: async (url) => urls[url] ?? null,
  fetch: async () => onRelays,
  ...(withRegister ? {
    records: async () => records,
    repost: async (f, jobs, done) => { for (const j of jobs) { reposted.push(...j.items); repostedTo[j.url] = j.items.length; await done(j.url, j.items.length); } },
    loadRegister: async (f) => savedRegisters[f] ?? null,
    saveRegister: async (f, r) => { savedRegisters[f] = r; },
    lastRepost: async (f) => lastRepost[f] ?? null,
    setLastRepost: async (f, t) => { lastRepost[f] = t; },
    seenLocks: async () => seenHeld,
  } : {}),
});
const reset = () => { postedFiles = []; postedTo = []; repostedTo = {}; linked = {}; stored = {}; urls = {}; onRelays = []; records = []; savedRegisters = {}; reposted = []; lastRepost = {}; };

// --- Never signed ----------------------------------------------------------
phone(); reset();
const plain = await loadCrowdlock(URL_, site());
check("With no signed rules anywhere it doesn't open, though its website has a file", !plain.ok && /No signed copy/.test(plain.problems[0]), plain.problems?.[0] ?? "OPENED");

// --- Signed ----------------------------------------------------------------
const r1 = signFileWith({ file: rulesWith([keyA]), previous: null, anchor: keyA, declarations, words: wordsA });
check("The co-signer signs revision 1 on the phone", r1.file.revision === 1);
onRelays = [r1];
const fromRelays = await loadCrowdlock(URL_, site());
check("A signed file on the relays is used, and says so", fromRelays.ok && fromRelays.signed?.revision === 1, fromRelays.problems?.[0] ?? "");
check("…and the phone keeps it", stored[fp]?.file?.revision === 1);

onRelays = [];
const down = await loadCrowdlock(URL_, site({ down: true }));
check("WEBSITE DOWN, RELAYS SILENT: it opens from the phone's own copy", down.ok && down.signed?.revision === 1, down.problems?.[0] ?? "");
check("…with its declaration and register", down.ok && down.declarationText.length > 100 && Array.isArray(down.register.members));

reset(); onRelays = [r1];
const fresh = await loadCrowdlock(URL_, site({ down: true }));
check("WEBSITE DOWN, NEW PHONE: it opens from the relays", fresh.ok && fresh.signed?.revision === 1, fresh.problems?.[0] ?? "");

const tampered = await loadCrowdlock(URL_, site({ file: rulesWith([keyA], { max_commitment_fee: 0.05 }) }));
check("An unsigned change on the website is ignored: the signed rules count", tampered.ok && tampered.crowdlock.max_commitment_fee === base.max_commitment_fee);

// --- Fakes ------------------------------------------------------------------
reset();
const fake = signFileWith({ file: rulesWith([keyThief], { max_commitment_fee: 0.05 }), previous: null, anchor: keyThief, declarations, words: wordsThief });
onRelays = [fake, r1];
const withFake = await loadCrowdlock(URL_, site({ down: true }));
check("A file signed by a stranger beside the real one is ignored", withFake.ok && withFake.signed?.revision === 1 && withFake.crowdlock.cosigner_keys[0] === keyA);
reset(); onRelays = [fake];
check("Only a stranger's file, new phone, website down: it doesn't open", !(await loadCrowdlock(URL_, site({ down: true }))).ok);

// --- Revisions --------------------------------------------------------------
reset();
const r2 = signFileWith({ file: rulesWith([keyA], { max_commitment_fee: 0.02 }), previous: r1, anchor: keyA, declarations, words: wordsA });
stored[fp] = r2; onRelays = [r1];
const kept = await loadCrowdlock(URL_, site());
check("A phone holding revision 2 isn't taken back to revision 1", kept.ok && kept.signed?.revision === 2);
const r2twin = signFileWith({ file: rulesWith([keyA], { max_commitment_fee: 0.03 }), previous: r1, anchor: keyA, declarations, words: wordsA });
onRelays = [r2twin];
const clash = await loadCrowdlock(URL_, site());
check("Two different files signed as revision 2: refused, with the reason", !clash.ok && /two different files/.test(clash.problems[0]), clash.problems?.[0]?.slice(0, 50) ?? "");

// --- A new co-signer key ----------------------------------------------------
reset();
let threw = "";
try { signFileWith({ file: rulesWith([keyA, keyB]), previous: r1, anchor: keyA, declarations, words: wordsB }); } catch (e) { threw = e.message; }
check("A new key can't sign without the old key handing over", /must hand over/.test(threw), threw.slice(0, 40));
const r2b = signFileWith({ file: rulesWith([keyA, keyB]), previous: r1, anchor: keyA, declarations, words: wordsB, oldWords: wordsA });
onRelays = [r2b];
const handed = await loadCrowdlock(URL_, site({ down: true }));
check("With the old key's handover, the new key's file is taken", handed.ok && handed.signed?.revision === 2 && handed.signed.signer === keyB, handed.problems?.[0] ?? "");
const r3 = signFileWith({ file: rulesWith([keyA, keyB], { max_commitment_fee: 0.02 }), previous: r2b, anchor: keyA, declarations, words: wordsB });
onRelays = [r3];
check("…and the new key signs on alone after that", (await loadCrowdlock(URL_, site({ down: true }))).signed?.revision === 3);

// --- Register unreachable ------------------------------------------------
reset(); onRelays = [r1];
const noReg = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("Rules signed but register unreachable: says exactly that", !noReg.ok && /rules are confirmed/.test(noReg.problems[0]), noReg.problems?.[0]?.slice(0, 50) ?? "");

// --- The register, rebuilt with no inbox (method/js/rebuild.mjs) ----------
const { recordsFromRegister } = await import("../../method/js/rebuild.mjs");
const realRegister = JSON.parse(readFileSync(join(REPO, base.register.registrations), "utf8"));
// What was read, as fetchRecords gives it: by default from one relay, read to the end.
const R1 = "wss://one.example", R2 = "wss://two.example";
const asRelay = (items, at, relays = [{ url: R1, complete: true }]) => {
  const list = items.map(({ record }) => ({ record, at, key: JSON.stringify(record) }));
  return Object.assign(list, { answered: relays.length, asked: relays.length,
    byRelay: relays.map((r) => ({ posted: new Map(list.map((x) => [x.key, at])), ...r })) });
};
// Every relay the Crowdlock names, all holding the same.
const everywhere = [...base.relays, ...(base.spare_relays ?? [])].map((url) => ({ url, complete: true }));
const nowS = Math.floor(Date.now() / 1000);
const settle = () => new Promise((r) => setTimeout(r, 20));

// Rules that keep the real test locks' co-signer keys, with this test's key newest.
const r1x = signFileWith({ file: rulesWith([...base.cosigner_keys, keyA]), previous: null, anchor: keyA, declarations, words: wordsA });
phone(true); reset(); onRelays = [r1x];
records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
const rebuiltDown = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("WEBSITE AND ITS REGISTER DOWN: the register is rebuilt from the relays", rebuiltDown.ok && rebuiltDown.register.members.length === realRegister.members.length, rebuiltDown.problems?.[0] ?? "");
check("…every lock with it", rebuiltDown.ok && rebuiltDown.register.locks.length === realRegister.locks.length);
check("…and the phone keeps a copy", savedRegisters[fp]?.registrations?.members?.length === realRegister.members.length);

records = asRelay([], nowS, everywhere); lastRepost = {}; reposted = []; seenHeld = { locks: realRegister.locks };
const fromSaved = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("RELAYS EMPTY TOO: the register opens from the phone's own copy", fromSaved.ok && fromSaved.register.members.length === realRegister.members.length, fromSaved.problems?.[0] ?? "");
await settle();
check("…and its records are posted again, since no relay has them", reposted.length === everywhere.length * recordsFromRegister(realRegister).length, `${reposted.length} posted`);
reposted = [];
await loadCrowdlock(URL_, site({ down: true, registerDown: true })); await settle();
check("…but not again the same day", reposted.length === 0);
lastRepost[fp] -= 86401;
await loadCrowdlock(URL_, site({ down: true, registerDown: true })); await settle();
check("…nor the next day, to relays that took them and still don't show them", reposted.length === 0 && nowS - lastRepost[fp] < 60);
lastRepost = {}; records = [];
await loadCrowdlock(URL_, site({ down: true, registerDown: true })); await settle();
check("No relay answering: nothing is posted, and it looks again next time", reposted.length === 0 && !lastRepost[fp]);
records = asRelay([], nowS, everywhere); seenHeld = null;
await loadCrowdlock(URL_, site({ down: true, registerDown: true })); await settle();
check("A lock nobody signed, and never seen holding bitcoin, isn't posted again: it may be junk",
  reposted.some((x) => x.record.type === "join") && !reposted.some((x) => x.record.type === "lock" && !x.record.owner_signature), `${reposted.length} posted`);
reposted = [];

reset(); onRelays = [r1x];
const oneMember = { ...realRegister, members: realRegister.members.slice(0, 1), locks: [] };
const extra = recordsFromRegister(realRegister).filter((x) => x.record.address !== oneMember.members[0].address || x.record.type === "lock");
records = asRelay(extra, nowS - 3600, everywhere);
const merged = await loadCrowdlock(URL_, (url) => String(url).endsWith(base.register.registrations) ? Promise.resolve(new Response(JSON.stringify(oneMember), { status: 200 })) : site()(url));
check("A stale website register is topped up with what the relays hold", merged.ok && merged.register.members.length === realRegister.members.length, merged.problems?.[0] ?? "");
await settle();
check("…and only the records the relays lack are posted again", reposted.length > 0 && reposted.length <= everywhere.length * (oneMember.members.length + 2), `${reposted.length} posted`);

// Relay by relay (30 December 2026): one that lacks a record is given it,
// though the others have it.
{
  const all = recordsFromRegister(realRegister), DAY = 86400, key = (x) => JSON.stringify(x.record);
  const full = (at) => new Map(all.map((x) => [key(x), at])), short = full(nowS - DAY); short.delete(key(all[0]));
  const run = async (relays) => { reset(); onRelays = [r1x]; seenHeld = { locks: realRegister.locks };
    records = asRelay(all, nowS - DAY, [...everywhere.slice(2), ...relays]);
    await loadCrowdlock(URL_, site({ down: true, registerDown: true })); await settle(); return repostedTo; };
  const [A, B] = everywhere.map((r) => r.url), good = { url: A, complete: true };
  let to = await run([good, { url: B, complete: true, posted: short }]);
  check("ONE RELAY MISSING ONE RECORD is given that record, and the others nothing", JSON.stringify(to) === JSON.stringify({ [B]: 1 }) && key(reposted[0]) === key(all[0]), JSON.stringify(to));
  to = await run([good, { url: B, complete: true, posted: full(nowS - 22 * DAY) }]);
  check("…one whose copies are three weeks old is given all of them", JSON.stringify(to) === JSON.stringify({ [B]: all.length }), JSON.stringify(to));
  to = await run([good, { url: B, complete: true, posted: full(nowS - 20 * DAY) }]);
  check("…and one with copies newer than that, nothing", Object.keys(to).length === 0, JSON.stringify(to));
  to = await run([good, { url: B, complete: false, posted: short }]);
  check("A relay that couldn't be read to the end isn't sent what others have", Object.keys(to).length === 0, JSON.stringify(to));
  check("…and is looked at again in an hour, not a day", lastRepost[fp] < nowS - 82000 && lastRepost[fp] > nowS - 84000, String(nowS - lastRepost[fp]));
  await run([good, { url: B, complete: true, posted: full(nowS - DAY) }]);
  check("…while one look at relays all read to the end lasts the day", Math.abs(nowS - lastRepost[fp]) < 120);
  const many = Array.from({ length: 450 }, (_, i) => ({ key: `r${i}` }));
  const plan = repostPlan([R1, R2], [{ url: R1, complete: true, posted: new Map() }], many, nowS);
  check("At most 200 go to one relay in one go, one that didn't answer included", plan.length === 2 && plan.every((j) => j.items.length === 200));
  seenHeld = null;
}

reset(); onRelays = [r1x];
const nothing = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("No copy anywhere: it says so", !nothing.ok && /no copy of its register/.test(nothing.problems[0]), nothing.problems?.[0]?.slice(0, 50) ?? "");

// --- Member since: the block of a member's first lock ----------------------
const who = realRegister.locks[0].member;
const theirs = realRegister.locks.filter((l) => l.member === who);
const NOV = Date.UTC(2026, 10, 10) / 1000, DEC = Date.UTC(2026, 11, 2) / 1000;
// A pretend explorer: the first of their locks got money in November and was
// later taken home; the others got money in December; a stranger's payment
// out of the address doesn't count as money arriving.
const explorer = async (url) => {
  const m = String(url).match(/\/address\/([^/]+)\/txs$/);
  if (!m) return new Response("[]", { status: 200 });
  const addr = m[1];
  const i = theirs.findIndex((l) => l.address === addr);
  const arrive = (t) => ({ txid: `${addr}-${t}`, status: { confirmed: true, block_time: t, block_height: 1 }, vin: [], vout: [{ scriptpubkey_address: addr, value: 200000 }] });
  const leave = { txid: `${addr}-out`, status: { confirmed: true, block_time: NOV - 86400 * 30, block_height: 1 }, vin: [], vout: [{ scriptpubkey_address: "tb1qsomewhereelse", value: 1 }] };
  const txs = i === 0 ? [arrive(NOV + 3600), arrive(NOV), leave] : i > 0 ? [arrive(DEC)] : [];
  return new Response(JSON.stringify(txs), { status: 200 });
};
const sinceAt = await memberSince(base, realRegister, who, explorer);
check("Member since: the block where money first reached any of their locks", sinceAt === NOV, String(sinceAt));
check("…shown as month and year", memberSinceText(sinceAt) === "Member since November 2026", memberSinceText(sinceAt));
check("A member with no lock: \"Signed, no lock yet\"", memberSinceText(await memberSince(base, realRegister, "tb1qnobodyatall", explorer)) === "Signed, no lock yet");
const emptyExplorer = async () => new Response("[]", { status: 200 });
const otherMember = realRegister.members.find((m) => !realRegister.locks.some((l) => l.member === m.address));
if (otherMember) check("A member whose locks never held money has no date", (await memberSince(base, realRegister, otherMember.address, emptyExplorer)) === null);

// --- Proposals and destinations inside the signed rules --------------------
const oldProposals = JSON.parse(readFileSync(join(REPO, base.register.proposals), "utf8"));
// The published test proposals are in the first format, with prices: the same ones in this one.
const realProposals = { ...oldProposals, format: PROPOSALS_FORMAT, proposals: oldProposals.proposals.map(({ requires: _r, currency: _c, target, hash: _h, ...x }) => { const p = { ...x, target_sats: target.sats }; return { ...p, hash: proposalHash(fieldsOf(p, fp)) }; }) };
const realDestinations = JSON.parse(readFileSync(join(REPO, base.register.destinations), "utf8"));
reset();
const withProps = signFileWith({ file: { ...rulesWith([...base.cosigner_keys, keyA]), proposals: realProposals, destinations: realDestinations }, previous: null, anchor: keyA, declarations, words: wordsA });
onRelays = [withProps]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
const wp = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("WEBSITE DOWN: proposals come from the signed rules", wp.ok && wp.proposals.length === realProposals.proposals.length, wp.problems?.[0] ?? `${wp.proposals?.length}`);
check("…and the destinations list with them", wp.ok && wp.destinations.entries.length === realDestinations.entries.length);
reset(); onRelays = [r1x]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
const noProps = await loadCrowdlock(URL_, site());
check("Signed rules with no proposals: the website's proposals file is ignored", noProps.ok && noProps.proposals.length === 0, `${noProps.proposals?.length}`);

// --- Publishing straight into signed rules, no repository ------------------
let dupeErr = "";
try { rulesWithProposal(withProps.file, realProposals.proposals[0]); } catch (e) { dupeErr = e.message; }
check("A proposal already published can't be published again", /already published/.test(dupeErr));
const newProp = { ...realProposals.proposals[0], title: "A new test purchase", opens: "2026-12-20T00:00:00Z", closes: "2026-12-27T00:00:00Z", settles_by: "2026-12-30T00:00:00Z" };
delete newProp.hash;
newProp.hash = proposalHash(fieldsOf(newProp, fp));
const r3p = signFileWith({ file: rulesWithProposal(withProps.file, newProp), previous: withProps, anchor: keyA, declarations, words: wordsA });
reset(); onRelays = [withProps, r3p]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
const afterPub = await loadCrowdlock(URL_, site({ down: true, registerDown: true }));
check("A proposal signed into the rules appears, with no website", afterPub.ok && afterPub.signed.revision === 2 && afterPub.proposals.some((x) => x.hash === newProp.hash), afterPub.problems?.[0] ?? "");
{
  // Rules still holding the first format: opened as if there were none, and left behind by the next proposal.
  const was = signFileWith({ file: { ...rulesWith([...base.cosigner_keys, keyA]), proposals: oldProposals, destinations: realDestinations }, previous: null, anchor: keyA, declarations, words: wordsA });
  reset(); onRelays = [was]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
  const o = await loadCrowdlock(URL_, site({ down: true, registerDown: true })), next = rulesWithProposal(was.file, newProp);
  check("Proposals in the first format, with prices, are passed over, and nothing breaks", o.ok && o.proposals.length === 0 && !(o.proposalProblems ?? []).length, o.problems?.[0] ?? "");
  check("…and the next proposal starts a new list", next.proposals.format === PROPOSALS_FORMAT && next.proposals.proposals.length === 1);
}
check("…and the earlier ones are all still there", afterPub.ok && afterPub.proposals.length === realProposals.proposals.length + 1);
const d0 = destinationsOf(r3p.file);
const extraEntry = { ...d0.entries.at(-1), index: d0.entries.length + 1, text: "copied entry" };
const r4 = signFileWith({ file: rulesWithDestinations(r3p.file, { ...d0, entries: [...d0.entries, extraEntry] }), previous: r3p, anchor: keyA, declarations, words: wordsA });
check("A destinations list signed into the rules travels with them", r4.file.destinations.entries.length === d0.entries.length + 1 && r4.file.proposals.proposals.length === realProposals.proposals.length + 1);

// --- Share links and Crowdlocks with no website ---------------------------
const links = signedLinksFor(fp, keyA);
check("The app link carries the fingerprint and the co-signer key", JSON.stringify(signedTargetOf(links.app)) === JSON.stringify({ fingerprint: fp, key: keyA }));
check("…and so does the web link", JSON.stringify(signedTargetOf(links.web)) === JSON.stringify({ fingerprint: fp, key: keyA }));
const elsewhere = "cd".repeat(32), others = signedLinksFor(elsewhere, keyA);
check("Either opens the Crowdlock by its fingerprint", fileUrlFromOpenLink(others.app) === idFor(elsewhere) && fileUrlFromOpenLink(others.web) === idFor(elsewhere) && fingerprintOfId(idFor(elsewhere)) === elsewhere);
check("…and one the app ships with by the name it has always had", fileUrlFromOpenLink(links.app) === URL_ && fileUrlFromOpenLink(links.web) === URL_);
check("A link with a broken key or fingerprint is refused", signedTargetOf(`crowdlock://open?c=${fp}&k=02abc`) === null && signedTargetOf(`crowdlock://open?c=1234&k=${keyA}`) === null);
check("An old add link still works as before", fileUrlFromOpenLink(`crowdlock://add?url=${encodeURIComponent(URL_)}`) === URL_);

const savedAnchor = ANCHORS[fp]; delete ANCHORS[fp];
phone(true); reset();
const born = signFileWith({ file: { ...rulesWith([...base.cosigner_keys, keyA]), site: links.web }, previous: null, anchor: keyA, declarations, words: wordsA });
const fakeBorn = signFileWith({ file: rulesWith([keyThief], { max_commitment_fee: 0.05 }), previous: null, anchor: keyThief, declarations, words: wordsThief });
onRelays = [fakeBorn, born]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400); linked[fp] = keyA;
const noSite = await loadCrowdlock(idFor(fp), async () => { throw new Error("no website should be asked"); });
check("STARTED WITH NO GITHUB: it opens by the link, from the relays alone", noSite.ok && noSite.signed?.revision === 1 && noSite.crowdlock.cosigner_keys.includes(keyA), noSite.problems?.[0] ?? "");
check("…with its declaration and the register rebuilt", noSite.ok && noSite.declarationText.length > 100 && noSite.register.members.length === realRegister.members.length);
check("…and the stranger's file beside it is ignored", noSite.ok && noSite.crowdlock.max_commitment_fee === base.max_commitment_fee);
reset(); onRelays = [born];
check("With no link and no anchor, a Crowdlock with no website doesn't open", !(await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }))).ok);

// --- Look after jobs with no GitHub ---------------------------------------
const withKeyB2 = rulesWithCosignerKey(born.file, keyB, null, 1790000000);
check("Adding a co-signer key records when the older one was retired", withKeyB2.cosigner_retired[keyA] === 1790000000 && !(keyB in withKeyB2.cosigner_retired));
check("Adding a co-signer key puts it last, keeping the others", withKeyB2.cosigner_keys.at(-1) === keyB && withKeyB2.cosigner_keys.length === born.file.cosigner_keys.length + 1);
let dupKey = ""; try { rulesWithCosignerKey(born.file, keyA); } catch (e) { dupKey = e.message; }
check("…and the same key twice is refused", /already/.test(dupKey));
const handedB = signFileWith({ file: withKeyB2, previous: born, anchor: keyA, declarations, words: wordsB, oldWords: wordsA });
reset(); onRelays = [born, handedB]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400); linked[fp] = keyA;
const afterHandB = await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }));
check("The old key hands over and the new key's revision is taken", afterHandB.ok && afterHandB.signed?.revision === 2 && afterHandB.signed?.signer === keyB, afterHandB.problems?.[0] ?? "");

const v2Text = canonicalise(declarations[base.declaration.sha256] + "\nA new line for the test.\n");
const v2Sha = declarationHash(v2Text);
const withVer = rulesWithDeclarationVersion(handedB.file, { sha256: v2Sha, reason: "Test change", today: "2026-12-19" });
const lastVer = withVer.declaration_versions.at(-1);
check("A new declaration version is listed after the others", lastVer.sha256 === v2Sha && lastVer.version === (base.declaration_versions?.length ?? 0) + 2);
const signedVer = signFileWith({ file: withVer, previous: handedB, anchor: keyA, declarations: { ...declarations, [v2Sha]: v2Text }, words: wordsB });
reset(); onRelays = [born, handedB, signedVer]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400); linked[fp] = keyA;
const afterVer = await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }));
check("…and its text travels with the signed rules, so members see it", afterVer.ok && afterVer.versions.at(-1)?.sha256 === v2Sha && afterVer.versions.at(-1)?.text === v2Text, afterVer.problems?.[0] ?? "");

// --- Changing settings with no website (James, 21 December 2026) -----------
{
  const no = (file, ch) => { try { rulesWithSettings(file, ch); return ""; } catch (e) { return e.message; } };
  const at = handedB.file;
  const fee2 = rulesWithSettings(at, { max_commitment_fee: 0.02 });
  const { revision: _x, ...before } = at;
  check("Settings: the fee limit changes and nothing else does", JSON.stringify({ ...fee2, max_commitment_fee: before.max_commitment_fee }) === JSON.stringify(before) && fee2.max_commitment_fee === 0.02);
  const signedFee = signFileWith({ file: fee2, previous: handedB, anchor: keyA, declarations, words: wordsB });
  reset(); onRelays = [born, handedB, signedFee]; records = asRelay(recordsFromRegister(realRegister), nowS - 86400); linked[fp] = keyA;
  const got = await loadCrowdlock(idFor(fp), async () => { throw new Error("no website should be asked"); });
  check("…signed as the next revision, and a phone takes it with no website", got.ok && got.signed?.revision === 3 && got.crowdlock.max_commitment_fee === 0.02 && got.crowdlock.cosigner_keys.at(-1) === keyB, got.problems?.[0] ?? "");
  check("…with every member and lock still there", got.ok && got.register.members.length === realRegister.members.length && got.register.locks.length === realRegister.locks.length);
  check("The same settings again are refused", /Nothing has been changed/.test(no(at, { max_commitment_fee: at.max_commitment_fee })));
  check("A fee limit over 5% is refused", /at most 0.05/.test(no(at, { max_commitment_fee: 0.06 })));
  check("Keys and lists can't be changed this way", /can't be changed here/.test(no(at, { cosigner_keys: [keyThief] })) && /can't be changed here/.test(no(at, { network: "mainnet" })));
  const day = 86400000;
  const withP = { ...at, max_commitment_fee: 0.02, proposals: realProposals };
  check("With proposals, the fee limit can go up but not down", /can't be lowered/.test(no(withP, { max_commitment_fee: 0.01 })) && no(withP, { max_commitment_fee: 0.03 }) === "", no(withP, { max_commitment_fee: 0.03 }));
  const longest = Math.max(...withP.proposals.proposals.map((p) => (Date.parse(p.closes) - Date.parse(p.opens)) / day));
  check("…nor the gathering limit below a proposal already published", longest <= 1 || /break a proposal/.test(no(withP, { gathering_window_max_days: 1 })), `longest ${longest} days`);
  const dest = { minimum_age_days: at.destination_wait_days, entries: [] };
  check("The waiting period moves its empty destinations list with it", rulesWithSettings({ ...at, destinations: dest }, { destination_wait_days: 9 }).destinations.minimum_age_days === 9);
  check("On real bitcoin a new destination can't be made to wait no time at all", /at least 1 day/.test(no({ ...at, network: "mainnet", destination_wait_days: 7, destinations: { ...dest, minimum_age_days: 7 } }, { destination_wait_days: 0 })));
  check("…and is fixed once there are destinations", /can't change once/.test(no({ ...at, destinations: { ...dest, entries: [{}] } }, { destination_wait_days: 9 })));
  const years = { ...at, network: "testnet4", lock_lengths_years: [1, 3, 5] };
  check("A long lock length can be dropped, and a shorter one added", no(years, { lock_lengths_years: [1, 3] }) === "" && no(years, { lock_lengths_years: [0.5, 1, 3] }) === "", no(years, { lock_lengths_years: [1, 3] }));
  check("…but the shortest can't be taken away: locks made at it would stop counting", /can't be taken away/.test(no(years, { lock_lengths_years: [3, 5] })));
  check("The smallest amount that counts can be lowered, never raised", no(at, { minimum_counted_lock_sats: at.minimum_counted_lock_sats - 1 }) === "" && /can't be raised/.test(no(at, { minimum_counted_lock_sats: at.minimum_counted_lock_sats + 1 })));
  {
    const { cosigner_retired: _had, ...older } = at, once = rulesWithSettings(older, { max_commitment_fee: 0.05 }, 1790000000);
    check("Changing any rule gives an older key with no retirement on record one…", once.cosigner_retired[keyA] === 1790000000 && !(keyB in once.cosigner_retired));
    check("…and never moves one already written", rulesWithSettings({ ...once, revision: 9 }, { name: "Another name" }, 1890000000).cosigner_retired[keyA] === 1790000000);
  }
  check("Swapping every relay at once is refused", /Keep at least one/.test(no(at, { relays: ["wss://new.example"] })));
  const spare = at.spare_relays?.[0];
  const moved = rulesWithSettings(at, { relays: [at.relays[0], spare] });
  const swapped = rulesWithSettings(at, { relays: [at.relays[1], "wss://new.example"], spare_relays: ["wss://spare.example", "wss://new.example"] });
  check("Relays and spares can be replaced in one change, and none is listed as both", swapped.spare_relays.join() === "wss://spare.example" && swapped.relays.length === 2);
  check("Spares can change on their own, and the live relays stay", (() => { const n = rulesWithSettings(at, { spare_relays: ["wss://spare.example"] }); return n.spare_relays.join() === "wss://spare.example" && n.relays.join() === at.relays.join(); })());
  check("A spare that isn't a relay address is refused", /spare_relays/.test(no(at, { spare_relays: ["https://spare.example"] })));
  check("A spare made live is no longer listed as spare", moved.relays.includes(spare) && !moved.spare_relays.includes(spare));
}
ANCHORS[fp] = savedAnchor;

// --- Just started: no member yet (found 22 December 2026) -------------------
{
  const saved = ANCHORS[fp]; ANCHORS[fp] = keyA;
  const nobody = async () => new Response("", { status: 404 });
  const with_ = async (r) => { reset(); onRelays = [born]; records = r; linked[fp] = keyA; return loadCrowdlock(idFor(fp), nobody); };
  const first = await with_(Object.assign([], { answered: 5, asked: 8 }));
  check("A Crowdlock nobody has joined yet opens, with an empty register", first.ok && first.register.members.length === 0 && first.statement.length > 20, first.problems?.[0] ?? "");
  check("…and that empty register isn't kept", !savedRegisters[fp]);
  const few = await with_(Object.assign([], { answered: 3, asked: 8 }));
  check("With fewer than half its relays answering, none found proves nothing", !few.ok && /no copy of its register/.test(few.problems[0]), few.problems?.[0] ?? "OPENED");
  ANCHORS[fp] = saved; if (saved === undefined) delete ANCHORS[fp];
}

// --- Find: Crowdlocks read from their signed rules ------------------------
{
  const saved = ANCHORS[fp]; delete ANCHORS[fp];
  const real1 = signFileWith({ file: rulesWith([...base.cosigner_keys, keyA]), previous: null, anchor: keyA, declarations, words: wordsA });
  const real2 = signFileWith({ file: rulesWithCosignerKey(real1.file, keyB), previous: real1, anchor: keyA, declarations, words: wordsB, oldWords: wordsA });
  const copy1 = signFileWith({ file: rulesWith([keyThief]), previous: null, anchor: keyThief, declarations, words: wordsThief });
  const junk = { file: { declaration: { sha256: fp }, network: base.network }, signature: "nonsense", handovers: [] };
  check("A file's starting key is its first handover's, or its signer's", originOf(real2) === keyA && originOf(real1) === keyA && originOf(copy1) === keyThief);
  const cands = signedCandidates([real1, real2, copy1, junk], base.network);
  const realC = cands.find((c) => c.anchor === keyA), copyC = cands.find((c) => c.anchor === keyThief);
  check("Find lists one per starting key, at its newest revision; junk is dropped", cands.length === 2 && realC?.revision === 2 && copyC?.revision === 1, JSON.stringify(cands.map((c) => [c.anchor.slice(0, 8), c.revision])));
  check("…and only the network asked for", signedCandidates([real1], base.network === "mainnet" ? "testnet4" : "mainnet").length === 0);

  phone(true); reset();
  records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
  const peeked = await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }), { anchor: keyA, bundles: realC.bundles, peek: true });
  check("Find can look at one with no website, from the files it found", peeked.ok && peeked.signed?.revision === 2 && peeked.register.members.length === realRegister.members.length, peeked.problems?.[0] ?? "");
  check("…without keeping anything on the phone", !stored[fp] && !savedRegisters[fp] && postedFiles.length === 0 && reposted.length === 0);
  const peekCopy = await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }), { anchor: keyThief, bundles: copyC.bundles, peek: true });
  check("The copy loads too, under its own key, so Find can rank it", peekCopy.ok && peekCopy.crowdlock.cosigner_keys[0] === keyThief, peekCopy.problems?.[0] ?? "");

  // Most bitcoin wins among those not already believed.
  const it = (url, sats, extra = {}) => ({ url, name: url, sats, members: sats > 0n ? 1 : 0, declaration: fp, cosigners: [], ...extra });
  const m = markCopies([it("real", 250863n), it("copy", 0n)], []);
  check("Same declaration, one with bitcoin: it is believed and the other is a copy", !m[0].copyOf && !m[0].sharesWith && m[1].copyOf === "real" && m[1].outranked && m[1].sats === 0n);
  const z = markCopies([it("new", 0n), it("copy", 0n)], []);
  check("…nothing locked on either: both carry the warning", z.every((x) => x.sharesWith && !x.copyOf));
  const u = markCopies([it("real", 250863n, { unread: true }), it("copy", 1000n)], []);
  check("…a total that couldn't be read doesn't hand the win to the other", u.every((x) => x.sharesWith && !x.copyOf));
  const t = markCopies([it("real", 0n), it("copy", 5000n)], ["real"]);
  check("…and one already believed still wins over more bitcoin", !t[0].copyOf && t[1].copyOf === "real" && !t[1].outranked);

  // Kept on the relays: a phone that opens it posts the rules again when the relays' copy is old.
  const rulesRelays = [...new Set([...everywhere.map((r) => r.url), ...DEFAULT_RELAYS])];
  const rulesRead = (bundles, held) => Object.assign([...bundles], { byRelay: rulesRelays.map((url, i) => ({ url, complete: true, posted: new Map(held(i)) })) });
  const old = [JSON.stringify(real2), nowS - 22 * 86400], recent = [JSON.stringify(real2), nowS - 86400];
  reset(); linked[fp] = keyA; onRelays = rulesRead([real1, real2], () => [old]);
  records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
  await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }));
  await new Promise((r) => setTimeout(r, 50));
  check("Rules with no recent copy on the relays are posted again", postedFiles.length === 1 && postedFiles[0].file.revision === 2 && postedTo.length === rulesRelays.length);
  await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }));
  await new Promise((r) => setTimeout(r, 50));
  check("…at most once a day from one phone", postedFiles.length === 1);
  reset(); linked[fp] = keyA;
  onRelays = rulesRead([real1, JSON.parse(JSON.stringify(real2))], () => [recent]); records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
  await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }));
  await new Promise((r) => setTimeout(r, 50));
  check("…and not when the relays already hold a recent copy", postedFiles.length === 0);
  reset(); linked[fp] = keyA;
  onRelays = rulesRead([real1, real2], (i) => (i === 1 ? [[JSON.stringify(real1), nowS]] : [recent])); records = asRelay(recordsFromRegister(realRegister), nowS - 86400);
  await loadCrowdlock(idFor(fp), async () => new Response("", { status: 404 }));
  await new Promise((r) => setTimeout(r, 50));
  check("One relay holding only an older revision is given the newest, and only that relay", postedFiles.length === 1 && postedFiles[0].file.revision === 2 && postedTo.join() === rulesRelays[1], postedTo.join());
  ANCHORS[fp] = saved;
}

console.log("-".repeat(80));
process.exit(failures === 0 ? 0 : 1);
