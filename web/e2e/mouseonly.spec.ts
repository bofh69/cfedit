// Tasks that can be done with the mouse alone: choosing some of the objects
// on a tile, adding a tile object to a palette, and reordering a palette.
// Positions are those of maps/test/start in e2e/server.mjs: grass everywhere,
// a chest at 4,3 and a door at 2,2.

import { expect, test, type Page } from "./test";
import { showPaneTab } from "./layout";

async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

async function open(page: Page, name: string) {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const copy = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-${name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(copy.status()).toBe(201);
  const id = ((await copy.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(page.locator(".scroll canvas")).toBeVisible();
}

async function newPalette(page: Page, name: string, items: unknown[]) {
  const made = await page.request.post("/api/v1/editor-objects", {
    data: { kind: "palette", name, shared: false, data: { items } },
  });
  expect(made.ok()).toBe(true);
  return ((await made.json()) as { id: number }).id;
}

/** The items of palette `id` as the server has them: arches by name, presets by arch. */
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

async function openPalette(page: Page, id: number) {
  await showPaneTab(page, "Brushes");
  await page
    .getByRole("group", { name: "Brushes" })
    .getByRole("button", { name: "Palettes" })
    .click();
  await page.getByLabel("Palette", { exact: true }).selectOption(`obj:${id}`);
}

async function selectTile(page: Page, x: number, y: number) {
  await page
    .getByRole("toolbar", { name: "Map tools" })
    .getByRole("button", { name: /^Select/ })
    .click();
  await showPaneTab(page, "Tile");
  const at = await tile(page, 6, x, y);
  await page.mouse.click(at.x, at.y);
}

const stackOf = (page: Page) =>
  page.getByRole("list", { name: "Objects on the tile, top first" });

test("tile objects are chosen with their check boxes", async ({
  page,
}, info) => {
  await open(page, `boxes-${info.project.name}`);
  await selectTile(page, 2, 2);
  const stack = stackOf(page);
  const door = stack.getByRole("button", { name: "door", exact: true });
  const grass = stack.getByRole("button", { name: "grass", exact: true });
  await stack.getByRole("checkbox", { name: "Choose door" }).check();
  await stack.getByRole("checkbox", { name: "Choose grass" }).check();
  await expect(door).toHaveAttribute("aria-pressed", "true");
  await expect(grass).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("2 chosen")).toBeVisible();
  await stack.getByRole("checkbox", { name: "Choose grass" }).uncheck();
  await expect(grass).toHaveAttribute("aria-pressed", "false");
  await expect(door).toHaveAttribute("aria-pressed", "true");
});

test("a tile object is added to the palette with a button", async ({
  page,
}, info) => {
  const palette = await newPalette(
    page,
    `Add ${info.project.name} ${Date.now()}`,
    [],
  );
  await open(page, `add-${info.project.name}`);
  await openPalette(page, palette);
  await selectTile(page, 2, 2);
  await stackOf(page)
    .getByRole("button", { name: "door", exact: true })
    .click();
  await page.getByRole("button", { name: "Add to palette" }).click();
  // The door has attributes of its own: a preset.
  await expect.poll(() => items(page, palette)).toEqual(["preset arch door"]);
  // Again: nothing more is added.
  await page.getByRole("button", { name: "Add to palette" }).click();
  await expect(page.getByText(/Already in/)).toBeVisible();
  expect(await items(page, palette)).toEqual(["preset arch door"]);
});

test("palette items are moved with the buttons", async ({ page }, info) => {
  const palette = await newPalette(
    page,
    `Move ${info.project.name} ${Date.now()}`,
    [
      { kind: "arch", arch: "chest" },
      { kind: "arch", arch: "grass" },
      { kind: "arch", arch: "door" },
    ],
  );
  await open(page, `move-${info.project.name}`);
  await openPalette(page, palette);
  await page.locator(".grid").getByRole("button", { name: "grass" }).click();
  const later = page.getByRole("button", { name: /Later/ });
  const earlier = page.getByRole("button", { name: /Earlier/ });
  await later.click();
  await expect
    .poll(() => items(page, palette))
    .toEqual(["chest", "door", "grass"]);
  await expect(later).toBeDisabled();
  await earlier.click();
  await expect
    .poll(() => items(page, palette))
    .toEqual(["chest", "grass", "door"]);
  await earlier.click();
  await expect
    .poll(() => items(page, palette))
    .toEqual(["grass", "chest", "door"]);
  await expect(earlier).toBeDisabled();
});

test("a palette item is moved with Alt+Arrow keys", async ({ page }, info) => {
  const palette = await newPalette(
    page,
    `Keys ${info.project.name} ${Date.now()}`,
    [
      { kind: "arch", arch: "chest" },
      { kind: "arch", arch: "grass" },
    ],
  );
  await open(page, `altkeys-${info.project.name}`);
  await openPalette(page, palette);
  const grid = page.locator(".grid");
  await grid.getByRole("button", { name: "chest" }).focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(() => items(page, palette)).toEqual(["grass", "chest"]);
  await expect(grid.getByRole("button", { name: "chest" })).toBeFocused();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => items(page, palette)).toEqual(["chest", "grass"]);
});
