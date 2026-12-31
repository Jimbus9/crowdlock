// What each relay holds, and posting again to the ones that lack something
// (app/src/relays.mjs), against pretend relays. No network.
//
// Run: node relays.test.mjs

import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { useWebSocketImplementation } from "nostr-tools/relay";

let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(70)} ${detail}`);
};

/** url -> { events, down, says(event, n): a refusal, silent: never says it has finished, hangsUpAfter } */
let relays = {};
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) {
    this.url = url; this.readyState = 0; this.relay = relays[url.replace(/\/$/, "")]; this.n = 0;
    setTimeout(() => { if (!this.relay || this.relay.down) { this.readyState = 3; this.onerror?.({}); } else { this.readyState = 1; this.onopen?.({}); } }, 1);
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.onclose?.({}), 1); }
  send(text) {
    const m = JSON.parse(text), r = this.relay, tell = (x) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(x) }), 1);
    if (m[0] === "EVENT") {
      (r.tried ??= []).push({ event: m[1], at: Date.now() });
      if (r.hangsUpAfter !== undefined && ++this.n > r.hangsUpAfter) { this.close(); return; }
      const no = r.says?.(m[1], r.tried.length);
      if (!no) r.events.push(m[1]);
      tell(["OK", m[1].id, !no, no ?? ""]);
    }
    if (m[0] === "REQ") {
      const f = m[2], x = f["#x"]; (r.asked ??= []).push(f);
      for (const e of r.events.filter((e) => (!f.ids || f.ids.includes(e.id)) && (!f.kinds || f.kinds.includes(e.kind)) && (!x || e.tags.some((t) => t[0] === "x" && x.includes(t[1]))) && e.created_at >= (f.since ?? 0) && e.created_at <= (f.until ?? Infinity))
        .sort((a, b) => b.created_at - a.created_at).slice(0, f.limit)) tell(["EVENT", m[1], e]);
      if (!r.silent) tell(["EOSE", m[1]]);
    }
  }
}
useWebSocketImplementation(FakeSocket);
const { fetchRecords, repostRecords, sendAgain, fetchCommitments, postCommitment, connectOwnPosts, fetchSignedFiles, postSignedFile, setMyRelays } = await import("../src/relays.mjs");
const { recordEventTemplate } = await import("../../method/js/records.mjs");

const fp = "ab".repeat(32), now = Math.floor(Date.now() / 1000), DAY = 86400;
const [A, B, C, D] = ["a", "b", "c", "d"].map((x) => `wss://${x}.example`);
const join = (n) => ({ type: "join", address: `tb1q${n}`, signature: `sig${n}` });
const post = (record, at, since) => finalizeEvent(recordEventTemplate(since ? { ...record, since } : record, fp, at), generateSecretKey());
const relay = (extra = {}) => ({ events: [], ...extra });

// --- Reading ----------------------------------------------------------------
relays = {
  [A]: relay({ events: [post(join(1), now - 40 * DAY), post(join(1), now - 2 * DAY, "2026-11-01"), post(join(2), now - 3 * DAY)] }),
  [B]: relay({ events: [post(join(1), now - 30 * DAY), post(join(1), now + 30 * DAY)] }),
  [C]: relay({ down: true }),
  [D]: relay({ silent: true, events: [post(join(2), now - 5 * DAY)] }),
};
const got = await fetchRecords(fp, [A, B, C, D]);
const held = Object.fromEntries(got.byRelay.map((r) => [r.url, r])), key = (n) => JSON.stringify(join(n));
check("Each record is found once, whichever relays have it", got.length === 2 && got.asked === 4);
check("A relay's newest copy of a record is the one that dates it there", held[A].posted.get(key(1)) === now - 2 * DAY && held[A].posted.get(key(2)) === now - 3 * DAY);
check("…each relay by itself", held[B].posted.get(key(1)) === now - 30 * DAY && !held[B].posted.has(key(2)));
check("…and a copy dated in the future doesn't count as recent", held[B].posted.get(key(1)) < now);
check("Relays read to the end say so", held[A].complete && held[B].complete);
check("One that is down, or never says it has finished, proves nothing missing", !held[C].complete && !held[D].complete && held[D].posted.size === 1);

