// A whole map edit with the keyboard only: reach the map with Tab, then
// erase, pick, paint, select, move and save with keys. Tile positions are
// those of the fixture map maps/test/start in e2e/server.mjs.

import { expect, test, type Locator, type Page } from "@playwright/test";
import { mapOf, showPaneTab } from "./layout";

/** Presses `key` `n` times. */
async function press(page: Page, key: string, n = 1) {
  for (let i = 0; i < n; i++) await page.keyboard.press(key);
}

/** The whole text of the text editor (it shows only what is in view). */
function editorText(box: Locator): Promise<string> {
  return box.evaluate((el) =>
    (el as HTMLElement & { cfeditText: () => string }).cfeditText(),
  );
}

/** The arches on tile (x, y) of a map file's text, bottom first. */
function archesAt(text: string, x: number, y: number): string[] {
  const out: string[] = [];
  for (const block of text.split(/^arch /m).slice(2)) {
    const lines = block.split("\n");
    const ox = Number(/^x (\d+)$/m.exec(block)?.[1] ?? 0);
    const oy = Number(/^y (\d+)$/m.exec(block)?.[1] ?? 0);
    if (ox === x && oy === y) out.push(lines[0]!.trim());
  }
  return out;
}

test("a map can be edited and saved with the keyboard only", async ({
  page,
}, info) => {
  // A long walk through the editor, key by key: in Firefox it takes most
  // of the usual 30 seconds even on an idle machine.
  test.slow();
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-keys-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  // Tab reaches the map (past every copy in the list, which grows on a
  // reused server).
  for (let i = 0; i < 400; i++) {
    if (await map.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(map).toBeFocused();

  // Erase the chest at 4,3: the cursor starts at 0,0.
  await press(page, "e");
  await press(page, "ArrowRight", 4);
  await press(page, "ArrowDown", 3);
  await press(page, " ");

  // Pick the wall at 4,4, then paint it at 5,1 and, dragging with Space
  // held, at 5,2.
  await press(page, "i");
  await press(page, "ArrowDown");
  await press(page, " ");
  await press(page, "b");
  await press(page, "ArrowRight");
  await press(page, "ArrowUp", 3);
  await page.keyboard.down(" ");
  await press(page, "ArrowDown");
  await page.keyboard.up(" ");

  // Select the cart at 3,0 and move it one tile down.
  await press(page, "s");
  await press(page, "ArrowUp", 2);
  await press(page, "ArrowLeft", 2);
  await press(page, "m");
  await press(page, "ArrowDown");

  // The `?` overview opens and closes, and focus goes back to the map.
  await press(page, "?");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys).toBeVisible();
  // It lists the editor's keys too, the newer ones included.
  for (const k of [
    "Map editor: tools",
    "Map editor: the cursor",
    "Page Up, Page Down",
    "Shift+T",
    "Ctrl+E",
    "Ctrl+K",
  ])
    await expect(keys).toContainText(k);
  await press(page, "Escape");
  await expect(keys).toBeHidden();
  await expect(map).toBeFocused();

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await press(page, "Control+s");
  expect((await saved).ok()).toBe(true);

  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(archesAt(after, 4, 3)).toEqual(["grass"]);
  expect(archesAt(after, 5, 1)).toEqual(["grass", "wall"]);
  expect(archesAt(after, 5, 2)).toEqual(["grass", "wall"]);
  expect(archesAt(after, 3, 0)).toEqual(["grass"]);
  expect(archesAt(after, 3, 1)).toEqual(["grass", "cart"]);
});

test("the file tree, the viewer and Ctrl+S work from the keyboard", async ({
  page,
}, info) => {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto("/");
  await index;
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree.getByRole("treeitem").first()).toBeVisible();

  // `/` goes to the search, Down into the tree; letters, Right and Enter
  // find and open maps/test/start.
  await press(page, "/");
  await expect(
    page.getByRole("searchbox", { name: "Search files" }),
  ).toBeFocused();
  await press(page, "ArrowDown");
  await press(page, "m");
  const maps = tree.getByRole("treeitem", { name: "maps", exact: true });
  await expect(maps).toBeFocused();
  await press(page, "ArrowRight");
  await expect(maps).toHaveAttribute("aria-expanded", "true");
  await press(page, "ArrowRight");
  await press(page, "ArrowRight");
  await press(page, "ArrowRight");
  await press(page, "s");
  await expect(
    tree.getByRole("treeitem", { name: "start", exact: true }),
  ).toBeFocused();
  await press(page, "Enter");
  await expect(mapOf(page, "maps/test/start")).toBeVisible();
  await expect(page.getByText("6 × 5, 40 objects")).toBeVisible();

  // `?` lists the viewer's keys, with Ctrl+S as Edit, and no editor keys.
  await press(page, "?");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys.getByText("Edit (start a private copy)")).toBeVisible();
  await expect(keys.getByText("Move the inspected tile")).toBeVisible();
  await expect(keys.getByText("Map editor: tools")).toHaveCount(0);
  await press(page, "Escape");

  // G goes to the map; the arrow keys move the inspected tile; Enter on
  // the exit at 2,2 follows it to tile 1,1 of maps/test/dest.
  await press(page, "g");
  const map = page.getByRole("application", { name: /^Map maps\/test\/start/ });
  await expect(map).toBeFocused();
  const heading = page.locator("aside h3").first();
  await press(page, "ArrowRight");
  await expect(heading).toHaveText(/Tile 0, 0/);
  await press(page, "ArrowRight", 2);
  await press(page, "ArrowDown", 2);
  await expect(heading).toHaveText(/Tile 2, 2/);
  await press(page, "Control+ArrowRight");
  await expect(heading).toHaveText(/Tile 5, 2/);
  await press(page, "ArrowLeft", 3);
  await press(page, "Enter");
  await expect(mapOf(page, "maps/test/dest")).toBeVisible();
  await expect(page).toHaveURL(/x=1&y=1/);

  // Ctrl+S in the viewer starts editing, not the browser's "save page".
  // (On a map the other tests copy too: test/dest is left uncopied, for
  // the viewer's exit tests.)
  const summit = `maps/test/summit-${info.project.name}`;
  await page.goto(`/#file=${encodeURIComponent(summit)}`);
  await expect(mapOf(page, summit)).toBeVisible();
  await press(page, "Control+s");
  await expect(page).toHaveURL(/#copy=\d+/);
  await expect(mapOf(page, summit)).toBeVisible();
});

