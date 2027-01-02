// The panes round the editor: the file panel on the left, and the right
// and bottom panes, whose tabs the view in front fills. A view puts a tab
// in a pane with <PaneTab>; its content is moved into the pane, and is
// shown while the view's tab is in front and that pane tab is chosen.
//
// Each pane can be shrunk to its grip (double-click the grip, or Enter on
// it) and back; which tab each pane shows is kept by name, so the same
// tab stays chosen going from one map to another.

import type { IconName } from "./icons";
import type { Tone } from "./IconButton.svelte";
import { loadString, saveString } from "./storage";

export type Side = "left" | "right" | "bottom";
export type TabbedSide = "right" | "bottom";

export interface PaneEntry {
  uid: number;
  side: TabbedSide;
  /** The tab's name, the same in every view that has it. */
  id: string;
  label: string;
  icon?: IconName;
  /** The icon's colour, and what it means (for the tooltip). */
  tone?: Tone;
  hint?: string;
  /** Where the tab goes among the others: lower first. */
  order: number;
  /** Whether the view the tab belongs to is on screen. */
  visible: () => boolean;
}

const SIDES: Side[] = ["left", "right", "bottom"];

class Panes {
  // Raw: an entry's getters read the view's props as they change.
  entries = $state.raw<PaneEntry[]>([]);
  /** The tab chosen in each pane, by name. */
  chosen = $state<Record<TabbedSide, string>>({
    // The tile's objects, until another tab is chosen.
    right: loadString("crossfire-creator.pane.right.tab") ?? "tile",
    bottom: loadString("crossfire-creator.pane.bottom.tab") ?? "",
  });
  /** Shrunk to the grip. */
  collapsed = $state<Record<Side, boolean>>(
    Object.fromEntries(
      SIDES.map((s) => [
        s,
        loadString(`crossfire-creator.pane.${s}.collapsed`) === "1",
      ]),
    ) as Record<Side, boolean>,
  );
  /** Where each pane's tabs put their content. */
  targets = $state<Record<TabbedSide, HTMLElement | null>>({
    right: null,
    bottom: null,
  });
  #uid = 0;

  add(e: Omit<PaneEntry, "uid">): number {
    const uid = ++this.#uid;
    this.entries = [...this.entries, Object.assign(e, { uid })];
    return uid;
  }

  remove(uid: number) {
    this.entries = this.entries.filter((e) => e.uid !== uid);
  }

  /** The tabs the pane shows now, in order. */
  shown(side: TabbedSide): PaneEntry[] {
    return this.entries
      .filter((e) => e.side === side && e.visible())
      .sort((a, b) => a.order - b.order);
  }

  /** The tab in front in the pane: the chosen one, else the first. */
  current(side: TabbedSide): PaneEntry | undefined {
    const list = this.shown(side);
    return list.find((e) => e.id === this.chosen[side]) ?? list[0];
  }

  choose(side: TabbedSide, id: string) {
    this.chosen[side] = id;
    saveString(`crossfire-creator.pane.${side}.tab`, id);
  }

  /** Chooses the tab and opens its pane, such as for Ctrl+F. */
  reveal(side: TabbedSide, id: string) {
    this.choose(side, id);
    this.setCollapsed(side, false);
  }

  setCollapsed(side: Side, value: boolean) {
    this.collapsed[side] = value;
    saveString(`crossfire-creator.pane.${side}.collapsed`, value ? "1" : "0");
  }
}

export const panes = new Panes();