// --- Posting ----------------------------------------------------------------
const items = [1, 2, 3, 4, 5].map((n) => ({ record: join(n), at: Date.UTC(2026, 10, 5) / 1000 }));
relays = {
  [A]: relay(), [B]: relay(),
  [C]: relay({ says: (_e, n) => (n > 2 ? "rate-limited: slow down" : null) }),
  [D]: relay({ says: () => "blocked: not here" }),
};
const done = [];
await repostRecords(fp, [{ url: A, items }, { url: B, items: items.slice(0, 2) }, { url: C, items }, { url: D, items }], async (u, took) => { done.push([u, took]); }, 30);
const tried = (u) => relays[u].tried.length;
check("Each relay is sent only what it lacks", relays[A].events.length === 5 && relays[B].events.length === 2);
check("…with the day each record was first seen", JSON.parse(relays[A].events[0].content).since === "2026-11-05");
check("…the same post for every relay, so they can tell it is the same", relays[B].events.every((e) => relays[A].events.some((x) => x.id === e.id)));
const gaps = relays[A].tried.slice(1).map((t, i) => t.at - relays[A].tried[i].at);
check("…one at a time, with a pause between", gaps.every((g) => g >= 28), gaps.join(" "));
check("A relay that says to slow down is left alone", tried(C) === 3 && relays[C].events.length === 2);
check("One that refuses three running is left alone", tried(D) === 3);
check("Each relay's count is told as it finishes", JSON.stringify([...done].sort()) === JSON.stringify([[A, 5], [B, 2], [C, 2], [D, 0]]), JSON.stringify(done));
relays = { [A]: relay({ hangsUpAfter: 1 }), [B]: relay() };
const cut = await repostRecords(fp, [{ url: A, items }, { url: B, items }, { url: C, items }], undefined, 1);
check("One relay hanging up or being down doesn't stop the others", cut[0].took === 1 && tried(A) === 2 && cut[1].took === 5 && cut[2].took === 0);

// Another phone got there first: nothing is sent twice.
relays = { [A]: relay({ events: [post(join(1), now - 60, "2026-11-05"), post(join(2), now - 40 * DAY)] }) };
await repostRecords(fp, [{ url: A, items: items.slice(0, 3) }], undefined, 1);
check("A record another phone posted meanwhile isn't sent again; one only there in an old copy is", tried(A) === 2 && relays[A].tried.every((t) => JSON.parse(t.event.content).address !== "tb1q1"), String(tried(A)));

