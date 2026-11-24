// Runs the content-type fill solver off the main thread.
import { solve, type Problem } from "./wfc";

self.onmessage = (
  e: MessageEvent<{ id: number; problem: Problem; seed: number }>,
) => {
  const { id, problem, seed } = e.data;
  self.postMessage({ id, outcome: solve(problem, seed) });
};
