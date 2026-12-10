// How many problems administrators should look at (failed commits and
// pushes, failing fetches), shown beside "Administration". Read when an
// administrator signs in, every few minutes, when the window comes to the
// front, and after anything that may change it.

import { getProblems, type Problems } from "./admin";
import { session } from "./session.svelte";

const EVERY_MS = 5 * 60 * 1000;

export const problems = $state<{ latest: Problems | null }>({ latest: null });

/** Reads the problems again (administrators only). */
export async function refreshProblems(): Promise<void> {
  if (!session.me?.is_admin) {
    problems.latest = null;
    return;
  }
  try {
    problems.latest = await getProblems();
  } catch {
    // Not now: the next time.
  }
}

/** Keeps the count fresh while mounted; returns the cleanup. */
export function watchProblems(): () => void {
  void refreshProblems();
  const timer = setInterval(() => void refreshProblems(), EVERY_MS);
  const onfocus = () => void refreshProblems();
  window.addEventListener("focus", onfocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", onfocus);
  };
}