// --- A purchase's posts, given back as they were ---------------------------------
{
  const hash = "cd".repeat(32), iso = (t) => new Date(t * 1000).toISOString();
  const proposal = { hash, opens: iso(now - 40 * DAY), closes: iso(now - 12 * DAY), settles_by: iso(now + 2 * DAY) };
  const lockOf = (n) => ({ address: `tb1qlock${n}`, owner_pubkey: "02" + "11".repeat(32), cosigner_pubkey: "03" + "22".repeat(32), locktime: 1900000000 });
  const { commitmentEventTemplate } = await import("../../method/js/proposals.mjs");
  const made = (n, at) => finalizeEvent(commitmentEventTemplate({ type: "commitment", proposal: hash, record: { proposal: hash, lock: lockOf(n), tx: `0${n}` } }, fp, at), generateSecretKey());
  const [one, two, own] = [made(1, now - 35 * DAY), made(2, now - 30 * DAY), made(3, now - 20 * DAY)];
  const crowdlock = { declaration: { sha256: fp }, relays: [A, B], spare_relays: [C] };
  relays = { [A]: relay({ events: [one, two] }), [B]: relay({ events: [two] }), [C]: relay({ down: true }) };
  connectOwnPosts(async (p) => (p.hash === hash ? [own] : []));
  const got = await fetchCommitments(crowdlock, proposal), by = Object.fromEntries(got.byRelay.map((r) => [r.url, r]));
  check("Reading a purchase says which posts each relay has", got.complete && by[A].posted.size === 2 && by[B].posted.size === 1 && by[B].complete && !by[C].complete);
  check("…each with the post it came in, and this phone's own beside them", got.items.length === 3 && got.items.map((x) => x.event.id).join() === [one, two, own].map((e) => e.id).join());
  const items = [one, two, own].map((event) => ({ event }));
  relays[B].events.push(one); // another phone, since it was read
  const back = await sendAgain([{ url: A, items: [items[2]] }, { url: B, items: [items[0], items[2]] }], undefined, { between: 1 });
  check("A relay is given the very same post: same id, date and signature", relays[A].events.length === 3 && ["id", "pubkey", "created_at", "kind", "content", "sig"].every((k) => relays[A].events[2][k] === own[k]) && Object.keys(relays[A].events[2]).length === 7);
  check("…and not one another phone gave it meanwhile", relays[B].tried.length === 1 && relays[B].tried[0].event.id === own.id && back[1].took === 1);
  const again = await fetchCommitments(crowdlock, proposal);
  check("Read again, every date is what it was, so the order is too", JSON.stringify(again.items.map((x) => x.at)) === JSON.stringify([one, two, own].map((e) => e.created_at)));
  const older = [1, 2, 3, 4].map((n) => ({ event: made(n, now - (35 + n) * DAY) }));
  relays = { [A]: relay({ says: (e) => (e.created_at < now - 32 * DAY ? "invalid: created_at too early" : null) }) };
  await sendAgain([{ url: A, items: [{ event: one }, ...older, { event: own }] }], undefined, { between: 1 });
  check("A relay that refuses old posts isn't offered older ones, and still gets the newer", relays[A].tried.length === 2 && relays[A].events.length === 1 && relays[A].events[0].id === own.id, `${relays[A].tried.length} tried`);
  relays = { [A]: relay() };
  await sendAgain([{ url: A, items }], undefined, { between: 1, until: Date.now() - 1 });
  check("Nothing is sent once settling has ended", relays[A].events.length === 0);
  relays = { [A]: relay({ events: [one] }), [B]: relay(), [C]: relay() };
  const p = await postCommitment(crowdlock, { type: "commitment", proposal: hash, record: { proposal: hash, lock: lockOf(4), tx: "04" } });
  check("Posting a commitment hands back the post itself, to be kept", p.ok && p.event.id === relays[A].events[1].id && !!p.event.sig);
  connectOwnPosts(async () => []);
}

// --- Signed rules -------------------------------------------------------------
const bundle = { file: { declaration: { sha256: fp }, revision: 4 }, signature: "s", handovers: [] };
relays = { [A]: relay(), [B]: relay(), [C]: relay({ down: true }) };
setMyRelays([B]);
const p = await postSignedFile(bundle, [A, C], { only: true });
check("Rules sent to named relays go to those only, and it says which took them", p.ok && p.took.join() === A && p.total === 2 && relays[B].events.length === 0);
const files = await fetchSignedFiles(fp, [A, C]);
const by = Object.fromEntries(files.byRelay.map((r) => [r.url, r]));
check("Reading them back says which relay holds them, the person's own included", files.length === 1 && by[A].posted.get(JSON.stringify(files[0])) >= now && by[B].complete && by[B].posted.size === 0 && !by[C].complete);
setMyRelays([]);
{ // Junk under a Crowdlock's label must not hide its rules from a new phone.
  const junk = (n) => finalizeEvent({ kind: 3715, created_at: now + 60 + Math.floor(n / 3), tags: [["x", fp], ["t", "crowdlock"]], content: JSON.stringify({ file: { declaration: { sha256: fp } }, n }) }, generateSecretKey());
  relays[A].events.push(...Array.from({ length: 400 }, (_, n) => junk(n)));
  const got = await fetchSignedFiles(fp, [A]);
  check("400 junk posts newer than the real rules don't hide them", got.some((b) => b.signature === "s"), `${got.length} found`);
  relays = { [A]: relay({ silent: true, events: [...relays[A].events.slice(0, 1)] }) };
  check("A relay that never says it has finished still gives what it sent", (await fetchSignedFiles(fp, [A], 500)).length === 1);
}

console.log("-".repeat(80));
process.exit(failures === 0 ? 0 : 1);
