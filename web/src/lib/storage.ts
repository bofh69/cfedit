// Settings kept in the browser's localStorage. Storage can be blocked
// (private windows, strict privacy settings, a full quota): reading then
// gives the default and writing quietly does nothing, so a setting is
// just not remembered.

/** The stored text under `key`, or null when there is none or no storage. */
export function loadString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key`, if the browser lets us. */
export function saveString(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; fine.
  }
}

/** The stored number under `key`, if it is at least `min`; else `fallback`. */
export function loadNumber(key: string, fallback: number, min = -Infinity) {
  const text = loadString(key);
  const n = text === null || text.trim() === "" ? NaN : Number(text);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

/** The stored value under `key` if it is one of `choices`; else `fallback`. */
export function loadChoice<T extends string>(
  key: string,
  choices: readonly T[],
  fallback: T,
): T {
  const text = loadString(key);
  return choices.includes(text as T) ? (text as T) : fallback;
}

/** A stored JSON list of strings; anything else in it is left out. */
export function loadStringList(key: string): string[] {
  try {
    const v: unknown = JSON.parse(loadString(key) ?? "[]");
    return Array.isArray(v)
      ? v.filter((a): a is string => typeof a === "string")
      : [];
  } catch {
    return [];
  }
}

/** Keeps a list of strings under `key`, as JSON. */
export function saveStringList(key: string, list: readonly string[]): void {
  saveString(key, JSON.stringify(list));
}
