// Deciding who a key press belongs to: a field being typed in keeps its
// own keys (Ctrl+Z undoes typing, arrows move the cursor); a checkbox or
// a button does not, so shortcuts keep working after one is used.

import type { Attachment } from "svelte/attachments";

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

/**
 * Whether a button, a link or a checkbox has the focus: they use only
 * Enter and Space, so the map's letter and +/- keys still work there,
 * as they do after clicking a tool's button.
 */
export function onButton(e: Event): boolean {
  const t = e.target;
  return (
    t instanceof HTMLButtonElement ||
    t instanceof HTMLAnchorElement ||
    (t instanceof HTMLInputElement &&
      (t.type === "checkbox" || t.type === "radio"))
  );
}

/** Whether the event comes from inside an open dialog. */
export function inDialog(e: Event): boolean {
  return e.target instanceof Element && e.target.closest("dialog") !== null;
}

/** What a row's remove button is called: Remove…, Delete…, ✕ or ×. */
const REMOVE = /^(remove|delete)\b|^[✕×]$/i;

/**
 * Delete on an item of a list or table row: presses the
 * row's remove button, if it has one. True when it did.
 */
function removeRow(e: KeyboardEvent, node: HTMLElement): boolean {
  if (e.key !== "Delete") return false;
  const row = (document.activeElement as HTMLElement | null)?.closest("tr, li");
  if (!row || !node.contains(row)) return false;
  const button = [...row.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) =>
      !b.disabled &&
      b.closest("tr, li") === row &&
      REMOVE.test((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()),
  );
  if (!button) return false;
  e.preventDefault();
  e.stopPropagation();
  button.click();
  return true;
}

/** The controls of a table row that the arrow keys move between. */
const CONTROLS =
  "a[href], button:not(:disabled), input[type=checkbox]:not(:disabled), select:not(:disabled), input:not([type=hidden]):not(:disabled), textarea:not(:disabled)";

/**
 * A Svelte attachment for a table with links, buttons or fields in its rows:
 * from a link, button or checkbox, Up and Down go to the same column of
 * the row above or below (or its nearest control), Left and Right along
 * the row, Home and End to the first and last row; Delete presses the
 * row's Remove or Delete button. Keys in text fields stay theirs.
 */
export function tableKeys(node: HTMLElement) {
  const onkeydown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (inField(e) || inDialog(e)) return;
    const t = e.target;
    if (!(t instanceof HTMLElement) || !t.matches(CONTROLS)) return;
    if (t instanceof HTMLInputElement && t.type !== "checkbox") return;
    if (removeRow(e, node)) return;
    const row = t.closest("tr");
    if (!row || !node.contains(row)) return;
    const rows = [...node.querySelectorAll<HTMLTableRowElement>("tr")].filter(
      (r) => r.closest("table") === row.closest("table") && controls(r).length,
    );
    const here = controls(row);
    const col = here.indexOf(t);
    const i = rows.indexOf(row);
    let to: HTMLElement | undefined;
    const sameColumn = (r: HTMLTableRowElement | undefined) => {
      if (!r) return undefined;
      const c = controls(r);
      return c[Math.min(col, c.length - 1)];
    };
    if (e.key === "ArrowLeft") to = here[col - 1];
    else if (e.key === "ArrowRight") to = here[col + 1];
    else if (e.key === "ArrowUp") to = sameColumn(rows[i - 1]);
    else if (e.key === "ArrowDown") to = sameColumn(rows[i + 1]);
    else if (e.key === "Home") to = sameColumn(rows[0]);
    else if (e.key === "End") to = sameColumn(rows.at(-1));
    else return;
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
  };
  const controls = (r: HTMLTableRowElement) =>
    [...r.querySelectorAll<HTMLElement>(CONTROLS)].filter(
      (el) => el.closest("tr") === r && el.offsetParent !== null,
    );
  node.addEventListener("keydown", onkeydown);
  return () => node.removeEventListener("keydown", onkeydown);
}