test("Pick up and Put inside move an object into another", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-put-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  // Select the chest at 4,3 and pick it up from the panel.
  await press(page, "g");
  await expect(map).toBeFocused();
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 4);
  await press(page, "ArrowDown", 3);
  await press(page, "t");
  await expect(
    page.getByRole("button", { name: "chest", exact: true }),
  ).toBeFocused();
  const pickUp = page.getByRole("button", { name: "Pick up" });
  await pickUp.focus();
  await press(page, "Enter");

  // Back to the map, to the door at 2,2, and put the chest inside it.
  await press(page, "g");
  await press(page, "ArrowLeft", 2);
  await press(page, "ArrowUp");
  await press(page, "t");
  await expect(
    page.getByRole("button", { name: "door", exact: true }),
  ).toBeFocused();
  const put = page.getByRole("button", { name: "Put inside" });
  await put.focus();
  await press(page, "Enter");

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await press(page, "Control+s");
  expect((await saved).ok()).toBe(true);
  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(after).toMatch(/arch door\n(?:(?!^end$)[^\n]*\n)*arch chest\nend\n/m);
  expect(archesAt(after, 4, 3)).toEqual(["grass"]);
});

test("Move moves the new selection, not one moved before", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-move-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await press(page, "g");
  await expect(map).toBeFocused();

  // Select the cart at 3,0 with Space; Move up is blocked by the edge.
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 3);
  await press(page, " ");
  await press(page, "m");
  await press(page, "ArrowUp");

  // A new selection, 4,3 to 5,3 (the chest), grown with Shift+arrows,
  // then Move left: the chest moves, the cart stays.
  await press(page, "s");
  await press(page, "ArrowDown", 3);
  await press(page, "ArrowRight");
  await press(page, "Shift+ArrowRight");
  await press(page, "m");
  await press(page, "ArrowLeft");

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await press(page, "Control+s");
  expect((await saved).ok()).toBe(true);
  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(archesAt(after, 3, 0)).toContain("cart");
  expect(archesAt(after, 3, 3)).toContain("chest");
  expect(archesAt(after, 4, 3)).not.toContain("chest");
});

test("the tile list and a screen reader follow the cursor with any tool", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-follow-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await press(page, "g");
  await expect(map).toBeFocused();
  const spoken = page.locator("[aria-live=polite]").filter({ hasText: "Tile" });
  const tiles = page.locator(".tiles h3");

  // With Paint, the cursor's tile is chosen in the tile list and read
  // out; the cart at 3,0 covers 4,0 too.
  await press(page, "b");
  await press(page, "ArrowRight", 4);
  await expect(spoken).toHaveText("Tile 4, 0: cart, grass");
  await press(page, "ArrowDown", 3);
  await expect(tiles).toContainText("Tile 4, 3");
  await expect(spoken).toHaveText("Tile 4, 3: chest, grass");

  // Page Down moves a screen, here to the bottom edge; Alt+Page Up a
  // screen left, to the left edge.
  await press(page, "PageDown");
  await expect(spoken).toHaveText(/^Tile 4, 4: wall/);
  await press(page, "Alt+PageUp");
  await expect(spoken).toHaveText(/^Tile 0, 4: wall/);
  await expect(tiles).toContainText("Tile 0, 4");
});

