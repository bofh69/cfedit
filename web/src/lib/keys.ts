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

/**
 * A Svelte action for a list of buttons (or links): Up and Down (and Left
 * and Right with `grid`) move focus between the items matching `items`,
 * Home and End go to the first and last. Tab still goes through them too.
 */
export function listKeys(
  node: HTMLElement,
  opts: { items?: string; grid?: boolean } = {},
) {
  const onkeydown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (inField(e)) return;
    const els = [
      ...node.querySelectorAll<HTMLElement>(opts.items ?? "button, a[href]"),
    ].filter((el) => !(el as HTMLButtonElement).disabled);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    let j: number;
    if (opts.grid && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      // The item straight above or below: the nearest one in that row.
      const r = els[i]!.getBoundingClientRect();
      const down = e.key === "ArrowDown";
      let best = -1;
      let bestScore = Infinity;
      els.forEach((el, k) => {
        const b = el.getBoundingClientRect();
        const dy = down ? b.top - r.bottom : r.top - b.bottom;
        if (dy < -1) return;
        const score = dy * 1000 + Math.abs(b.left - r.left);
        if (score < bestScore) {
          bestScore = score;
          best = k;
        }
      });
      j = best < 0 ? i : best;
    } else {
      const back = opts.grid ? "ArrowLeft" : "ArrowUp";
      const fwd = opts.grid ? "ArrowRight" : "ArrowDown";
      if (e.key === back) j = i - 1;
      else if (e.key === fwd) j = i + 1;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = els.length - 1;
      else return;
    }
    // At either end the key stays here, rather than moving the map.
    e.preventDefault();
    e.stopPropagation();
    els[Math.max(0, Math.min(els.length - 1, j))]!.focus();
  };
  node.addEventListener("keydown", onkeydown);
  return {
    destroy: () => node.removeEventListener("keydown", onkeydown),
  };
}

/**
 * A Svelte action for a form shown in place (an edit form below a table):
 * focuses its first field when shown, and when it goes, gives focus back
 * to what had it (the Edit button), or to the element `back` finds.
 */
export function takeFocus(node: HTMLElement, back?: string) {
  const before = document.activeElement;
  node
    .querySelector<HTMLElement>(
      "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)",
    )
    ?.focus();
  return {
    destroy() {
      // Once the page has been redrawn without the form.
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        if (before instanceof HTMLElement && before.isConnected) before.focus();
        else if (back) document.querySelector<HTMLElement>(back)?.focus();
      });
    },
  };
}

/**
 * A Svelte action for a list with remove buttons (matching `buttons`):
 * when one removes its row, focus goes to the remove button now in its
 * place (or the last one), or else to the list's first field, instead of
 * being lost.
 */
export function keepFocus(node: HTMLElement, buttons: string) {
  const onclick = (e: Event) => {
    const hit = (e.target as Element | null)?.closest(buttons);
    if (!hit || !node.contains(hit)) return;
    const i = [...node.querySelectorAll(buttons)].indexOf(hit);
    setTimeout(() => {
      if (hit.isConnected || document.activeElement !== document.body) return;
      const els = [...node.querySelectorAll<HTMLElement>(buttons)];
      const next =
        els[Math.min(i, els.length - 1)] ??
        node.querySelector<HTMLElement>("input, select, button");
      next?.focus();
    });
  };
  node.addEventListener("click", onclick, true);
  return { destroy: () => node.removeEventListener("click", onclick, true) };
}
