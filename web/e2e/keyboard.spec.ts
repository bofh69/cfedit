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
