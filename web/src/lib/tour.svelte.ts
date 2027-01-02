// The introduction: balloons that point out the parts of the window, one
// after another. It starts by itself the first time the app opens in a
// browser, and again from the account menu or the Ctrl+K palette.

import { loadString, saveString } from "./storage";

export interface TourStep {
  /** The `data-tour` value of what the balloon points at; none: centred. */
  target?: string;
  title: string;
  text: string;
}

export const TOUR: TourStep[] = [
  {
    title: "Welcome to CF Creator",
    text: "Here you edit Crossfire's maps, arches and other files in the browser. This short tour shows where things are. Next and Back (or the arrow keys) move through it; Escape closes it.",
  },
  {
    target: "files",
    title: "Files",
    text: "Every file in the repositories, as folders. Click a file to look at it: maps, arches, images, dialogues, quests and the rest each open in a viewer of their own. / searches the files.",
  },
  {
    target: "newfile",
    title: "New file",
    text: "Makes a new map, arch, image, dialogue, quest, scene or other file.",
  },
  {
    target: "main",
    title: "The file on screen",
    text: "What you open shows here, in a tab of its own in the bar at the top. To change a file, press “Edit (start a private copy)”: the copy is yours alone until you send it for review, and every edit is kept as you make it.",
  },
  {
    target: "copies",
    title: "My copies",
    text: "The copies you are working on. A copy's Review tab, at the bottom, sends it for review.",
  },
  {
    target: "requests",
    title: "Requests",
    text: "Review requests: yours, and those you may review, with a dot on those waiting for you. A request that is approved goes into git.",
  },
  {
    target: "commands",
    title: "Commands",
    text: "Ctrl+K finds any command of the view on screen, any file, and in the map editor the arches to paint with.",
  },
  {
    target: "shortcuts",
    title: "Shortcuts",
    text: "? lists the keyboard shortcuts of the view on screen.",
  },
  {
    target: "notifications",
    title: "Notifications",
    text: "What happened to your review requests and to those you review, and announcements.",
  },
  {
    target: "account",
    title: "Account and settings",
    text: "Your account, Sync, About CF Creator, and this introduction again.",
  },
];

const SEEN = "crossfire-creator.tour.seen";

class Tour {
  /** The step shown, or null when the tour is not on screen. */
  step = $state<number | null>(null);

  /** Starts the tour from the beginning. */
  start() {
    this.step = 0;
  }

  /** Starts it if it has never been shown in this browser. */
  startOnce() {
    if (loadString(SEEN) !== "1") this.start();
  }

  /** Closes it, and does not start it by itself again. */
  close() {
    this.step = null;
    saveString(SEEN, "1");
  }
}

export const tour = new Tour();
