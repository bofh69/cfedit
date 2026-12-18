// The Fill tool: which tiles a fill reaches. The map is the fixture
// maps/test/divided-<browser> (e2e/server.mjs): 5×3 with no floor at all
// and a wall along the whole middle row, so the top and bottom rows are two
// areas. Floors and walls are told apart by what a fill replaces.

import { expect, test, type Page } from "./test";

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

/** Opens a copy of the fixture map, and chooses `arch` as the brush. */
async function open(
  page: Page,
  info: { project: { name: string } },
  arch: string,
) {
  const text = await (
    await page.request.get(
      `/api/v1/content/maps/test/divided-${info.project.name}`,
    )
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-fill-${info.project.name}-${Date.now()}`,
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

  // The arch, from the command palette (it chooses Paint with it).
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", {
    name: "Search commands, files and arches",
  });
  await box.fill(arch);
  await expect(
    page.locator("#palette-results").getByRole("option", { selected: true }),
  ).toContainText(new RegExp(`^${arch}\\s*Arch$`));
  await page.keyboard.press("Enter");
  await expect(box).toBeHidden();
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  await tools.getByRole("button", { name: /^Fill/ }).click();
  return { id, map, tools };
}

/** Saves with Ctrl+S and returns the copy's text. */
async function save(page: Page, id: number, map: ReturnType<Page["locator"]>) {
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

test("a floor fill stops at a wall, and goes under it when told to", async ({
  page,
}, info) => {
  const { id, map, tools } = await open(page, info, "grass");
  await expect(tools.getByLabel("Layer")).toHaveValue("floor");
  const stop = tools.getByLabel("Stop at walls");
  await expect(stop).toBeChecked();

  // From the top row: only that row is floored; the wall and the bottom
  // row, which the wall cuts off, are as they were.
  const top = await tile(page, 5, 0, 0);
  await page.mouse.click(top.x, top.y);
  let text = await save(page, id, map);
  for (let x = 0; x < 5; x++) {
    expect(archesAt(text, x, 0), `top ${x}`).toEqual(["grass"]);
    expect(archesAt(text, x, 1), `middle ${x}`).toEqual(["wall"]);
    expect(archesAt(text, x, 2), `bottom ${x}`).toEqual([]);
  }

  // Not stopping at walls, the same fill from the bottom row goes through
  // the wall's tiles, which have no floor either, but not past what has
  // one: the top row is already floored. The floor goes under each wall.
  await stop.uncheck();
  const bottom = await tile(page, 5, 4, 2);
  await page.mouse.click(bottom.x, bottom.y);
  text = await save(page, id, map);
  for (let x = 0; x < 5; x++) {
    expect(archesAt(text, x, 0), `top ${x}`).toEqual(["grass"]);
    expect(archesAt(text, x, 1), `middle ${x}`).toEqual(["grass", "wall"]);
    expect(archesAt(text, x, 2), `bottom ${x}`).toEqual(["grass"]);
  }
});

test("a fill of the top object is bounded by the tiles that differ", async ({
  page,
}, info) => {
  const { id, map, tools } = await open(page, info, "chest");
  // A chest is no floor: the top layer is chosen for it.
  await expect(tools.getByLabel("Layer")).toHaveValue("top");

  const bottom = await tile(page, 5, 2, 2);
  await page.mouse.click(bottom.x, bottom.y);
  const text = await save(page, id, map);
  for (let x = 0; x < 5; x++) {
    expect(archesAt(text, x, 2), `bottom ${x}`).toEqual(["chest"]);
    expect(archesAt(text, x, 1), `middle ${x}`).toEqual(["wall"]);
    expect(archesAt(text, x, 0), `top ${x}`).toEqual([]);
  }

  // One undo takes the whole fill back.
  await map.focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  const again = await save(page, id, map);
  for (let x = 0; x < 5; x++)
    expect(archesAt(again, x, 2), `bottom ${x}`).toEqual([]);
});
