// The signed-in user's settings, kept on the server (`/me/settings`) so
// they follow the user to any browser: fetched when someone signs in,
// and saved as they change. Until they are in, and on servers without
// them, every setting has its default.

import { apiFetch, session } from "./session.svelte";

const BASE = "api/v1"; // relative: cfedit may be served under a path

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

/** Sets a setting for the signed-in user, here at once and on the server. */
function save(key: string, value: unknown) {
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

/** The map checks the user has turned off (checks.ts `CHECKS` ids). */
export function checksOff(): ReadonlySet<string> {
  const v = values["checks.off"];
  return new Set(
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [],
  );
}

/** Turns check `id` on or off for the signed-in user. */
export function setCheck(id: string, on: boolean) {
  const off = new Set(checksOff());
  if (on) off.delete(id);
  else off.add(id);
  save("checks.off", [...off].sort());
}
