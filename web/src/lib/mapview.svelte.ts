// Hands the part of a map in view from one map view to another, so a
// map opened from another (a copy's "View git version") shows the same
// part of it.

/** Where a map view is scrolled to: the tile (fractional) at its top
 * left corner. */
export interface ViewSpot {
  tx: number;
  ty: number;
}

export interface Live {
  path: () => string | undefined;
  active: () => boolean;
  spot: () => ViewSpot | null;
}

const live = new Set<Live>();

/** How long a hand-off waits for the view to show. */
export const HANDOFF_MS = 5000;

/** For a map view: registers it while it is shown; returns the cleanup. */
export function liveView(v: Live): () => void {
  live.add(v);
  return () => live.delete(v);
}

/**
 * The views of `path` shown in the next few seconds, other than `from`,
 * scroll to `spot` (once each: the view shown first may be replaced as
 * its file loads).
 */
export const handoff = $state<{
  v: (ViewSpot & { path: string; from: Live; at: number }) | null;
}>({
  v: null,
});

/** Makes the next view of map `to` show the part of it that the view of
 * map `from` in front shows now. */
export function keepView(from: string, to: string) {
  for (const v of live) {
    if (v.path() !== from || !v.active()) continue;
    const spot = v.spot();
    if (spot) handoff.v = { path: to, from: v, at: Date.now(), ...spot };
    return;
  }
}
