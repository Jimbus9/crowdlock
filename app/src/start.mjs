// Starting a new Crowdlock: its file, built from what the founder typed and
// checked by the same code that checks every other Crowdlock before anything is
// signed. Pure: no network, no keys. The app then signs the file with the
// co-signer key and posts it to relays (src/screens/founders.tsx); it needs no
// website and no account.
//
// One on test bitcoin gets a heading saying so on its declaration, so its
// fingerprint, and every signature on it, can never be mistaken for a real one.

import { canonicalise, declarationHash, checkCrowdlock } from "../../method/js/crowdlock.mjs";
import { isPublicKey, keyFromXpub } from "./wallet/core.mjs";

/** The one line every declaration started in the app must keep, word for word. */
export const NO_RETURNS =
  "Nobody who signs this, locks money for it or commits money to it will receive anything financial in return, ever: no payout, no dividend, no interest and no share of any profit. Money goes in; nothing financial comes out.";

export const DEFAULT_RELAYS = ["wss://relay.ditto.pub", "wss://nos.lol", "wss://nostr.data.haus", "wss://purplerelay.com", "wss://relay.primal.net"];
export const DEFAULT_SPARES = ["wss://no.str.cr", "wss://nostr.mom"];

const TEST_LENGTHS = [1 / 8766, 1 / 365.25, 1];   // an hour, a day, a year
const REAL_LENGTHS = [1, 3];

/** A skeleton declaration with the no-returns line already in it. */
export function declarationSkeleton(title = "OUR DECLARATION") {
  return [
    title.toUpperCase(),
    "",
    "What we are raising money for, and why:",
    "",
    "[Write it here, in plain words. Say what the money will buy, who will hold it, and what happens if it never gets bought.]",
    "",
    "WHAT SUPPORTERS GET BACK",
    "",
    NO_RETURNS,
    "",
    "Nobody holds anybody else's money. Each person's money stays in a wallet only they control, locked until a date they choose, and nothing can move it without their own signature.",
    "",
  ].join("\n");
}


/**
 * A new Crowdlock's file.
 *
 *   name, about          what the founder typed
 *   title                the declaration's title (no brackets — it goes in the signed statement)
 *   declarationText      the declaration; must keep NO_RETURNS word for word
 *   network              "mainnet" or "testnet4"
 *   minimumSats          the smallest lock that counts (real bitcoin; 10,000 on test)
 *   waitDays             how long a destination must be public before a proposal may name it (real bitcoin; none on test)
 *   gatherDays           the longest a proposal may gather (28 recommended)
 *   settleDays           the longest settling may take after that (14 recommended)
 *   cosignerPubkey       its co-signer's public key, or that key's xpub
 *
 * Returns { ok: false, problems } or { ok: true, file, declarationText }.
 */
export function buildCrowdlock({ name, about, title, declarationText, network, minimumSats, cosignerPubkey, waitDays = 7, gatherDays = 28, settleDays = 14 }) {
  // An xpub is kept beside the key it stands for, so hardware wallets can lock with it.
  const fromXpub = keyFromXpub(cosignerPubkey), cosigner = fromXpub ?? cosignerPubkey;
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  name = String(name ?? "").trim();
  about = String(about ?? "").trim();
  title = String(title ?? "").trim();
  let text = canonicalise(String(declarationText ?? ""));
  const real = network === "mainnet";

  need(name.length >= 3 && name.length <= 80, "Give it a name of 3 to 80 characters.");
  need(about.length >= 10 && about.length <= 300, "Say in a sentence what it is for (10 to 300 characters).");
  need(title.length >= 3 && title.length <= 80, "Give the declaration a title of 3 to 80 characters.");
  need(!/[()\n]/.test(title), "The declaration's title can't contain brackets — it goes inside what members sign.");
  need(text.includes(NO_RETURNS), "The line about returns has been changed. Put it back as it was: it's what makes this a Crowdlock.");
  need(!text.includes("[Write it here"), "Replace the [Write it here…] part with what you're raising money for.");
  need(text.length <= 20000, "The declaration is too long — keep it under 20,000 characters.");
  need(real || network === "testnet4", "Choose real or test bitcoin.");
  need(isPublicKey(cosigner), "Paste the co-signer's public key: 66 characters, starting 02 or 03, copied whole.");
  if (real) {
    need(Number.isInteger(minimumSats) && minimumSats >= 10000, "Set a minimum of at least 0.0001 BTC.");
    need(Number.isInteger(waitDays) && waitDays >= 1 && waitDays <= 365, "Set the waiting period for a new destination as a whole number of days, at least 1 (we recommend 7).");
  }
  need(Number.isInteger(gatherDays) && gatherDays >= 1 && gatherDays <= 365, "Set the longest a proposal may gather as a whole number of days, at least 1 (we recommend 28).");
  need(Number.isInteger(settleDays) && settleDays >= 1 && settleDays <= 365, "Set the longest settling may take as a whole number of days, at least 1 (we recommend 14).");
  if (problems.length) return { ok: false, problems };

  if (!real) text = canonicalise(`TEST ONLY. For practice. Test bitcoin has no value, and signing this commits you to nothing.\n\n${text}`);
  const file = {
    format: 1,
    name: real ? name : `${name} — TEST`,
    about: real ? about : `${/[.!?…。！？][)\]"'”’»]*$/.test(about) ? about : `${about}.`} On Bitcoin's test network, for practising with test money.`,
    disclaimer: real ? "Nobody receives anything financial in return, ever. This is not an investment." : "TEST ONLY. Test bitcoin has no value.",
    declaration: { title: real ? title : `${title} — test`, version: 1, file: "declaration.txt", sha256: declarationHash(text) },
    network,
    unit: "BTC",
    lock_lengths_years: real ? REAL_LENGTHS : TEST_LENGTHS,
    minimum_counted_lock_sats: real ? minimumSats : 10000,
    cosigner_keys: [cosigner],
    ...(fromXpub ? { cosigner_xpubs: [String(cosignerPubkey).trim()] } : {}),
    gathering_window_max_days: gatherDays,
    settlement_window_max_days: settleDays,
    destination_wait_days: real ? waitDays : 0,
    max_commitment_fee: 0.02, // 2%: at 1%, small commitments fail when the network is busy (James, 21 December 2026)
    relays: DEFAULT_RELAYS,
    spare_relays: DEFAULT_SPARES,
  };
  // It passes exactly the checks applied to anybody's, before anything is signed.
  const r = checkCrowdlock(file, { declarationText: text });
  return r.ok ? { ok: true, file, declarationText: text } : { ok: false, problems: r.problems };
}
