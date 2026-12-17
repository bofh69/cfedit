// Tiled maps in the map properties (Open, Create), and the editor leaving a
// hidden layer alone. The fixtures are in e2e/server.mjs: maps/test/west is
// tiled to maps/test/east on its east side.

import { expect, test, type Page } from "@playwright/test";
import { mapOf, showPaneTab } from "./layout";

/** A copy of `from` at maps/test/`name`, open in the editor. */
async function openCopy(
  page: Page,
  from: string,
  name: string,
): Promise<{ id: number; path: string }> {
  const text = await (await page.request.get(`/api/v1/content/${from}`)).text();
  const path = `maps/test/${name}`;
  const res = await page.request.post("/api/v1/copies", {
    data: { path, new: true, content: text },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(mapOf(page, path)).toBeVisible();
  return { id, path };
}

/** The text a copy is saved as on the server. */
async function savedText(page: Page, id: number): Promise<string> {
  return (await page.request.get(`/api/v1/copies/${id}/content`)).text();
}

/** The objects of a map's text: arch and position, in file order. */
function objectsOf(text: string) {
  return text
    .split(/^arch /m)
    .slice(2)
    .map((block) => ({
      arch: block.split("\n")[0]!,
      x: Number(/^x (\d+)$/m.exec(block)?.[1] ?? 0),
      y: Number(/^y (\d+)$/m.exec(block)?.[1] ?? 0),
    }));
}

test("Open goes to the map a tile path names", async ({ page }, info) => {
  await openCopy(
    page,
    "maps/test/west",
    `e2e-tiling-open-${info.project.name}-${Date.now()}`,
  );
  await showPaneTab(page, "Map properties");
  await page.getByRole("button", { name: "Open the map to the east" }).click();
  await expect(mapOf(page, "maps/test/east")).toBeVisible();
});

test("Create makes the map to a side, tiled back to this one", async ({
  page,
}, info) => {
  const name = `e2e-tiling-create-${info.project.name}-${Date.now()}`;
  const { id } = await openCopy(page, "maps/test/west", name);
  await showPaneTab(page, "Map properties");

  await page.getByRole("button", { name: "Create a map to the north" }).click();
  const field = page.getByRole("textbox", { name: "New map" });
  await expect(field).toHaveValue(`maps/test/${name}_north`);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    page.getByText(`Created maps/test/${name}_north, tiled to the north.`),
  ).toBeVisible();

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await page.keyboard.press("Control+s");
  expect((await saved).ok()).toBe(true);
  expect(await savedText(page, id)).toContain(`tile_path_1 ${name}_north\n`);

  // The new map is a copy on the server, tiled back to this one on its south.
  const copies = (await (await page.request.get("/api/v1/copies")).json()) as {
    id: number;
    path: string;
  }[];
  const made = copies.find((c) => c.path === `maps/test/${name}_north`);
  expect(made).toBeDefined();
  expect(await savedText(page, made!.id)).toContain(`tile_path_3 ${name}\n`);
});

test("a hidden layer is left alone by Delete", async ({ page }, info) => {
  const { id, path } = await openCopy(
    page,
    "maps/test/pasture",
    `e2e-tiling-hidden-${info.project.name}-${Date.now()}`,
  );
  await page.getByRole("button", { name: "View", exact: true }).click();
  const panel = page.getByRole("group", { name: "View settings" });
  await panel
    .getByRole("checkbox", { name: "Monsters", exact: true })
    .uncheck();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Hidden: monsters")).toBeVisible();

  // Two tiles, 2,1 and 3,1: the chest at 2,1 is a monster, so it stays.
  const map = mapOf(page, path);
  await page.keyboard.press("g");
  await expect(map).toBeFocused();
  // The first arrow only shows the cursor, at 0,0.
  for (const k of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowDown"])
    await page.keyboard.press(k);
  await page.keyboard.press("s");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Delete");
  await expect(page.getByText("Hidden layers were left out.")).toBeVisible();

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await page.keyboard.press("Control+s");
  expect((await saved).ok()).toBe(true);
  const objects = objectsOf(await savedText(page, id));
  const at = (arch: string, x: number, y: number) =>
    objects.some((o) => o.arch === arch && o.x === x && o.y === y);
  expect(at("chest", 2, 1)).toBe(true);
  expect(at("grass", 2, 1)).toBe(false);
  expect(at("grass", 3, 1)).toBe(false);
  expect(at("grass", 4, 1)).toBe(true);
});
