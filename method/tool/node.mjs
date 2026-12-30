// The chain, as our own Bitcoin node (Bitcoin Core 25 or newer) tells it: for
// completing a purchase too big for a website's block explorer to answer about.
// Network code only: nothing here sees a key or decides anything.
//
// `gather` asks the node one question about each coin that commitments name,
// and `chainFrom` turns the answers into the object the app's own checks already
// put their questions to (app/src/wallet/esplora.mjs has the same shape). So
// what counts is decided by the same code as on a phone.
//
// The node may be pruned: old blocks thrown away. It must keep those since the
// proposal opened, and an index of what each block touches (blockfilterindex), so
// that payments already made can be found.

import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Transaction, address as baddress, crypto as bcrypto } from "bitcoinjs-lib";
import { NETWORKS } from "../../app/src/wallet/core.mjs";

const PORTS = { mainnet: 8332, testnet4: 48332, signet: 38332, regtest: 18443 };
const FOLDERS = { mainnet: "", testnet4: "testnet4", signet: "signet", regtest: "regtest" };
const CHAINS = { mainnet: "main", testnet4: "testnet4", signet: "signet", regtest: "regtest" };
const AT_ONCE = 250, LANES = 4;
const HEX64 = /^[0-9a-f]{64}$/;

/** What Bitcoin Core's settings file (bitcoin.conf) needs in it. */
export const SETTINGS = "server=1\nprune=20000\nblockfilterindex=1";

/** Where Bitcoin Core keeps its files, on each kind of computer. */
function folders() {
  const home = homedir(), e = process.env;
  return [e.LOCALAPPDATA && join(e.LOCALAPPDATA, "Bitcoin"), e.APPDATA && join(e.APPDATA, "Bitcoin"), join(home, "Library", "Application Support", "Bitcoin"), join(home, ".bitcoin")].filter(Boolean);
}

/**
 * The node to talk to. `where`: "" for the one on this computer, a folder it
 * keeps its files in, or http://name:password@address:port.
 * @returns {{ host: string, port: number, auth: () => string }}
 */
export function findNode(where, network) {
  if (/^http:\/\//.test(where)) {
    const u = new URL(where);
    return { host: u.hostname, port: Number(u.port) || PORTS[network], auth: () => `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}` };
  }
  // The password Bitcoin Core makes afresh each time it starts, in a file only
  // this computer's user can read.
  const cookies = (where ? [where] : folders()).map((f) => join(f, FOLDERS[network], ".cookie"));
  const file = cookies.find((f) => existsSync(f));
  if (!file) throw new Error(`Bitcoin Core isn't running on this computer for this network. Start it, wait until it says it is up to date, and try again. (Looked for ${cookies.join(" and ")})`);
  return { host: "127.0.0.1", port: PORTS[network], auth: () => readFileSync(file, "utf8").trim() };
}

