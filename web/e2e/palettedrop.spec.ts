// Objects dragged from the tile list onto a palette, and palette changes
// undone and redone with the map's own Undo and Redo. Positions are those
// of maps/test/start in e2e/server.mjs: grass everywhere, a chest at 4,3
// and a door at 2,2.

import { expect, test, type Locator, type Page } from "@playwright/test";
import { paneTab, showPaneTab } from "./layout";

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

/** The items of palette `id`, as the server has them: arches by name, presets by arch. */
async function items(page: Page, id: number): Promise<string[]> {
  const res = await page.request.get("/api/v1/editor-objects?kind=palette");
  const all = (await res.json()) as {
    id: number;
    data: { items: { kind: string; arch?: string; lines?: string[] }[] };
  }[];
  return all
    .find((o) => o.id === id)!
    .data.items.map((i) =>
      i.kind === "arch" ? i.arch! : `preset ${i.lines![0]!.trim()}`,
    );
}

/**
 * Drags `from`, in the Tile tab of the right pane, over the Brushes tab
 * (which comes to the front) onto `to`, with the drag events the browser
 * would send. (Playwright's mouse drags start a drag only some of the
 * time here.)
 */
async function drag(page: Page, from: Locator, to: Locator) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  // Hidden once the Brushes tab is in front, where a locator finds it no more.
  const source = await from.elementHandle();
  await source!.dispatchEvent("dragstart", { dataTransfer });
  await paneTab(page, "Brushes").dispatchEvent("dragenter", { dataTransfer });
  await to.dispatchEvent("dragenter", { dataTransfer });
  await to.dispatchEvent("dragover", { dataTransfer });
  await to.dispatchEvent("drop", { dataTransfer });
  await source!.dispatchEvent("dragend", { dataTransfer });
}

test("tile objects dropped on a palette, undone and redone", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const copy = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-palettedrop-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(copy.status()).toBe(201);
  const id = ((await copy.json()) as { id: number }).id;
  const made = await page.request.post("/api/v1/editor-objects", {
    data: {
      kind: "palette",
      name: `Drops ${info.project.name} ${Date.now()}`,
      shared: false,
      data: { items: [] },
    },
  });
  expect(made.ok()).toBe(true);
  const palette = ((await made.json()) as { id: number }).id;

  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(page.locator(".scroll canvas")).toBeVisible();
  await showPaneTab(page, "Brushes");
  await page
    .getByRole("group", { name: "Brushes" })
    .getByRole("button", { name: "Palettes" })
    .click();
  await page
    .getByLabel("Palette", { exact: true })
    .selectOption(`obj:${palette}`);
  const grid = page.locator(".grid");

  // The chest at 4,3, then the door at 2,2, dropped before it.
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  await tools.getByRole("button", { name: /^Select/ }).click();
  const stack = page.getByRole("list", {
    name: "Objects on the tile, top first",
  });
  await showPaneTab(page, "Tile");
  let at = await tile(page, 6, 4, 3);
  await page.mouse.click(at.x, at.y);
  await drag(page, stack.getByRole("button", { name: /chest/ }), grid);
  await expect(grid.getByRole("button", { name: "chest" })).toBeVisible();
  await showPaneTab(page, "Tile");
  at = await tile(page, 6, 2, 2);
  await page.mouse.click(at.x, at.y);
  // The door has attributes of its own: a preset.
  await drag(
    page,
    stack.getByRole("button", { name: /door/ }),
    grid.getByRole("button", { name: "chest" }),
  );
  await expect(grid.getByRole("button").first()).toHaveAccessibleName(
    /^door \(preset\)/,
  );
  await expect
    .poll(() => items(page, palette))
    .toEqual(["preset arch door", "chest"]);

  // Removing one, then undoing with Ctrl+Z, the button and redoing.
  await page.getByLabel("Remove items").check();
  await grid.getByRole("button", { name: "Remove chest" }).click();
  await expect.poll(() => items(page, palette)).toEqual(["preset arch door"]);
  await page.getByLabel("Remove items").uncheck();
  await page.keyboard.press("Control+z");
  await expect(grid.getByRole("button", { name: "chest" })).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect(grid.getByRole("button", { name: "chest" })).toBeVisible();
  await expect(grid.getByRole("button", { name: /^door/ })).toBeHidden();
  await page.keyboard.press("Control+y");
  await expect(grid.getByRole("button", { name: /^door/ })).toBeVisible();
  await expect
    .poll(() => items(page, palette))
    .toEqual(["preset arch door", "chest"]);

  // The map itself was not changed.
  const versions = await (
    await page.request.get(`/api/v1/copies/${id}`)
  ).json();
  expect(versions.versions).toHaveLength(1);
});
