// The grid and the light in the View menu, on the fixture map test/pasture
// in e2e/server.mjs (no darkness, so the light says it changes nothing).
// Both settings are remembered across a reload.

import { expect, test } from "@playwright/test";
import { mapOf } from "./layout";

test("the grid and the light are remembered", async ({ page }) => {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#file=${encodeURIComponent("maps/test/pasture")}`);
  await index;
  await expect(mapOf(page, "maps/test/pasture")).toBeVisible();
  await expect(page.getByText("10 × 6, 70 objects")).toBeVisible();

  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByLabel("Grid", { exact: true })).not.toBeChecked();
  await expect(
    page.getByLabel("Light and darkness", { exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByText("This map is not dark: lights change nothing here."),
  ).toBeHidden();

  await page.getByLabel("Grid", { exact: true }).check();
  await page.getByLabel("Light and darkness", { exact: true }).check();
  await expect(
    page.getByText("This map is not dark: lights change nothing here."),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.getByText("10 × 6, 70 objects")).toBeVisible();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByLabel("Grid", { exact: true })).toBeChecked();
  await expect(
    page.getByLabel("Light and darkness", { exact: true }),
  ).toBeChecked();

  await page.getByLabel("Grid", { exact: true }).uncheck();
  await page.getByLabel("Light and darkness", { exact: true }).uncheck();
  await expect(
    page.getByText("This map is not dark: lights change nothing here."),
  ).toBeHidden();
});
