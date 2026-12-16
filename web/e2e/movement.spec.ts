// The monster movement overlay, on the fixture map test/pasture in
// e2e/server.mjs: a pacing, a wandering and a still monster, and a
// generator.

import { expect, test, type Page } from "@playwright/test";
import { mapOf } from "./layout";

/** The pixels of the shown map's canvas, to tell whether it changed. */
const pixels = (page: Page) =>
  page.locator(".page:not([hidden]) .scroll canvas").evaluate((c) => {
    const canvas = c as HTMLCanvasElement;
    const d = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]!) | 0;
    return h;
  });

test("the view menu shows how monsters move", async ({ page }) => {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#file=${encodeURIComponent("maps/test/pasture")}`);
  await index;
  await expect(mapOf(page, "maps/test/pasture")).toBeVisible();
  await expect(page.getByText("10 × 6, 70 objects")).toBeVisible();

  const before = await pixels(page);
  await page.getByRole("button", { name: "View", exact: true }).click();
  const box = page.getByLabel("Monster movement");
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(page.getByLabel("What the colours mean")).toContainText(
    "never moves",
  );
  // The overlay is drawn over the map.
  await expect.poll(() => pixels(page)).not.toBe(before);

  // Only for the selected ones: nothing until a monster's tile is
  // clicked.
  const all = await pixels(page);
  await page
    .getByLabel("Show the movement for")
    .selectOption("The selected ones");
  await expect.poll(() => pixels(page)).toBe(before);
  await page.keyboard.press("Escape");
  const area = await page
    .locator(".page:not([hidden]) .scroll .area")
    .boundingBox();
  if (!area) throw new Error("no map area");
  // The wandering monster at 2,4 of the 10 × 6 map.
  await page.mouse.click(
    area.x + (area.width / 10) * 2.5,
    area.y + (area.height / 6) * 4.5,
  );
  await expect.poll(() => pixels(page)).not.toBe(before);
  expect(await pixels(page)).not.toBe(all);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByLabel("Show the movement for").selectOption("All monsters");

  // It is remembered, and turned off again.
  await page.reload();
  await expect(page.getByText("10 × 6, 70 objects")).toBeVisible();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByLabel("Monster movement")).toBeChecked();
  await page.getByLabel("Monster movement").uncheck();
  await expect(page.getByLabel("What the colours mean")).toBeHidden();
});
