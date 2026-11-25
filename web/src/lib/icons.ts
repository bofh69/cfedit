// Line icons for the editor's toolbar, drawn on a 24 × 24 grid with
// `stroke="currentColor"`, so they follow the text colour and theme.

export const ICONS = {
  select: "M6 3l12 9-5.5 1L10 19z",
  wand: "M4 20L15 9M17 3v4M15 5h4M20 9v2M19 10h2M11 3v2M10 4h2",
  move: "M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3",
  paint:
    "M19 3l2 2-8.5 8.5-2-2zM10.5 11.5C7 11 5 13 5.5 16 6 18 4.5 20 3 20.5 6 22 11 21 12.5 17c.5-1.5.2-3-.5-3.5",
  line: "M5 19L19 5M3.5 19a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0M17.5 5a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0",
  rect: "M4 6h16v12H4z",
  erase: "M8 20l-4-4 10-10 6 6-8 8zM9 11l6 6M13 20h7",
  fill: "M4 12l7-7 7 7-7 7zM4 12h14M20 15c0 0-1.5 2-1.5 3a1.5 1.5 0 003 0c0-1-1.5-3-1.5-3",
  pick: "M14.5 4.5a2.1 2.1 0 013 3L16 9l1 1-1.5 1.5-5-5L12 5l1 1zM11.5 8.5L5 15v4h4l6.5-6.5",
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3",
  redo: "M15 14l5-5-5-5M20 9H9a5 5 0 000 10h3",
  view: "M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h11M19 18h1M17 16v4",
} as const;

export type IconName = keyof typeof ICONS;
