// A pretend internet for the command-line tool's test: relays and a block
// explorer that live in one file, so a run of the tool in its own process
// meets what an earlier one left. Loaded before the tool with --import.

import { readFileSync, writeFileSync } from "node:fs";
import { Transaction, address as baddress, networks } from "bitcoinjs-lib";

const FILE = process.env.FAKE_NET;
const read = () => JSON.parse(readFileSync(FILE, "utf8"));
const change = (f) => { const s = read(); const r = f(s); writeFileSync(FILE, JSON.stringify(s)); return r; };

globalThis.WebSocket = class {
  constructor(url) { this.url = url; this.readyState = 0; setTimeout(() => {
    if (process.env.FAKE_OFFLINE) { this.readyState = 3; this.onerror?.({}); return; }
    this.readyState = 1; this.onopen?.({}); }, 1); }
  close() { this.readyState = 3; setTimeout(() => this.onclose?.({}), 1); }
  send(m) {
    const d = JSON.parse(m), tell = (x) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(x) }), 1);
    if (d[0] === "EVENT") { change((s) => { if (!s.events.some((e) => e.id === d[1].id)) s.events.push(d[1]); }); tell(["OK", d[1].id, true, ""]); }
    if (d[0] === "REQ") {
      const f = d[2], tagged = (e, k) => !f[`#${k}`] || e.tags.some((t) => t[0] === k && f[`#${k}`].includes(t[1]));
      for (const e of read().events.filter((e) => f.kinds.includes(e.kind) && ["x", "y", "t", "m", "c", "h"].every((k) => tagged(e, k)) && (!f.ids || f.ids.includes(e.id)) && e.created_at >= (f.since ?? 0) && e.created_at <= (f.until ?? Infinity)).sort((a, b) => b.created_at - a.created_at).slice(0, f.limit ?? 500)) tell(["EVENT", d[1], e]);
      tell(["EOSE", d[1]]);
    }
  }
};

const addressOf = (script) => { try { return baddress.fromOutputScript(script, networks.testnet); } catch { return null; } };
const shape = ({ hex, confirmed, time = 1700000000 }) => { const tx = Transaction.fromHex(hex); return { txid: tx.getId(), status: { confirmed, block_time: time, block_height: 100 },
  vin: tx.ins.map((i) => ({ txid: Buffer.from(i.hash).reverse().toString("hex"), vout: i.index })), vout: tx.outs.map((o) => ({ value: Number(o.value), scriptpubkey: Buffer.from(o.script).toString("hex"), scriptpubkey_address: addressOf(o.script) })) }; };
globalThis.fetch = async (url, init = {}) => {
  // Set, only this explorer answers: what --explorer is for.
  if (process.env.FAKE_EXPLORER && !String(url).startsWith(process.env.FAKE_EXPLORER)) return new Response("down", { status: 500 });
  const path = String(url).replace(/^https?:\/\/[^/]+(\/testnet4)?\/api/, ""), json = (x) => new Response(JSON.stringify(x), { status: 200 });
  if (init.method === "POST") return new Response(change((s) => { const id = Transaction.fromHex(init.body).getId(); if (!s.txs.some((t) => shape(t).txid === id)) s.txs.push({ hex: init.body, confirmed: false }); return id; }));
  const all = read().txs.map((t) => ({ ...shape(t), hex: t.hex }));
  for (const t of all) for (const v of t.vin) v.prevout = all.find((x) => x.txid === v.txid)?.vout[v.vout] ?? null;
  let m;
  if ((m = /^\/tx\/([0-9a-f]+)\/merkleblock-proof$/.exec(path))) return new Response("00".repeat(80) + m[1]);
  if ((m = /^\/tx\/([0-9a-f]+)(\/hex)?$/.exec(path))) { const t = all.find((x) => x.txid === m[1]); return !t ? new Response("Transaction not found", { status: 404 }) : m[2] ? new Response(t.hex) : json(t); }
  if ((m = /^\/address\/(\w+)\/(utxo|txs)$/.exec(path))) {
    const spent = new Set(all.flatMap((t) => t.vin.map((v) => `${v.txid}:${v.vout}`)));
    const coins = all.flatMap((t) => t.vout.map((o, vout) => ({ txid: t.txid, vout, value: o.value, status: t.status, to: o.scriptpubkey_address }))).filter((c) => c.to === m[1]);
    if (m[2] === "utxo") return json(coins.filter((c) => !spent.has(`${c.txid}:${c.vout}`)));
    const mine = new Set(coins.map((c) => `${c.txid}:${c.vout}`));
    return json(all.filter((t) => coins.some((c) => c.txid === t.txid) || t.vin.some((v) => mine.has(`${v.txid}:${v.vout}`))));
  }
  if ((m = /^\/address\/(\w+)$/.exec(path))) { const n = all.filter((t) => t.vout.some((o) => o.scriptpubkey_address === m[1])).length; return json({ chain_stats: { funded_txo_count: n, tx_count: n }, mempool_stats: { funded_txo_count: 0, tx_count: 0 } }); }
  if (path.startsWith("/address/")) return json([]);
  if (path === "/v1/fees/recommended") return json({ fastestFee: 6, halfHourFee: 6, hourFee: 6, minimumFee: Number(process.env.FAKE_FLOOR ?? 1) });
  if (path === "/blocks/tip/hash") return new Response("aa".repeat(32));
  if (path.startsWith("/block/")) return json({ mediantime: Number(process.env.FAKE_CLOCK ?? Math.floor(Date.now() / 1000)) });
  if (path === "/blocks/tip/height") return new Response("200");
  return new Response("no", { status: 404 });
};

// A minute's wait takes this long instead.
if (process.env.FAKE_MINUTE) { const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 60000 ? Number(process.env.FAKE_MINUTE) : ms, ...a); }