/** Questions to the node: `call` asks one, `many` asks the same thing of a list, answers in order as { result, error }. */
export function nodeClient({ host, port, auth }) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: LANES });
  const post = (body) => new Promise((resolve, reject) => {
    const lost = (e) => reject(Object.assign(new Error(`Bitcoin Core didn't answer (${e?.code ?? e?.message ?? e})`), { lost: true }));
    let login;
    try { login = auth(); } catch (e) { lost(e); return; }
    const r = http.request({ host, port, method: "POST", agent, auth: login, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d)); res.on("error", lost);
      res.on("end", () => {
        if (res.statusCode === 401 || res.statusCode === 403) { reject(new Error("Bitcoin Core refused this tool's password")); return; }
        try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { lost(new Error(`it answered ${res.statusCode}`)); }
      });
    });
    r.on("error", lost);
    r.end(body);
  });
  const call = async (method, params = []) => {
    const j = await post(JSON.stringify({ id: 0, method, params }));
    if (j.error) throw Object.assign(new Error(String(j.error.message)), { code: j.error.code });
    return j.result;
  };
  const many = async (method, list, size = AT_ONCE) => {
    const out = new Array(list.length);
    let next = 0;
    const lane = async () => {
      while (next < list.length) {
        const from = next; next += size;
        const part = list.slice(from, from + size);
        for (const x of await post(JSON.stringify(part.map((params, id) => ({ id, method, params }))))) out[from + x.id] = { result: x.result ?? null, error: x.error ?? null };
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    if (out.length !== list.length || out.some((x) => !x)) throw Object.assign(new Error("Bitcoin Core left a question unanswered"), { lost: true });
    return out;
  };
  return { call, many };
}

/**
 * Is this node fit to complete this proposal? Throws, saying in plain words what
 * to put right. Returns the height of the first block to look in for payments.
 */
export async function checkNode(node, { network, opens }) {
  const i = await node.call("getblockchaininfo");
  if (i.chain !== CHAINS[network]) throw new Error(`Bitcoin Core is running for another network (${i.chain}), and this Crowdlock is on ${network}.`);
  if (network !== "regtest" && (i.initialblockdownload || i.headers - i.blocks > 1)) throw new Error(`Bitcoin Core is still catching up: ${(i.verificationprogress * 100).toFixed(1)}% done. Wait until it is up to date.`);
  const index = (await node.call("getindexinfo"))["basic block filter index"];
  if (!index) throw new Error(`Bitcoin Core needs one more setting. Close it, add this line to its settings file (bitcoin.conf), and start it again:\n  blockfilterindex=1`);
  if (!index.synced) throw new Error("Bitcoin Core is still building its index. Leave it running and try again later.");
  // The first block at or after two hours before it opened: a block's own time
  // may be that far out.
  const from = Math.floor(Date.parse(opens) / 1000) - 7200;
  let low = 0, high = i.blocks;
  while (low < high) {
    const mid = (low + high) >> 1;
    const { mediantime } = await node.call("getblockheader", [await node.call("getblockhash", [mid])]);
    if (mediantime < from) low = mid + 1; else high = mid;
  }
  if (i.pruned && (i.pruneheight ?? 0) > low) throw new Error("Bitcoin Core has already thrown away blocks from since this proposal opened, so payments already made can't be checked. It has to keep more: prune=20000 or higher in its settings file, set before the proposal opens.");
  return low;
}

const outpoint = (txid, vout) => `${txid}:${vout}`;
const sats = (btc) => Math.round(Number(btc) * 1e8);

/** The coin and the payment's id of each record, or null for one that won't read. */
export function readRecord(record) {
  try {
    const tx = Transaction.fromHex(record.tx);
    if (tx.ins.length !== 1) return null;
    return { txid: Buffer.from(tx.ins[0].hash).reverse().toString("hex"), vout: tx.ins[0].index, id: tx.getId() };
  } catch { return null; }
}

/**
 * Every payment to this proposal's destination since `from`, by the coin it
 * spent: { [txid:vout]: { txid, time, height, value, script, address } }. The node
 * checked each block, so what it says of a spent coin is as good as the coin.
 *   seen   what an earlier look found, by block, kept so it isn't read again
 */
async function paymentsTo(node, destination, from, seen, onProgress = (_n, _of) => {}) {
  const found = await node.call("scanblocks", ["start", [`addr(${destination})`], from]);
  if (!found || found.completed === false) throw new Error("Bitcoin Core stopped looking for payments part way. Try again.");
  const blocks = {}, spent = {};
  for (const [n, hash] of found.relevant_blocks.entries()) {
    let mine = seen[hash];
    if (!mine) {
      onProgress(n + 1, found.relevant_blocks.length);
      const b = await node.call("getblock", [hash, 3]);
      mine = {};
      for (const t of b.tx) {
        if (t.vin.length !== 1 || !t.vin[0].prevout || t.vout[0]?.scriptPubKey?.address !== destination) continue;
        const v = t.vin[0], p = v.prevout;
        mine[outpoint(v.txid, v.vout)] = { txid: t.txid, time: b.time, height: b.height, value: sats(p.value), script: p.scriptPubKey.hex, address: p.scriptPubKey.address ?? null };
      }
    }
    blocks[hash] = mine; Object.assign(spent, mine);
  }
  return { blocks, spent };
}

/**
 * What the node says about every coin these records name.
 *   destination   the proposal's, spelt the one way (canonicalAddress)
 *   from          the block to look for payments from (checkNode)
 *   seen          `blocks` from an earlier gathering, or {}
 *   times         also ask when each coin arrived (needed once a key was retired)
 */
export async function gather(node, { records, destination, from, seen = {}, times = false, onProgress }) {
  const names = new Map();
  for (const r of records) { const c = readRecord(r); if (c && c.vout <= 0xffffffff) names.set(outpoint(c.txid, c.vout), [c.txid, c.vout]); }
  const list = [...names.values()], keys = [...names.keys()];
  // All of it has to be one moment's answer. A payment that went into a block
  // half way through would be a coin gone with nothing to show for it, and the
  // seller could be paid twice. So if a block arrived meanwhile, it is asked again.
  for (let go = 0; go < 8; go++) {
    const before = await node.call("getbestblockhash");
    const got = await gatherOnce(node, { list, keys, destination, from, seen, times, onProgress });
    if (await node.call("getbestblockhash") === before) return got;
    seen = got.blocks;
  }
  throw new Error("New blocks kept arriving while the coins were being checked. Try again.");
}

async function gatherOnce(node, { list, keys, destination, from, seen, times, onProgress }) {
  const { blocks, spent } = await paymentsTo(node, destination, from, seen, onProgress);
  const tip = await node.call("getblockcount");
  const answers = await node.many("gettxout", list.map((c) => [...c, false]));
  const coins = {}, gone = [];
  answers.forEach((a, i) => {
    if (a.error) throw new Error(`Bitcoin Core couldn't say whether a coin is there (${a.error.message})`);
    const o = a.result;
    if (!o) { if (!spent[keys[i]]) gone.push(keys[i]); return; }
    delete spent[keys[i]]; // back again: the block it was spent in was undone
    coins[keys[i]] = { txid: list[i][0], vout: list[i][1], address: o.scriptPubKey.address ?? null, script: o.scriptPubKey.hex, value: sats(o.value), height: tip - o.confirmations + 1, coinbase: o.coinbase === true, at: null };
  });
  // Spent by a payment no block holds yet: which one?
  const here = Object.keys(coins), leaving = {};
  const spenders = await node.many("gettxspendingprevout", here.map((k) => [[{ txid: coins[k].txid, vout: coins[k].vout }]]));
  spenders.forEach((a, i) => {
    if (a.error) throw new Error(`Bitcoin Core couldn't say whether a coin is being spent (${a.error.message})`);
    const by = a.result?.[0]?.spendingtxid;
    if (by) leaving[here[i]] = by;
  });
  if (times) {
    const heights = [...new Set(here.map((k) => coins[k].height))];
    const hashes = await node.many("getblockhash", heights.map((h) => [h]));
    const heads = await node.many("getblockheader", hashes.map((h) => [h.result]));
    const at = new Map(heights.map((h, i) => [h, heads[i].result?.time ?? null]));
    for (const k of here) coins[k].at = at.get(coins[k].height);
  }
  return { tip, blocks, coins, spent, leaving, gone, stamps: {} };
}

/**
 * What each of these addresses holds, in blocks, from the node's own list of every
 * coin there is: Map(address -> [{ txid, vout, value, height, confirmed, at }]).
 * One question, a few minutes long on the real network.
 */
export async function coinsAt(node, addresses) {
  const held = new Map(addresses.map((a) => [a, []]));
  if (!addresses.length) return held;
  const found = await node.call("scantxoutset", ["start", addresses.map((a) => `addr(${a})`)]);
  if (!found?.success) throw new Error("Bitcoin Core stopped counting part way. Try again.");
  const heights = [...new Set(found.unspents.map((u) => u.height))];
  const hashes = await node.many("getblockhash", heights.map((h) => [h])), heads = await node.many("getblockheader", hashes.map((h) => [h.result]));
  const at = new Map(heights.map((h, i) => [h, heads[i].result?.time ?? null]));
  for (const u of found.unspents) {
    const a = /^addr\(([^)]+)\)/.exec(u.desc)?.[1];
    if (!held.has(a)) throw new Error("Bitcoin Core answered about an address it wasn't asked about");
    held.get(a).push({ txid: u.txid, vout: u.vout, value: sats(u.amount), height: u.height, confirmed: true, at: at.get(u.height) });
  }
  return held;
}

