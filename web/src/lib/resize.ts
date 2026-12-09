// Resizing a panel by dragging the bar beside it, or with the keyboard
// while the bar has the focus. Shared by the file panel and the splitters
// in the editors.

/** Which way the panel grows: with the pointer (1) or against it (-1). */
export type Grow = 1 | -1;

/** `width` kept within `min` and `max`, in whole pixels. */
export function clampWidth(width: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(width, max)));
}

/**
 * Follows a drag that starts on `e`'s handle: `set` gets the width the
 * panel would have, from `from` as the drag began, each time the pointer
 * moves; `done` is called when the button is let go. Only the main button
 * drags; returns whether a drag started.
 */
export function dragWidth(
  e: PointerEvent,
  from: number,
  grow: Grow,
  set: (width: number) => void,
  done?: () => void,
): boolean {
  if (e.button !== 0) return false;
  e.preventDefault();
  const handle = e.currentTarget as HTMLElement;
  try {
    handle.setPointerCapture(e.pointerId);
  } catch {
    // Not a live pointer (synthetic events); the drag still works while
    // the pointer stays over the handle.
  }
  const startX = e.clientX;
  const move = (ev: PointerEvent) => set(from + grow * (ev.clientX - startX));
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
    done?.();
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
  return true;
}

/**
 * The width the arrow keys ask for (Shift for bigger steps), or `initial`
 * for Home; null for any other key.
 */
export function keyWidth(
  e: KeyboardEvent,
  width: number,
  initial: number,
  grow: Grow,
): number | null {
  const step = (e.shiftKey ? 64 : 16) * grow;
  if (e.key === "ArrowLeft") return width - step;
  if (e.key === "ArrowRight") return width + step;
  if (e.key === "Home") return initial;
  return null;
}
