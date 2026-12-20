// Which money this build uses, and where it reads the chain.
//
// One codebase builds two apps: "Crowdlock" (real bitcoin) and "Crowdlock
// Test" (testnet4: free test money, the same rules). Each is labelled on every
// screen, and each only ever opens Crowdlocks on its own network.
// @ts-ignore — plain module shared with the chain tests
import { esploraChain, EXPLORERS, BACKUP_EXPLORERS } from "./wallet/esplora.mjs";
// @ts-ignore — plain module
import { STARTING_LIST } from "./build.mjs";

// The real-bitcoin build sets EXPO_PUBLIC_NETWORK=mainnet when it is built (see
// .github/workflows/app-mainnet.yml); every other build is the test app.
export const NETWORK: "testnet4" | "mainnet" = process.env.EXPO_PUBLIC_NETWORK === "mainnet" ? "mainnet" : "testnet4";
export const IS_TEST_MONEY = NETWORK !== "mainnet";
// Test coins are free, and testnet4's blocks are bursty: at 1 sat/vB a send can
// wait hours. Real bitcoin follows the network's own estimate.
// A second explorer to fall back on when the first doesn't answer, on both
// networks. Both can be changed under More → Advanced (src/advanced.mjs), so
// the chain is rebuilt when they are.
const MIN_FEE = IS_TEST_MONEY ? 5 : 1;
const buildChain = () => { const api = EXPLORERS[NETWORK]; return esploraChain(api, undefined, undefined, { minFee: MIN_FEE, backup: BACKUP_EXPLORERS[api] ?? "" }); };
let current: any = buildChain();
/** Call after the explorers change, so every screen asks the new one. */
export function rebuildChain() { current = buildChain(); }
export const chain: any = new Proxy({}, { get: (_t, k) => { const v = current[k]; return typeof v === "function" ? v.bind(current) : v; } });
export const EXPLORER_WEB = NETWORK === "mainnet" ? "https://mempool.space" : "https://mempool.space/testnet4";
/** The explorer the app asks now, and its backup if it has one. */
export function explorersNow(): { first: string; backup: string | null } {
  const api: string = EXPLORERS[NETWORK];
  return { first: api, backup: BACKUP_EXPLORERS[api] ?? null };
}

// What "Check the connection" asks (see ./connection.mjs): the block
// explorer, its backup where there is one, and the site the first Crowdlock on
// the starting list is read from, which shows whether the phone is online at all.
const host = (url: string) => url.replace(/^https?:\/\//, "").split("/")[0];
export function connectionTargets(): { name: string; url: string; explorer?: boolean }[] {
  const { first, backup } = explorersNow();
  return [
    { name: host(first), url: `${first}/blocks/tip/height`, explorer: true },
    ...(backup ? [{ name: host(backup), url: `${backup}/blocks/tip/height`, explorer: true }] : []),
    { name: host(STARTING_LIST[0]), url: STARTING_LIST[0] },
  ];
}
