// Exits set from a copied destination, and two exits linked both ways.
// Positions are those of the fixture maps in e2e/server.mjs: maps/test/start
// (6×5) has a door that is an exit at 2,2 and a chest at 4,3;
// maps/test/dest is 4×4.

import { expect, test, type Page } from "@playwright/test";

/** The object blocks on tile (x, y) of a map file's text, bottom first. */
function objectsAt(text: string, x: number, y: number): string[] {
  return text
    .split(/^arch /m)
    .slice(2)
    .filter(
      (b) =>
        Number(/^x (\d+)$/m.exec(b)?.[1] ?? 0) === x &&
        Number(/^y (\d+)$/m.exec(b)?.[1] ?? 0) === y,
    );
}

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

test("exits lead to a copied destination, and link both ways", async ({
  page,
}, info) => {
  // A destination copied in the viewer, with the mouse.
  await page.goto("/#file=maps/test/dest");
  const viewer = page.getByRole("application", {
    name: /^Map maps\/test\/dest/,
  });
  await expect(viewer).toBeVisible();
  const d = await tile(page, 4, 3, 2);
  await page.mouse.click(d.x, d.y);
  await page.getByRole("button", { name: "copy as destination" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Destination copied" }),
  ).toContainText("maps/test/dest 3, 2");

  const name = `e2e-exitlink-${info.project.name}-${Date.now()}`;
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: { path: `maps/test/${name}`, new: true, content: text },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  // The arch index was loaded by the viewer.
  await page.goto(`/#copy=${id}`);
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  // The keyboard: the cursor to the door at 2,2, Shift+W sets its exit to
  // the destination.
  await map.focus();
  // The first arrow shows the cursor, at 0,0.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "Tile 2, 2" })).toBeVisible();
  await page.keyboard.press("Shift+W");

  // The chest's tile copied (Shift+D), then the door linked with it both
  // ways (Shift+L): a door is made at 4,3 that leads back.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+D");
  await expect(
    page.getByText(/Destination: maps\/test\/.* 4, 3\./),
  ).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Shift+L");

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

  const door = objectsAt(after, 2, 2).filter((b) => b.startsWith("door"));
  expect(door).toHaveLength(1);
  expect(door[0]).toMatch(new RegExp(`^slaying /test/${name}$`, "m"));
  expect(door[0]).toMatch(/^hp 4$/m);
  expect(door[0]).toMatch(/^sp 3$/m);
  const back = objectsAt(after, 4, 3);
  expect(back.map((b) => b.split("\n")[0]!.trim())).toEqual([
    "grass",
    "chest",
    "door",
  ]);
  expect(back[2]).toMatch(new RegExp(`^slaying /test/${name}$`, "m"));
  expect(back[2]).toMatch(/^hp 2$/m);
  expect(back[2]).toMatch(/^sp 2$/m);
});
