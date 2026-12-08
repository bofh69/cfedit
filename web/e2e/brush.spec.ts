// Brush size and the eraser's modes, with the mouse alone and with the
// keyboard alone. Tile positions are those of the fixture map
// maps/test/start in e2e/server.mjs: grass everywhere, a cart at 3,0, a
// chest at 4,3, a door at 2,2, a tower at 0,2 and walls along y 4.

import { expect, test, type Page } from "@playwright/test";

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

test("a bigger brush erases and paints a square; the eraser can take one layer", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-brush-${info.project.name}-${Date.now()}`,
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

  // The mouse: Erase, 3×3, floors only, a click on 1,1.
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  await tools.getByRole("button", { name: /^Erase/ }).click();
  const size = tools.getByLabel("Size");
  await size.selectOption("3");
  await tools.getByLabel("Removes").selectOption({ label: "Only Floors" });
  const at = await tile(page, 6, 1, 1);
  await page.mouse.click(at.x, at.y);

  // The keyboard: ] makes it 4×4; Shift+Space at 4,1 takes everything
  // from 3,0 to 5,3.
  await map.focus();
  await page.keyboard.press("]");
  await expect(size).toHaveValue("4");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ ");

  // Painting too: pick the wall at 4,4, then [ makes the brush 3×3 and
  // Space paints it round 1,1.
  await page.keyboard.press("i");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press(" ");
  await page.keyboard.press("b");
  await page.keyboard.press("[");
  await expect(size).toHaveValue("3");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press(" ");

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await page.keyboard.press("Control+s");
  expect((await saved).ok()).toBe(true);
  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();

  // Floors only, in the square round 1,1; the door and tower stay. Then
  // the wall was painted on that square.
  for (let y = 0; y <= 2; y++)
    for (let x = 0; x <= 2; x++)
      expect(archesAt(after, x, y).includes("grass"), `${x},${y}`).toBe(false);
  expect(archesAt(after, 2, 2)).toEqual(["door", "wall"]);
  expect(archesAt(after, 0, 2)).toEqual(["tower", "wall"]);
  expect(archesAt(after, 1, 1)).toEqual(["wall"]);
  expect(archesAt(after, 1, 3)).toEqual(["grass"]);
  // Everything in the 4×4 square round 4,1, clipped to the map.
  for (let y = 0; y <= 3; y++)
    for (let x = 3; x <= 5; x++)
      expect(archesAt(after, x, y), `${x},${y}`).toEqual([]);
  expect(archesAt(after, 4, 4)).toEqual(["grass", "wall"]);
  expect(archesAt(after, 2, 0)).toEqual(["wall"]);
});

test("the map's keys work after using the toolbar with the mouse", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-toolbar-${info.project.name}-${Date.now()}`,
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
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  const tool = (name: string) =>
    tools.getByRole("button", { name: new RegExp(`^${name}`) });

  // Erase clicked, the cursor to the chest at 4,3, Erase clicked again:
  // Space erases the chest and Enter the grass under it, rather than
  // pressing the tool's button.
  await tool("Erase").click();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await tool("Erase").click();
  await expect(map).toBeFocused();
  await page.keyboard.press(" ");
  await tool("Erase").click();
  await page.keyboard.press("Enter");

  // A size chosen with the mouse: B is the Paint tool, not an option.
  const size = tools.getByLabel("Size");
  await size.click();
  await size.selectOption("2");
  await expect(map).toBeFocused();
  await page.keyboard.press("b");
  await expect(tool("Paint")).toHaveAttribute("aria-pressed", "true");

  // From the keyboard, a tool's button keeps the focus.
  await tool("Select").focus();
  await page.keyboard.press("Enter");
  await expect(tool("Select")).toHaveAttribute("aria-pressed", "true");
  await expect(tool("Select")).toBeFocused();

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await page.keyboard.press("Control+s");
  expect((await saved).ok()).toBe(true);
  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(archesAt(after, 4, 3)).toEqual([]);
  expect(archesAt(after, 3, 3)).toEqual(["grass"]);
});
