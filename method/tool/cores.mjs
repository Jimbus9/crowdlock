// Working through signatures on every core of the computer. Each core runs this
// same file and the same checking functions as a phone; all that is shared out is
// which signatures each one looks at. No key ever goes to another core.

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { verifyMembership, isVerified, rememberVerified } from "../js/verify.mjs";
import { signedByOwners, checkCommitment } from "../../app/src/wallet/core.mjs";
import { chainFrom, partOf } from "./node.mjs";

const JOBS = {
  members: ({ questions }) => questions.map((q) => { try { return verifyMembership(q); } catch (e) { return { valid: false, reason: String(e?.message ?? e) }; } }),
  screen: ({ records, data, network }) => signedByOwners({ records, chain: chainFrom(data), network, time: Infinity, known: new Map() }),
  // One that throws is not a refusal: the answer isn't known, and that stops the co-signer.
  check: ({ records, data, network, ...rest }) => { const chain = chainFrom(data); return Promise.all(records.map(async (record) => { try { return await checkCommitment({ record, chain, network, ...rest }); } catch (e) { return { failed: String(e?.message ?? e) }; } })); },
};

/** Is this a core at work, rather than the tool itself? */
export const isCore = !isMainThread && workerData === "crowdlock-core";
if (isCore) parentPort.on("message", async ({ job, input }) => {
  try { parentPort.postMessage({ answer: await JOBS[job](input) }); } catch (e) { parentPort.postMessage({ error: String(e?.message ?? e) }); }
});

/** The cores: `spread(job, list, inputFor, size)` works through a list and gives the answers in order. */
export function startCores(file, count = Math.max(1, Math.min(16, availableParallelism() - 1))) {
  let workers = [];
  const run = (w, job, input) => new Promise((resolve, reject) => {
    const over = (f, x) => { w.off("message", got); w.off("error", failed); w.off("exit", left); f(x); };
    const got = (m) => over(m.error === undefined ? resolve : reject, m.error === undefined ? m.answer : new Error(m.error));
    const failed = (e) => over(reject, e), left = () => over(reject, new Error("part of the checking stopped unexpectedly"));
    w.on("message", got); w.on("error", failed); w.on("exit", left);
    w.postMessage({ job, input });
  });
  return {
    async spread(job, list, inputFor, size = 200, onProgress = (_n, _of) => {}) {
      if (!workers.length) workers = Array.from({ length: count }, () => new Worker(file, { workerData: "crowdlock-core" }));
      const out = new Array(list.length);
      let next = 0, done = 0;
      await Promise.all(workers.map(async (w) => {
        while (next < list.length) {
          const from = next; next += size;
          const part = list.slice(from, from + size), answers = await run(w, job, inputFor(part));
          if (answers.length !== part.length) throw new Error("part of the checking came back short");
          answers.forEach((a, i) => { out[from + i] = a; });
          done += part.length; onProgress(done, list.length);
        }
      }));
      return out;
    },
    stop: async () => { const w = workers; workers = []; await Promise.all(w.map((x) => x.terminate())); },
  };
}

/** Work out these signatures on every core and remember the answers, so that what asks next has them at once. */
export async function verifyAll(cores, questions, onProgress) {
  const left = questions.filter((q) => !isVerified(q));
  if (left.length < 200) return;
  const answers = await cores.spread("members", left, (part) => ({ questions: part }), 200, onProgress);
  rememberVerified(left.map((q, i) => ({ q, answer: answers[i] })));
}

/** readPile's `screen` and `check`, worked out on every core from what the node said (node.mjs). */
export function checksOnCores(cores, { data, network, crowdlock, proposal, destinations, onProgress }) {
  let checked = new Map();
  return {
    screen: async (records) => {
      // Records naming one lock are kept together, so its coins are looked up once.
      const order = records.map((r, i) => ({ r, i })).sort((a, b) => (a.r.lock.address < b.r.lock.address ? -1 : a.r.lock.address > b.r.lock.address ? 1 : 0));
      const sorted = await cores.spread("screen", order.map((x) => x.r), (part) => ({ records: part, data: partOf(data, part), network }), 200, (n, of) => onProgress?.("signatures", n, of));
      const answers = new Array(records.length);
      order.forEach((x, n) => { answers[x.i] = sorted[n]; });
      // The full check of each, before readPile asks for them one at a time.
      const good = new Map();
      for (const a of answers) if (a.ok) good.set(JSON.stringify(a.record), a.record);
      const verdicts = await cores.spread("check", [...good.values()], (part) => ({ records: part, data: partOf(data, part), network, crowdlock, proposal, destinations }), 200, (n, of) => onProgress?.("commitments", n, of));
      checked = new Map([...good.keys()].map((k, n) => [k, verdicts[n]]));
      return answers;
    },
    check: async (record) => {
      const v = checked.get(JSON.stringify(record));
      if (!v || v.failed) throw new Error(v?.failed ?? "it wasn't checked");
      return v;
    },
  };
}
