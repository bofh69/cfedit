// Placing and removing with the mouse alone: the insert modes of Paint, the
// erase modes, a fill's density and keep apart, and the selection commands
// with tiled paste. Tile positions are those of the fixture map
// maps/test/start in e2e/server.mjs: grass everywhere, a cart at 3,0, a
// chest at 4,3, a door at 2,2, a tower at 0,2 and walls along y 4.

import { expect, test, type Locator, type Page } from "./test";

/** The arches on tile (x, y) of a map file's text, bottom first. */
function archesAt(text: string, x: number, y: number): string[] {
  const out: string[] = [];
  for (const block of text.split(/^arch /m).slice(2)) {
    const ox = Number(/^x (\d+)$/m.exec(block)?.[1] ?? 0);
    const oy = Number(/^y (\d+)$/m.exec(block)?.[1] ?? 0);
    if (ox === x && oy === y) out.push(block.split("\n")[0]!.trim());
  }
  return out;
}

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

/** Saves the copy with Ctrl+S and returns its text. */
async function save(page: Page, id: number, map: Locator) {
  await map.focus();
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await page.keyboard.press("Control+s");
  expect((await saved).ok()).toBe(true);
  return (await page.request.get(`/api/v1/copies/${id}/content`)).text();
}

/** Makes a copy of a map text and opens it in the editor. */
async function open(
  page: Page,
  info: { project: { name: string } },
  text: string,
  name: string,
) {
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-placement-${name}-${info.project.name}-${Date.now()}`,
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
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  return { id, map, tools };
}

async function startText(page: Page): Promise<string> {
  return (await page.request.get("/api/v1/content/maps/test/start")).text();
}

test("auto replaces a wall with a wall; just above the floor keeps the wall under the chest", async ({
  page,
}, info) => {
  // A chest at 5,0 that blocks the view counts as a wall, so a wall can
  // replace it.
  const text =
    (await startText(page)) + "arch chest\nx 5\ny 0\nblocksview 1\nend\n";
  const { id, map, tools } = await open(page, info, text, "auto");

  // Pick the wall at 4,4 with the Pick tool, then paint it onto 5,0.
  await tools.getByRole("button", { name: /^Pick/ }).click();
  const wall = await tile(page, 6, 4, 4);
  await page.mouse.click(wall.x, wall.y);
  await tools.getByRole("button", { name: /^Paint/ }).click();
  const chestWall = await tile(page, 6, 5, 0);
  await page.mouse.click(chestWall.x, chestWall.y);

  // Just above the floor: the wall goes under the chest at 4,3.
  await tools
    .getByLabel("Insert")
    .selectOption({ label: "Just above the floor" });
  const chest = await tile(page, 6, 4, 3);
  await page.mouse.click(chest.x, chest.y);

  const after = await save(page, id, map);
  expect(archesAt(after, 5, 0)).toEqual(["grass", "wall"]);
  expect(archesAt(after, 4, 3)).toEqual(["grass", "wall", "chest"]);
  expect(archesAt(after, 4, 4)).toEqual(["grass", "wall"]);
});

test("erasing everything but the floor keeps the grass", async ({
  page,
}, info) => {
  const { id, map, tools } = await open(
    page,
    info,
    await startText(page),
    "erase",
  );

  await tools.getByRole("button", { name: /^Erase/ }).click();
  await tools
    .getByLabel("Removes")
    .selectOption({ label: "Everything but the floor" });
  for (const [x, y] of [
    [4, 3],
    [2, 2],
  ]) {
    const at = await tile(page, 6, x, y);
    await page.mouse.click(at.x, at.y);
  }

  const after = await save(page, id, map);
  expect(archesAt(after, 4, 3)).toEqual(["grass"]);
  expect(archesAt(after, 2, 2)).toEqual(["grass"]);
});

test("invert the selection, then delete it", async ({ page }, info) => {
  const { id, map } = await open(page, info, await startText(page), "invert");

  // Select the top four rows by dragging over them.
  const from = await tile(page, 6, 0, 0);
  const to = await tile(page, 6, 5, 3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();

  const selbar = page.locator(".selbar");
  await selbar.getByRole("button", { name: "Invert", exact: true }).click();
  await selbar.getByRole("button", { name: "Delete", exact: true }).click();

  const after = await save(page, id, map);
  // The bottom row is gone; the rows above keep their objects.
  for (let x = 0; x < 6; x++)
    expect(archesAt(after, x, 4), `${x},4`).toEqual([]);
  expect(archesAt(after, 4, 3)).toEqual(["grass", "chest"]);
  expect(archesAt(after, 2, 2)).toEqual(["grass", "door"]);
});

test("paste tiled fills the selection with the copy", async ({
  page,
}, info) => {
  const { id, map } = await open(page, info, await startText(page), "tiled");

  // Copy the chest's tile, then select 0,0 to 2,1 and paste over it.
  const chest = await tile(page, 6, 4, 3);
  await page.mouse.click(chest.x, chest.y);
  await map.focus();
  await page.keyboard.press("Control+c");

  const from = await tile(page, 6, 0, 0);
  const to = await tile(page, 6, 2, 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await page
    .locator(".selbar")
    .getByRole("button", { name: "Paste tiled", exact: true })
    .click();

  const after = await save(page, id, map);
  for (let y = 0; y <= 1; y++)
    for (let x = 0; x <= 2; x++)
      expect(archesAt(after, x, y), `${x},${y}`).toEqual(["grass", "chest"]);
  expect(archesAt(after, 3, 0)).toEqual(["grass", "cart"]);
  expect(archesAt(after, 5, 4)).toEqual(["grass", "wall"]);
});

test("a fill kept apart puts no two walls next to each other", async ({
  page,
}, info) => {
  const { id, map, tools } = await open(
    page,
    info,
    await startText(page),
    "apart",
  );

  // Pick the wall at 4,4, then fill the top layer from 0,0 with every tile
  // of the area kept apart.
  await tools.getByRole("button", { name: /^Pick/ }).click();
  const wall = await tile(page, 6, 4, 4);
  await page.mouse.click(wall.x, wall.y);
  await tools.getByRole("button", { name: /^Fill/ }).click();
  await tools.getByLabel("Layer").selectOption({ label: "Top object" });
  await tools.getByLabel("Density").fill("100");
  await tools.getByLabel("Keep apart").check();
  const start = await tile(page, 6, 0, 0);
  await page.mouse.click(start.x, start.y);

  const after = await save(page, id, map);
  const walls: [number, number][] = [];
  for (let y = 0; y <= 3; y++)
    for (let x = 0; x <= 5; x++)
      if (archesAt(after, x, y).includes("wall")) walls.push([x, y]);
  expect(walls.length).toBeGreaterThan(0);
  for (const [i, [ax, ay]] of walls.entries())
    for (const [bx, by] of walls.slice(i + 1))
      expect(
        Math.max(Math.abs(ax - bx), Math.abs(ay - by)),
        `${ax},${ay} and ${bx},${by}`,
      ).toBeGreaterThan(1);
});

test("a mouse alone adds to and takes from the selection", async ({
  page,
}, info) => {
  const { id, map, tools } = await open(
    page,
    info,
    await startText(page),
    "area",
  );

  async function drag(x0: number, y0: number, x1: number, y1: number) {
    const from = await tile(page, 6, x0, y0);
    const to = await tile(page, 6, x1, y1);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
  }

  // 0,0 and 1,0, then 3,0 and 4,0 added, then 1,0 taken away.
  await drag(0, 0, 1, 0);
  await tools.getByLabel("Area").selectOption({ label: "Add" });
  await drag(3, 0, 4, 0);
  await tools.getByLabel("Area").selectOption({ label: "Subtract" });
  await drag(1, 0, 1, 0);
  await page
    .locator(".selbar")
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  const after = await save(page, id, map);
  for (const x of [0, 3, 4]) expect(archesAt(after, x, 0), `${x}`).toEqual([]);
  expect(archesAt(after, 1, 0)).toEqual(["grass"]);
  expect(archesAt(after, 2, 0)).toEqual(["grass"]);
});

test("the Filled toggle fills a rectangle without Shift", async ({
  page,
}, info) => {
  const { id, map, tools } = await open(
    page,
    info,
    await startText(page),
    "filled",
  );

  await tools.getByRole("button", { name: /^Pick/ }).click();
  const wall = await tile(page, 6, 4, 4);
  await page.mouse.click(wall.x, wall.y);
  await tools.getByRole("button", { name: /^Rect/ }).click();

  async function drag(x0: number, y0: number, x1: number, y1: number) {
    const from = await tile(page, 6, x0, y0);
    const to = await tile(page, 6, x1, y1);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
  }

  // An outline at the left, a filled one at the right.
  await drag(0, 0, 2, 2);
  await tools.getByLabel("Filled").check();
  await drag(3, 0, 5, 2);

  const after = await save(page, id, map);
  expect(archesAt(after, 0, 0)).toContain("wall");
  expect(archesAt(after, 1, 1)).not.toContain("wall");
  expect(archesAt(after, 4, 1)).toContain("wall");
});

test("Select nothing drops the selection from a button", async ({
  page,
}, info) => {
  await open(page, info, await startText(page), "nothing");
  const at = await tile(page, 6, 1, 1);
  await page.mouse.click(at.x, at.y);
  const selbar = page.locator(".selbar").filter({ hasText: "Paste tiled" });
  await expect(selbar).toBeVisible();
  await selbar.getByRole("button", { name: "Select nothing" }).click();
  await expect(selbar).toBeHidden();
});