test("Shift+letters run the selection's commands; Ctrl+E switches to Text", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-cmds-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await press(page, "g");
  await expect(map).toBeFocused();

  // Select 4,3 to 5,3 and mirror it: the chest goes to 5,3.
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 4);
  await press(page, "ArrowDown", 3);
  await press(page, "Shift+ArrowRight");
  await press(page, "Shift+H");

  // Ctrl+E shows the text, with the change, and goes back to the map.
  await press(page, "Control+e");
  const box = page.getByRole("textbox", { name: "File text" });
  await expect(box).toBeFocused();
  const now = await editorText(box);
  expect(archesAt(now, 5, 3)).toContain("chest");
  expect(archesAt(now, 4, 3)).not.toContain("chest");
  await press(page, "Control+e");
  await expect(map).toBeFocused();
});

test("stepping through a dropdown with the arrow keys changes nothing until Enter", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-choice-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await press(page, "g");
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 4);
  await press(page, "ArrowDown", 3);
  await press(page, "o");

  // Past both faces and "Other…" (which would swap in a text field), and
  // back: nothing is changed yet, so there is nothing to undo.
  const face = page.locator("select#f-face");
  await face.focus();
  await press(page, "ArrowDown", 3);
  await press(page, "ArrowUp");
  await expect(face).toBeFocused();
  await expect(face).toHaveValue("chest_open.111");
  const undo = page.getByRole("button", { name: /^Undo/ });
  await expect(undo).toBeDisabled();

  // Enter makes the choice.
  await press(page, "Enter");
  await expect(undo).toBeEnabled();
  await press(page, "Control+e");
  const now = await editorText(
    page.getByRole("textbox", { name: "File text" }),
  );
  expect(now).toMatch(
    /^arch chest\n(?:(?!end\n)[^\n]*\n)*face chest_open\.111\n/m,
  );
});