/** The part of what was gathered that these records need, to hand to another core. */
export function partOf(data, records) {
  const part = { tip: data.tip, coins: {}, spent: {}, leaving: {}, stamps: data.stamps };
  for (const r of records) {
    const c = readRecord(r);
    if (!c) continue;
    const k = outpoint(c.txid, c.vout);
    for (const what of ["coins", "spent", "leaving"]) if (Object.hasOwn(data[what], k)) part[what][k] = data[what][k];
  }
  return part;
}

/** The chain object the app's checks ask, answering from what was gathered. It knows nothing else, and says so. */
export function chainFrom(data) {
  const at = new Map(), funding = new Map(), paid = new Map();
  const add = (address, x) => { if (!at.has(address)) at.set(address, []); at.get(address).push(x); };
  for (const [k, c] of Object.entries(data.coins)) { add(c.address, { k, c, spender: data.leaving[k] ?? null, height: null }); funding.set(c.txid, c); }
  for (const [k, s] of Object.entries(data.spent)) { add(s.address, { k, c: { ...s, txid: k.split(":")[0], vout: Number(k.split(":")[1]), at: null }, spender: s.txid, height: s.height, time: s.time }); paid.set(s.txid, s); }
  const leaving = new Set(Object.values(data.leaving));
  const status = (x) => (x.height === null ? { confirmed: false } : { confirmed: true, block_height: x.height, block_time: x.time });
  return {
    utxos: async (address) => (at.get(address) ?? []).filter((x) => !x.spender).map(({ c }) => ({ txid: c.txid, vout: c.vout, value: c.value, confirmed: true, height: c.height, at: c.at })),
    /** The payments that made this lock's coins and, for those spent, what took them: what is needed of its history, no more. */
    txs: async (address) => (at.get(address) ?? []).flatMap(({ c, spender, ...x }) => {
      const vout = []; vout[c.vout] = { value: c.value, scriptpubkey: c.script, scriptpubkey_address: address };
      return [{ txid: c.txid, vin: [], vout, status: { confirmed: true, block_time: c.at } }, ...(spender ? [{ txid: spender, vin: [{ txid: c.txid, vout: c.vout }], vout: [], status: status(x) }] : [])];
    }),
    txsAfter: async () => [],
    coinHeld: async (txid, vout) => {
      const c = data.coins[outpoint(txid, vout)] ?? data.spent[outpoint(txid, vout)];
      return c ? { value: BigInt(c.value), script: Uint8Array.from(Buffer.from(c.script, "hex")) } : null;
    },
    async tx(txid) {
      if (data.stamps[txid]) return data.stamps[txid];
      if (paid.has(txid)) { const p = paid.get(txid); return { txid, vin: [], vout: [], status: { confirmed: true, block_height: p.height, block_time: p.time } }; }
      if (leaving.has(txid)) return { txid, vin: [], vout: [], status: { confirmed: false } };
      const c = funding.get(txid);
      return c ? { txid, vin: [{ is_coinbase: c.coinbase }], vout: [], status: { confirmed: true, block_height: c.height } } : null;
    },
    tipHeight: async () => data.tip,
  };
}

