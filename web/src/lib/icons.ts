// Line icons for the toolbars, menu bar and panes, drawn on a 24 × 24 grid with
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
  save: "M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7",
  search: "M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0zM15.5 15.5L20 20",
  tile: "M4 4h16v16H4zM4 12h16M12 4v16",
  locate:
    "M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 100 10 5 5 0 000-10zM12 11.5v1",
  problems: "M12 3L2 20h20zM12 9v5M12 17v.5",
  overview: "M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1",
  map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14",
  history: "M12 7v5l3 2M4 12a8 8 0 102.3-5.6M4 3v4h4",
  bell: "M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 20a2 2 0 004 0",
  keyboard: "M3 6h18v12H3zM7 10h1M11 10h1M15 10h1M7 14h10",
  command:
    "M9 9V6a3 3 0 10-3 3h12a3 3 0 10-3-3v12a3 3 0 103-3H6a3 3 0 103 3V9z",
  newfile: "M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6",
  menu: "M4 6h16M4 12h16M4 18h16",
  files: "M3 6h6l2 2h10v11H3zM3 10h18",
  comments: "M4 5h16v11H10l-5 4v-4H4z",
  talk: "M4 5h16v11H10l-5 4v-4H4zM8 10.5h.5M11.75 10.5h.5M15.5 10.5h.5",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z",
} as const;

export type IconName = keyof typeof ICONS;