/**
 * A Svelte attachment for a list of buttons (or links): Up and Down (and Left
 * and Right with `grid`) move focus between the items matching `items`,
 * Home and End go to the first and last; Delete presses the item's Remove
 * button, if its row has one. Tab still goes through them too.
 */
export function listKeys(
  opts: { items?: string; grid?: boolean } = {},
): Attachment<HTMLElement> {
  return (node) => {
    const onkeydown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (inField(e)) return;
      const els = [
        ...node.querySelectorAll<HTMLElement>(opts.items ?? "button, a[href]"),
      ].filter((el) => !(el as HTMLButtonElement).disabled);
      const i = els.indexOf(document.activeElement as HTMLElement);
      if (i < 0) return;
      if (removeRow(e, node)) return;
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
    return () => node.removeEventListener("keydown", onkeydown);
  };
}

/**
 * A Svelte attachment for a form shown in place (an edit form below a table):
 * focuses its first field when shown, and when it goes, gives focus back
 * to what had it (the Edit button), or to the element `back` finds.
 */
export function takeFocus(back?: string): Attachment<HTMLElement> {
  return (node) => {
    const before = document.activeElement;
    node
      .querySelector<HTMLElement>(
        "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)",
      )
      ?.focus();
    return () => {
      // Once the page has been redrawn without the form.
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        if (before instanceof HTMLElement && before.isConnected) before.focus();
        else if (back) shownElement(back)?.focus();
      });
    };
  };
}

/**
 * A Svelte attachment for a list with remove buttons (matching `buttons`):
 * when one removes its row, focus goes to the remove button now in its
 * place (or the last one), or else to the list's first field, instead of
 * being lost.
 */
export function keepFocus(buttons: string): Attachment<HTMLElement> {
  return (node) => {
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
    return () => node.removeEventListener("click", onclick, true);
  };
}

/** The keys that step through a closed dropdown's choices. */
const STEP_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/**
 * A Svelte attachment for a dropdown whose change edits something: stepping
 * through it with the arrow keys (or typing letters) while it is closed
 * only shows the choice; the change goes through on Enter or when focus
 * leaves, and Escape puts back the one before. A choice made with the
 * mouse, or in the open list, goes through at once.
 */
export function settle(node: HTMLSelectElement) {
  /** The value last let through. */
  let settled = node.value;
  let byKey = false;
  let pending = false;
  let passing = false;

  const pass = () => {
    if (!pending) return;
    pending = false;
    if (node.value === settled) return;
    settled = node.value;
    passing = true;
    node.dispatchEvent(new Event("change", { bubbles: true }));
    passing = false;
  };
  const onchange = (e: Event) => {
    if (passing) return;
    if (byKey) {
      // Held back, until Enter or blur.
      e.stopImmediatePropagation();
      pending = true;
      return;
    }
    settled = node.value;
  };
  const onkeydown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && pending) {
      e.preventDefault();
      pass();
    } else if (e.key === "Escape" && pending) {
      e.preventDefault();
      e.stopPropagation();
      pending = false;
      node.value = settled;
    }
    byKey =
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (STEP_KEYS.has(e.key) || e.key.length === 1);
  };
  const onpointer = () => {
    byKey = false;
  };
  const onfocus = () => {
    settled = node.value;
  };
  node.addEventListener("change", onchange, true);
  node.addEventListener("keydown", onkeydown);
  node.addEventListener("pointerdown", onpointer);
  node.addEventListener("focus", onfocus);
  node.addEventListener("blur", pass);
  return () => {
    node.removeEventListener("change", onchange, true);
    node.removeEventListener("keydown", onkeydown);
    node.removeEventListener("pointerdown", onpointer);
    node.removeEventListener("focus", onfocus);
    node.removeEventListener("blur", pass);
  };
}

/**
 * The first element matching `selector` that is not in a hidden part of
 * the page, such as a tab that is not in front: the same editor can be
 * open in several tabs.
 */
export function shownElement<T extends HTMLElement = HTMLElement>(
  selector: string,
): T | null {
  for (const el of document.querySelectorAll<T>(selector))
    if (!el.closest("[hidden]")) return el;
  return null;
}
