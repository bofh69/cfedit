// Animated faces on the map, played as the Crossfire server plays them
// (`animate_object` in common/anim.cpp, and `process_events` and
// `process_object` in the server): an object with an animation that acts
// (its `speed` is not 0) shows its next frame every `anim_speed` ticks, or
// each time it acts when `anim_speed` is 0, if it `is_animated`. Objects
// with `client_anim_sync` or `client_anim_random` are played by the client
// every `anim_speed` ticks, acting or not; the random ones start at a
// random frame. An animation with facings has a run of frames for each
// direction the object can face.

import type { ArchIndex, FaceIndex, ObjectView } from "./api";

/** How long a server tick is, in milliseconds. */
export const TICK = 120;

/** Below this the server does not process an object at all. */
const MIN_ACTIVE_SPEED = 0.00001;

export interface Animated {
  /** The frames for the object's direction, in order. */
  frames: string[];
  /** Ticks per frame. */
  ticks: number;
  /** The frame it starts at. */
  phase: number;
}

function own(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1];
}

/** The number a C `atoi` reads at the start of `v` (`1.0` is 1). */
function atoi(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const m = /^\s*([-+]?\d+)/.exec(v);
  return m ? Number(m[1]) : 0;
}

/** The first frame of each facing: `NUM_ANIMATIONS / NUM_FACINGS` frames
 * from `base`, as `animate_object` picks them. */
function facingRun(
  count: number,
  facings: number,
  dir: number,
): [number, number] {
  const run = Math.floor(count / facings);
  if (facings === 2) return [dir < 5 ? 0 : Math.floor(count / 2), run];
  if (facings === 4)
    return [dir === 0 ? 0 : Math.floor((dir - 1) / 2) * run, run];
  if (facings === 8) return [dir === 0 ? 0 : (dir - 1) * run, run];
  return [0, run];
}

/** A small number from where an object is, for a random first frame that
 * stays the same from one redraw to the next. */
function spread(o: ObjectView, n: number): number {
  let h = (o.x * 73856093) ^ (o.y * 19349663) ^ (o.arch.length * 83492791);
  for (const c of o.arch) h = (h * 31 + c.charCodeAt(0)) | 0;
  return ((h % n) + n) % n;
}

/**
 * How an object is animated, or `null` when it does not move: no
 * animation, one of a single frame, or one the server does not play
 * (the object does not act, or `is_animated 0`). Those show their own
 * face, as the game shows them until something sets them going (a door
 * stays closed until it opens). Objects built of parts with faces of
 * their own are not animated.
 */
export function animationOf(
  o: ObjectView,
  index: ArchIndex,
  faces: FaceIndex,
): Animated | null {
  const arch = index.arches[o.arch];
  if (arch?.parts) return null;
  const ownAnim = own(o, "animation")?.trim();
  if (ownAnim === "NONE") return null;
  const name = ownAnim || arch?.animation;
  const info = name ? faces.animations[name] : undefined;
  if (!info || info.frames.length === 0) return null;
  const t = arch?.anim ?? {};
  const facings = Math.max(1, info.facings || 1);
  const dir = atoi(own(o, "direction")) ?? t.direction ?? 0;
  const [base, run] = facingRun(info.frames.length, facings, dir);
  const frames = info.frames.slice(base, base + Math.max(1, run));
  if (frames.length < 2) return null;

  const flag = (key: string, fallback: boolean | undefined) => {
    const v = atoi(own(o, key));
    return v === undefined ? fallback === true : v !== 0;
  };
  const animSpeed = (atoi(own(o, "anim_speed")) ?? t.anim_speed ?? 0) & 0xff;
  const clientSync = flag("client_anim_sync", t.client_sync);
  const clientRandom = flag("client_anim_random", t.client_random);
  // An object's own `animation` sets the flag, as in the server's loader.
  const animated = flag("is_animated", ownAnim ? true : t.animated);
  const speed = Math.abs(Number(own(o, "speed") ?? t.speed ?? 0) || 0);

  let ticks: number | null = null;
  if (clientSync || clientRandom) ticks = Math.max(1, animSpeed);
  else if (speed > MIN_ACTIVE_SPEED) {
    if (animSpeed > 0) ticks = animSpeed;
    // Acted on at most once a tick.
    else if (animated) ticks = Math.max(1, 1 / speed);
  }
  if (ticks === null) return null;
  const phase = clientRandom ? spread(o, frames.length) : 0;
  return { frames, ticks, phase };
}

/** The frame an animation shows at server tick `tick`. */
export function frameAt(a: Animated, tick: number): string {
  const n = a.frames.length;
  const step = Math.floor(tick / a.ticks);
  return a.frames[(a.phase + step) % n]!;
}
