// The map editor's History panel: each edit is listed by what it did,
// and choosing one goes back or forward to it. Positions are those of
// maps/test/start (e2e/server.mjs): a cart at 3,0 and a chest at 4,3.

import { expect, test, type Page } from "@playwright/test";

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

test("the History panel lists the edits and goes back and forth", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-history-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeVisible();

  const tools = page.getByRole("toolbar", { name: "Map tools" });
  await tools.getByRole("button", { name: /^Erase/ }).click();
  for (const [x, y] of [
    [3, 0],
    [4, 3],
  ] as const) {
    const at = await tile(page, 6, x, y);
    await page.mouse.click(at.x, at.y);
  }

  const history = page.locator("details.history");
  // Closed at first.
  await history.locator("summary").click();
  await expect(history.locator("summary")).toContainText("2 to undo");
  const edits = history.getByRole("list", { name: "Edits" });
  const steps = edits.getByRole("button");
  await expect(steps).toHaveText(["Start", "Erase", "Erase"]);
  await expect(steps.nth(2)).toHaveAttribute("aria-current", "step");

  // Back to the start, in one go: both are undone, and can be redone.
  await steps.nth(0).click();
  await expect(history.locator("summary")).toContainText(
    "0 to undo, 2 to redo",
  );
  await expect(steps.nth(0)).toHaveAttribute("aria-current", "step");
  await expect(tools.getByRole("button", { name: /^Undo/ })).toBeDisabled();

  // Forward to the first erase only.
  await steps.nth(1).click();
  await expect(history.locator("summary")).toContainText(
    "1 to undo, 1 to redo",
  );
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
  expect(after).not.toMatch(/^arch cart$/m);
  expect(after).toMatch(/^arch chest$/m);

  // A new edit drops what could be redone.
  // The panel is at the bottom of the side panel: the map back in view.
  await page
    .getByRole("application", { name: /^Map maps\/test\// })
    .scrollIntoViewIfNeeded();
  await page.mouse.click(
    ...(Object.values(await tile(page, 6, 0, 0)) as [number, number]),
  );
  await expect(steps).toHaveText(["Start", "Erase", "Erase"]);
  await expect(history.locator("summary")).toContainText("2 to undo");
  await expect(history.locator("summary")).not.toContainText("redo");
});
