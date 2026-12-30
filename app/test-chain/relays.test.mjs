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
      const f = m[2], x = f["#x"];
      for (const e of r.events.filter((e) => f.kinds.includes(e.kind) && e.tags.some((t) => t[0] === "x" && x.includes(t[1])) && e.created_at >= (f.since ?? 0) && e.created_at <= (f.until ?? Infinity))
        .sort((a, b) => b.created_at - a.created_at).slice(0, f.limit)) tell(["EVENT", m[1], e]);
      if (!r.silent) tell(["EOSE", m[1]]);
    }
  }
}
useWebSocketImplementation(FakeSocket);
const { fetchRecords, repostRecords, fetchSignedFiles, postSignedFile, setMyRelays } = await import("../src/relays.mjs");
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

console.log("-".repeat(80));
process.exit(failures === 0 ? 0 : 1);