test("arrow keys move through a table and Delete removes a row", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-table-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  // The door at 2,2, in the raw view: slaying, hp and sp.
  await press(page, "g");
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 2);
  await press(page, "ArrowDown", 2);
  await page.getByRole("button", { name: "Raw", exact: true }).click();
  const slaying = page.getByRole("button", { name: "Remove slaying" });
  await slaying.focus();
  await press(page, "ArrowDown");
  await expect(page.getByRole("button", { name: "Remove hp" })).toBeFocused();
  await press(page, "ArrowLeft");
  await expect(
    page.getByRole("textbox", { name: "hp", exact: true }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Remove hp" }).focus();
  await press(page, "Home");
  await expect(slaying).toBeFocused();

  // Delete on the hp row removes hp, and focus stays in the table.
  await press(page, "ArrowDown");
  await press(page, "Delete");
  await expect(page.getByRole("button", { name: "Remove hp" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove sp" })).toBeFocused();
  // The map's selection is still there: Delete did not remove the door.
  await expect(
    page.getByRole("button", { name: "Remove slaying" }),
  ).toBeVisible();
});

/** A new copy of maps/test/start, opened, with the map focused. */
async function openCopy(page: Page, name: string, project: string) {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-${name}-${project}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await press(page, "g");
  await expect(map).toBeFocused();
  return id;
}

/** The map's text, from the Text view (Ctrl+E), then back to the map. */
async function mapText(page: Page): Promise<string> {
  await press(page, "Control+e");
  const box = page.getByRole("textbox", { name: "File text" });
  await expect(box).toBeFocused();
  const text = await editorText(box);
  await press(page, "Control+e");
  return text;
}

test("turning a long selection twice leaves what is round it alone", async ({
  page,
}, info) => {
  await openCopy(page, "turn", info.project.name);
  const before = await mapText(page);

  // 2,0 to 5,1 (the cart and grass). Turned once it stands 2 wide and 4
  // high round the same centre, over the chest at 4,3; turned again it is
  // back in place, upside down, and the chest and grass are still there.
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 2);
  await press(page, "Shift+ArrowRight", 3);
  await press(page, "Shift+ArrowDown");
  await press(page, "Shift+T");
  await press(page, "Shift+T");
  const after = await mapText(page);
  expect(archesAt(after, 4, 3)).toEqual(archesAt(before, 4, 3));
  expect(archesAt(after, 3, 2)).toEqual(["grass"]);
  expect(archesAt(after, 4, 2)).toEqual(["grass"]);
  expect(archesAt(after, 3, 3)).toEqual(["grass"]);
  // The cart (3,0 and 4,0) turned half round covers the same tiles on
  // row 1, and nothing is left of it on row 0.
  expect(archesAt(after, 3, 1)).toContain("cart");
  expect(archesAt(after, 3, 0)).toEqual(["grass"]);
});

test("the tile list chooses several objects with Ctrl+Enter and Shift+Enter", async ({
  page,
}, info) => {
  await openCopy(page, "choose", info.project.name);

  // The door at 2,2: Ctrl+Enter adds the grass under it; Delete removes
  // both.
  await press(page, "ArrowRight");
  await press(page, "ArrowRight", 2);
  await press(page, "ArrowDown", 2);
  await press(page, "t");
  const door = page.getByRole("button", { name: "door", exact: true });
  const grass = page.getByRole("button", { name: "grass", exact: true });
  await expect(door).toBeFocused();
  await press(page, "ArrowDown");
  await expect(grass).toBeFocused();
  await press(page, "Control+Enter");
  await expect(door).toHaveAttribute("aria-pressed", "true");
  await expect(grass).toHaveAttribute("aria-pressed", "true");
  // Ctrl+Enter again takes it away. Enter on the door chooses it alone,
  // and Shift+Enter on the grass the run from there.
  await press(page, "Control+Enter");
  await expect(grass).toHaveAttribute("aria-pressed", "false");
  await press(page, "ArrowUp");
  await press(page, "Enter");
  await press(page, "ArrowDown");
  await press(page, "Shift+Enter");
  await expect(grass).toHaveAttribute("aria-pressed", "true");
  await expect(door).toHaveAttribute("aria-pressed", "true");
  await press(page, "Delete");
  await expect(door).toHaveCount(0);

  // The chest at 4,3: Shift+Enter on the grass chooses both, Ctrl+Enter
  // takes the grass away again; Delete removes just the chest.
  await press(page, "g");
  await press(page, "ArrowRight", 2);
  await press(page, "ArrowDown");
  await press(page, "t");
  const chest = page.getByRole("button", { name: "chest", exact: true });
  await expect(chest).toBeFocused();
  await press(page, "ArrowDown");
  await press(page, "Shift+Enter");
  await expect(chest).toHaveAttribute("aria-pressed", "true");
  await press(page, "Control+Enter");
  await expect(grass).toHaveAttribute("aria-pressed", "false");
  await press(page, "Delete");
  await expect(chest).toHaveCount(0);

  const after = await mapText(page);
  expect(archesAt(after, 2, 2)).toEqual([]);
  expect(archesAt(after, 4, 3)).toEqual(["grass"]);
});

test("the map's problems are listed, marked and gone to with F8", async ({
  page,
}, info) => {
  await openCopy(page, "problems", info.project.name);
  const panel = page.locator("section.problems");
  // The fixture's exits use relative paths: a warning each, the door at
  // 2,2 and the tower at 0,2.
  await expect(panel.locator("h3")).toContainText("0 errors, 2 warnings");
  // The dialog that saves a version says so too.
  await page.getByRole("button", { name: "Save a version…" }).click();
  const save = page.getByRole("dialog", { name: "Save a version" });
  await expect(save).toContainText("The map has 0 errors, 2 warnings");
  await save.getByRole("button", { name: "Cancel" }).click();
  const tiles = page.locator(".tiles h3");

  await press(page, "F8");
  await expect(tiles).toContainText("Tile 2, 2");
  await expect(page.getByRole("status")).toContainText("1 of 2");
  await press(page, "F8");
  await expect(tiles).toContainText("Tile 0, 2");
  await press(page, "Shift+F8");
  await expect(tiles).toContainText("Tile 2, 2");

  // Sending the door to a map that does not exist is an error.
  await page.getByRole("button", { name: "Raw", exact: true }).click();
  const slaying = page.getByRole("textbox", { name: "slaying", exact: true });
  await slaying.fill("/test/gone");
  await slaying.press("Enter");
  await slaying.blur();
  await expect(panel.locator("h3")).toContainText("1 error, 1 warning");
  await showPaneTab(page, "Problems");
  const error = panel.getByRole("button", { name: /does not exist/ });
  await expect(error).toContainText("maps/test/gone");

  // Choosing a problem in the list selects its tile.
  await press(page, "g");
  await press(page, "ArrowRight", 3);
  await expect(tiles).not.toContainText("Tile 2, 2");
  await error.click();
  await expect(tiles).toContainText("Tile 2, 2");
  // The problem keeps the focus, and Up and Down go through the list,
  // until the map is clicked: then they move the cursor there.
  await expect(error).toBeFocused();
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / 6;
  await page.mouse.click(box.x + 1.5 * size, box.y + 1.5 * size);
  await expect(tiles).toContainText("Tile 1, 1");
  await press(page, "ArrowDown");
  await expect(tiles).toContainText("Tile 1, 2");
  await press(page, "ArrowUp", 2);
  await expect(tiles).toContainText("Tile 1, 0");
});

test("the map overview lists exits; X goes from one to the next", async ({
  page,
}, info) => {
  await openCopy(page, "overview", info.project.name);
  const overview = page.locator("section.overview");
  const tiles = page.locator(".tiles h3");
  // The checks' warnings push the overview down when they come; wait for
  // them, so a click does not land where a row was a moment before.
  await expect(page.locator(".problems h3")).toContainText("2 warnings");
  await showPaneTab(page, "Overview");
  await overview.getByRole("button", { name: /^Exits/ }).click();
  await expect(overview.getByRole("button", { name: /^Exits/ })).toContainText(
    "2",
  );
  const rows = overview.locator(".row");
  await expect(rows).toHaveText([
    /2, 2\s*door\s*→ maps\/test\/dest \(1, 1\)/,
    /0, 2\s*tower\s*→ maps\/test\/dest \(3, 3\)/,
  ]);
  // Choosing one selects it on the map; the arrow keys go down the list.
  await rows.first().click();
  await expect(tiles).toContainText("Tile 2, 2");
  await press(page, "ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await press(page, "Enter");
  await expect(tiles).toContainText("Tile 0, 2");

  // X and Shift+X from the map.
  await press(page, "g");
  await press(page, "x");
  await expect(tiles).toContainText("Tile 2, 2");
  await press(page, "x");
  await expect(tiles).toContainText("Tile 0, 2");
  await press(page, "Shift+X");
  await expect(tiles).toContainText("Tile 2, 2");

  // The other tabs say when there is nothing.
  await overview.getByRole("button", { name: /^Connections/ }).click();
  await expect(overview).toContainText("No connections on this map.");

  // "go" opens the copy of the map an exit leads to.
  await overview.getByRole("button", { name: /^Exits/ }).click();
  await overview
    .getByRole("button", { name: "Go to maps/test/dest" })
    .first()
    .click();
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\/dest/ }),
  ).toBeVisible();
});

