// Reading everything a relay holds, not only its newest few hundred posts.
//
// A relay answers with its newest posts first, up to a limit of its own. So
// somebody posting enough junk under a proposal's label could push a member's
// real commitment out of the first answer. This keeps asking for older posts
// until the relay has none left. Pure: `ask` does the talking.

export const PAGE = 500;        // posts asked for at a time (a relay may give fewer)
export const MAX_PAGES = 40;    // answers from one relay in one reading
export const READ_BUDGET = 45000; // milliseconds on one relay in one reading

/**
 * Read back to `since`. `ask({ since, until, limit })` resolves to one answer's
 * events. `until` includes its own second, so that second is asked for again in
 * case the answer was cut off inside it, and stepped past once it brings
 * nothing new.
 *
 * Returns { events, complete }. `complete` is false when it stopped early: at
 * a limit above, when a later answer failed, when the relay ignored `until`,
 * or when one second held more posts than the relay gives at once. Only a
 * failure of the first answer is thrown.
 */
export async function readBack(ask, since, { limit = PAGE, maxPages = MAX_PAGES, budget = READ_BUDGET } = {}) {
  const byId = new Map();
  let saturated = false, biggest = 0, until, stale = 0;
  const done = (paged) => ({ events: [...byId.values()], complete: paged && !saturated });
  const started = Date.now();
  for (let page = 0; page < maxPages; page++) {
    if (Date.now() - started > budget) return done(false);
    let batch;
    try { batch = await ask({ since, ...(until === undefined ? {} : { until }), limit }); }
    catch (e) { if (page === 0) throw e; return done(false); }
    if (batch.length === 0) return done(true);
    let fresh = 0, oldest = Infinity;
    for (const e of batch) {
      if (!byId.has(e.id)) { byId.set(e.id, e); fresh++; }
      if (e.created_at < oldest) oldest = e.created_at;
    }
    // Nothing new, and as many as this relay has ever given at once: the whole
    // answer is one second, and it may hold more.
    if (fresh === 0 && batch.length >= biggest && batch.length > 1) saturated = true;
    if (batch.length > biggest) biggest = batch.length;
    stale = fresh === 0 ? stale + 1 : 0;
    if (stale === 2) return done(false);
    until = fresh === 0 ? oldest - 1 : oldest;
    if (until < since) return done(true);
  }
  return done(false);
}
