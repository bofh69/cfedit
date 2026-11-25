// Deciding who a key press belongs to: a field being typed in keeps its
// own keys (Ctrl+Z undoes typing, arrows move the cursor); a checkbox or
// a button does not, so shortcuts keep working after one is used.

const OWN_KEYS = new Set([
  "text",
  "search",
  "number",
  "email",
  "url",
  "tel",
  "password",
  "range",
  "date",
  "time",
]);

/** Whether the key event's target is a field that uses keys itself. */
export function inField(e: Event): boolean {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)
    return true;
  return t instanceof HTMLInputElement && OWN_KEYS.has(t.type);
}

/** Whether the event comes from inside an open dialog. */
export function inDialog(e: Event): boolean {
  return e.target instanceof Element && e.target.closest("dialog") !== null;
}
