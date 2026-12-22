// Does a lock run long enough to count? (spec/counting-rule.md, "The shortest
// lock that counts".) The app and the website both ask it here, so their
// totals agree.
//
// A Crowdlock offers a few fixed lengths, but anybody can make a lock by hand,
// for a week say, and post it. Counted, it would let somebody with a lot of
// bitcoin make the total jump and fall again within days. So a lock counts only
// if it was to stay shut for at least the shortest length on offer, less a
// month's allowance for the time coins take to be sent and to confirm.
//
// Measured from when its first bitcoin arrived, in a block. Not from now: a
// one-year lock counts in full until the day it opens. And not from the date on
// its record, which is said by whoever posted it.
//
// Every question is handed in: nothing here goes to the network itself.

import { lockIsGenuine, hrpFor } from "./lockrecord.mjs";

const YEAR = 365.25 * 86400;
/** How much shorter than the shortest length on offer a lock may run. */
export const ALLOWANCE = 30 * 86400;
// A remainder of a remainder of a remainder… followed back this many times.
const MOST_STEPS = 10;

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

/** The least time, in seconds, a lock must have been going to stay shut when its first bitcoin arrived. */
export function shortestRun(crowdlock) {
  const lengths = Array.isArray(crowdlock?.lock_lengths_years) ? crowdlock.lock_lengths_years.filter((y) => Number.isFinite(y) && y > 0) : [];
  if (!lengths.length || crowdlock?.network === "regtest") return 0;
  return Math.max(0, Math.min(...lengths) * YEAR - ALLOWANCE);
}

/**
 *   lock     a genuine lock of this Crowdlock (lockIsGenuine): not checked here
 *   context  { crowdlock, register, hrp, now, arrived, history }
 *              arrived  a time (seconds) by which bitcoin was already there, if
 *                       the caller knows one; it can save asking for the history
 *              history  async (address) => { txs, complete }, as readHistory gives
 *
 * True if it counts. Throws if the chain couldn't be read. A history too long
 * to read in full never disqualifies a lock: it can't be shown to be short, and
 * anybody can send payments to a lock's address.
 */
export async function runsLongEnough(lock, { crowdlock, register, hrp = hrpFor(crowdlock?.network), now = Math.floor(Date.now() / 1000), arrived = null, history }, steps = 0) {
  const least = shortestRun(crowdlock);
  if (least === 0) return true;
  const enough = (since) => Number.isFinite(since) && lock.locktime - since >= least;
  // Whatever is there arrived before now, so this much still to run is enough.
  if (enough(now) || enough(arrived ?? NaN)) return true;

  const { txs, complete } = await history(lock.address);
  const arrivals = (txs ?? []).filter((t) => t?.status?.confirmed && Number.isFinite(t.status.block_time)
    && (t.vout ?? []).some((o) => same(o?.scriptpubkey_address, lock.address)));
  if (arrivals.some((t) => enough(t.status.block_time))) return true;
  if (!complete) return true;
  if (!arrivals.length) throw new Error("the block explorer gave no payment to a lock that holds bitcoin");

  // What a purchase left over: part of a lock was committed, and the rest was
  // paid, before that lock's date, into another lock of the same owner's that
  // opens no earlier. That bitcoin never came unlocked, so the new lock counts
  // if the one it came from did.
  if (steps >= MOST_STEPS) return false;
  const locks = register?.locks ?? [];
  for (const t of arrivals) {
    const from = [];
    for (const v of t.vin ?? []) {
      const source = locks.find((l) => same(l.address, v?.prevout?.scriptpubkey_address));
      if (!source || same(source.address, lock.address) || !same(source.owner_pubkey, lock.owner_pubkey)
        || !(t.status.block_time < source.locktime) || !(source.locktime <= lock.locktime)
        || !lockIsGenuine(source, { crowdlock, register, hrp }).ok) { from.length = 0; break; }
      if (!from.includes(source)) from.push(source);
    }
    if (!from.length) continue;
    let all = true;
    for (const source of from) {
      // Judged as it stood when the money left it.
      if (!(await runsLongEnough(source, { crowdlock, register, hrp, now: t.status.block_time, history }, steps + 1))) { all = false; break; }
    }
    if (all) return true;
  }
  return false;
}