/**
 * A destination's stamp, which is often in a block a pruned node has thrown
 * away. Then the explorer is asked for the payment and for the proof that it is in
 * a block, and the node, which keeps every block's heading, checks that proof. So
 * the explorer is believed about nothing. Null if there is no such payment.
 */
export async function stampFrom(node, txid, network, explorer, fetchImpl = globalThis.fetch) {
  if (!HEX64.test(String(txid ?? ""))) return null;
  const describe = (hex, time) => {
    const tx = Transaction.fromHex(hex);
    if (tx.getId() !== txid) return null;
    return { txid, vin: [], vout: tx.outs.map((o) => ({ value: Number(o.value), scriptpubkey: Buffer.from(o.script).toString("hex"), scriptpubkey_address: addressOf(o.script, network) })), status: { confirmed: true, block_time: time } };
  };
  const ask = async (path) => {
    const r = await fetchImpl(`${explorer}/tx/${txid}${path}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`the block explorer answered ${r.status} about a destination's stamp`);
    return (await r.text()).trim();
  };
  const hex = await ask("/hex"), proof = await ask("/merkleblock-proof");
  const proves = await node.call("verifytxoutproof", [proof]);
  if (!proves.includes(txid)) return null;
  // The proof opens with the heading of its block, whose hash is its name.
  const block = Buffer.from(bcrypto.hash256(Buffer.from(proof.slice(0, 160), "hex"))).reverse().toString("hex");
  return describe(hex, (await node.call("getblockheader", [block])).time);
}
const addressOf = (script, network) => { try { return baddress.fromOutputScript(script, NETWORKS[network].network); } catch { return null; } };

const TOO_LOW = /min(imum)? (relay )?fee not met|mempool min fee|insufficient fee|mempool full/i;
const THERE = /already in (the )?(block ?chain|mempool|utxo set)|txn-already-(known|in-mempool)|outputs already in utxo set/i;
/** Hand payments to the node (0: how large a fee may be is the Crowdlock's rules' business, already checked). For each: "sent", "low" (fees have risen: try later), or { refused: why }. */
export async function sendAll(node, hexes) {
  return (await node.many("sendrawtransaction", hexes.map((h) => [h, 0]), 100)).map(({ error }) => {
    if (!error || THERE.test(error.message)) return "sent";
    return TOO_LOW.test(error.message) ? "low" : { refused: String(error.message).slice(0, 160) };
  });
}

/** The lowest rate, sats/vbyte, the node passes a payment on for now. */
export async function feeFloor(node) {
  const m = await node.call("getmempoolinfo");
  return Math.max(m.mempoolminfee, m.minrelaytxfee) * 1e5;
}
