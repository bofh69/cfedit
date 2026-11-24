// Solves content-type fill problems in a Web Worker, so the editor stays
// responsive while it runs.
import { solve, type Outcome, type Problem } from "./wfc";

let worker: Worker | null = null;
let next = 0;
const waiting = new Map<
  number,
  { resolve: (o: Outcome) => void; reject: (e: Error) => void }
>();

function start(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined") return null;
  worker = new Worker(new URL("./wfc.worker.ts", import.meta.url), {
    type: "module",
  });
  worker.onmessage = (e: MessageEvent<{ id: number; outcome: Outcome }>) => {
    waiting.get(e.data.id)?.resolve(e.data.outcome);
    waiting.delete(e.data.id);
  };
  worker.onerror = (e) => {
    // The worker is gone: fail everything waiting, start afresh next time.
    for (const w of waiting.values())
      w.reject(new Error(e.message || "the solver failed"));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function solveInWorker(
  problem: Problem,
  seed: number,
): Promise<Outcome> {
  const w = start();
  if (!w) return Promise.resolve(solve(problem, seed));
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, problem, seed });
  });
}
