// A whole map edit with the keyboard only: reach the map with Tab, then
// erase, pick, paint, select, move and save with keys. Tile positions are
// those of the fixture map maps/test/start in e2e/server.mjs.

import { expect, test, type Page } from "@playwright/test";

/** Presses `key` `n` times. */
async function press(page: Page, key: string, n = 1) {
  for (let i = 0; i < n; i++) await page.keyboard.press(key);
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

  // Tab reaches the map.
  for (let i = 0; i < 100; i++) {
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
}) => {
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
  await expect(
    page.getByRole("heading", { name: "maps/test/start" }),
  ).toBeVisible();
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
  const heading = page.locator("aside h3");
  await press(page, "ArrowRight");
  await expect(heading).toHaveText(/Tile 0, 0/);
  await press(page, "ArrowRight", 2);
  await press(page, "ArrowDown", 2);
  await expect(heading).toHaveText(/Tile 2, 2/);
  await press(page, "Control+ArrowRight");
  await expect(heading).toHaveText(/Tile 5, 2/);
  await press(page, "ArrowLeft", 3);
  await press(page, "Enter");
  await expect(
    page.getByRole("heading", { name: "maps/test/dest" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/x=1&y=1/);

  // Ctrl+S in the viewer starts editing, not the browser's "save page".
  await press(page, "Control+s");
  await expect(page).toHaveURL(/#copy=\d+/);
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\/dest/ }),
  ).toBeVisible();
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
  await expect(page.getByRole("button", { name: "chest" })).toBeFocused();
  const pickUp = page.getByRole("button", { name: "Pick up" });
  await pickUp.focus();
  await press(page, "Enter");

  // Back to the map, to the door at 2,2, and put the chest inside it.
  await press(page, "g");
  await press(page, "ArrowLeft", 2);
  await press(page, "ArrowUp");
  await press(page, "t");
  await expect(page.getByRole("button", { name: "door" })).toBeFocused();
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
