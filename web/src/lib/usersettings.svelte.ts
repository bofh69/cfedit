// The signed-in user's settings, kept on the server (`/me/settings`) so
// they follow the user to any browser: fetched when someone signs in,
// and saved as they change. Until they are in, and on servers without
// them, every setting has its default.

import { CHECKS } from "./checks";
import { readKeymap, type Keymap } from "./keymap";
import { apiFetch, session } from "./session.svelte";

const BASE = "api/v1"; // relative: CF Creator may be served under a path

let values = $state.raw<Record<string, unknown>>({});
/** Whose settings `values` are, or are being fetched for. */
let owner: number | null = null;
/** Saves run one after another, so the last change wins. */
let saving: Promise<unknown> = Promise.resolve();

async function load(id: number) {
  try {
    const res = await apiFetch(`${BASE}/me/settings`);
    // Older servers keep no settings: the defaults stay.
    if (res.ok && owner === id)
      values = (await res.json()) as Record<string, unknown>;
  } catch {
    // Unreachable: the defaults stay.
  }
}

$effect.root(() => {
  $effect(() => {
    const id = session.me?.id ?? null;
    if (id === owner) return;
    owner = id;
    values = {};
    if (id !== null) void load(id);
  });
});

/** The signed-in user's setting `key`, as stored (undefined when unset). */
export function setting(key: string): unknown {
  return values[key];
}

/** Sets a setting for the signed-in user, here at once and on the server. */
export function save(key: string, value: unknown) {
  values = { ...values, [key]: value };
  const body = JSON.stringify(value);
  saving = saving.then(() =>
    apiFetch(`${BASE}/me/settings/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    }).catch(() => {
      // Kept for this visit only.
    }),
  );
}

/** The ids in setting `key`, a list of strings. */
function ids(key: string): Set<string> {
  const v = values[key];
  return new Set(
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [],
  );
}

/**
 * Whether map check `id` runs for the signed-in user: as they chose, else
 * as the check comes (`off` in CHECKS). Choices are kept as the checks
 * turned off that are on by default (`checks.off`), and those turned on
 * that are off by default (`checks.on`).
 */
export function checkOn(id: string): boolean {
  const c = CHECKS.find((c) => c.id === id);
  return c && "off" in c
    ? ids("checks.on").has(id)
    : !ids("checks.off").has(id);
}

/** The map checks that do not run for the signed-in user. */
export function checksOff(): ReadonlySet<string> {
  return new Set(CHECKS.map((c) => c.id).filter((id) => !checkOn(id)));
}

/** Turns check `id` on or off for the signed-in user. */
export function setCheck(id: string, on: boolean) {
  const c = CHECKS.find((c) => c.id === id);
  const key = c && "off" in c ? "checks.on" : "checks.off";
  const set = ids(key);
  if (on === (key === "checks.on")) set.add(id);
  else set.delete(id);
  save(key, [...set].sort());
}

/** The signed-in user's own keys for the map editor (keymap.ts). */
export function mapKeymap(): Keymap {
  return readKeymap(values["keys.map"]);
}

/** Sets the signed-in user's own keys for the map editor. */
export function setMapKeymap(keys: Keymap) {
  save("keys.map", keys);
}
