// Advanced: your own block explorer and your own relays (James, 24 November
// 2026: "pointing at your own bitcoin node or nostr relay ... can be optional
// for die-hards"). Fans never need this page: with nothing set, the app uses
// the public explorers and relays it ships with.
//
// Your own explorer is asked first; the public ones stay as the backup unless
// you say to use only yours. Your own relays are added to every list of
// relays the app reads from or posts to; the Crowdlock's own relays are still
// used too, or nobody else would see what you post.

import { EXPLORERS, BACKUP_EXPLORERS } from "./wallet/esplora.mjs";
import { setMyRelays } from "./relays.mjs";

// The first block of each network: an explorer for the wrong network is refused.
export const GENESIS = {
  mainnet: "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f",
  testnet4: "00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043",
};

const PUBLIC_EXPLORERS = { ...EXPLORERS };
const PUBLIC_BACKUPS = { ...BACKUP_EXPLORERS };

export const NO_SETTINGS = { explorer: null, onlyMine: false, relays: [] };

/** An explorer address tidied, or null if it can't be one. The app only speaks https. */
export function tidyExplorer(text) {
  const t = String(text ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(t) || t.length > 200) return null;
  return t;
}

/** A relay address tidied, or null if it can't be one. */
export function tidyRelay(text) {
  const t = String(text ?? "").trim().replace(/\/+$/, "");
  if (!/^wss:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(t) || t.length > 200) return null;
  return t.toLowerCase();
}

/**
 * Does this explorer answer, for this network? Asks for the first block and
 * the newest. { ok, height } or { ok: false, problem }.
 */
export async function testExplorer(url, network, fetchImpl = globalThis.fetch, ms = 10000) {
  const api = tidyExplorer(url);
  if (!api) return { ok: false, problem: "That isn't an explorer address. It must start with https:// (the app can't use plain http), for example https://mynode.example/api" };
  const ask = async (path) => {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => ctl?.abort(), ms);
    try {
      const r = await fetchImpl(`${api}${path}`, { cache: "no-store", signal: ctl?.signal });
      if (!r.ok) throw new Error(`it answered ${r.status} for ${path}`);
      return (await r.text()).trim();
    } finally { clearTimeout(timer); }
  };
  try {
    const first = await ask("/block-height/0");
    if (first !== GENESIS[network]) {
      const other = Object.keys(GENESIS).find((n) => GENESIS[n] === first);
      return { ok: false, problem: other ? `That explorer is for ${other}, and this app uses ${network}.` : "That address answered, but not like a block explorer (an Esplora or mempool API)." };
    }
    const height = Number(await ask("/blocks/tip/height"));
    if (!Number.isInteger(height) || height <= 0) return { ok: false, problem: "It doesn't say how far the chain has got." };
    return { ok: true, height };
  } catch (e) {
    return { ok: false, problem: `It didn't answer: ${e?.name === "AbortError" ? "no reply in 10 seconds" : e?.message ?? e}. Check the address, and that your phone can reach it.` };
  }
}

/**
 * Put settings into effect for this network. Changes which explorer every
 * new question goes to, and which relays every list includes.
 */
export function applyAdvanced(settings, network) {
  const s = { ...NO_SETTINGS, ...(settings ?? {}) };
  const own = tidyExplorer(s.explorer);
  for (const k of Object.keys(BACKUP_EXPLORERS)) if (!(k in PUBLIC_BACKUPS)) delete BACKUP_EXPLORERS[k];
  Object.assign(BACKUP_EXPLORERS, PUBLIC_BACKUPS);
  EXPLORERS[network] = PUBLIC_EXPLORERS[network];
  if (own) {
    EXPLORERS[network] = own;
    if (s.onlyMine) delete BACKUP_EXPLORERS[own];
    else BACKUP_EXPLORERS[own] = PUBLIC_EXPLORERS[network];
  }
  setMyRelays((s.relays ?? []).map(tidyRelay).filter(Boolean));
  return { explorer: own, onlyMine: !!(own && s.onlyMine), relays: (s.relays ?? []).map(tidyRelay).filter(Boolean) };
}

/** The public explorer this app ships with for a network. */
export function publicExplorer(network) { return PUBLIC_EXPLORERS[network]; }