test("Ctrl+F finds objects, F3 goes to them, and they can be replaced and changed", async ({
  page,
}, info) => {
  await openCopy(page, "find", info.project.name);
  const tiles = page.locator(".tiles h3");

  // The six walls along the bottom row.
  await press(page, "Control+f");
  const box = page.getByRole("searchbox", { name: "Find", exact: true });
  await expect(box).toBeFocused();
  await box.fill("wall");
  const panel = page.getByRole("region", { name: "Find" });
  await expect(panel).toContainText("6 found.");
  await press(page, "Enter");
  await expect(tiles).toContainText("Tile 0, 4");
  await press(page, "F3");
  await expect(tiles).toContainText("Tile 1, 4");
  await press(page, "Shift+F3");
  await expect(tiles).toContainText("Tile 0, 4");

  // Replace them with nothing: the walls are gone.
  await panel
    .getByRole("combobox", { name: "Replace with" })
    .selectOption("nothing");
  await panel.getByRole("button", { name: "Replace" }).click();
  await expect(panel).toContainText("Nothing found.");

  // By key string: the door and the tower lead to dest; give both hp 7.
  await panel
    .getByRole("combobox", { name: "Find in" })
    .selectOption("slaying");
  await box.fill("dest");
  await expect(panel).toContainText("2 found.");
  await panel.getByRole("textbox", { name: "Attribute to set" }).fill("hp");
  await panel.getByRole("textbox", { name: "Value to set" }).fill("7");
  await panel.getByRole("button", { name: "Set" }).click();

  // Escape closes it, back on the map.
  await box.focus();
  await press(page, "Escape");
  await expect(panel).toHaveCount(0);
  const text = await mapText(page);
  for (let x = 0; x < 6; x++) expect(archesAt(text, x, 4)).toEqual(["grass"]);
  expect(text).toMatch(/^arch door\n(?:(?!end\n)[^\n]*\n)*hp 7\n/m);
  expect(text).toMatch(/^arch tower\n(?:(?!end\n)[^\n]*\n)*hp 7\n/m);
});
