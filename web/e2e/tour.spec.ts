// The introduction: shown by itself the first time, then only from the
// account menu and the command palette. The other tests start with it
// marked as seen (playwright.config.ts); these start without.

import { expect, test } from "@playwright/test";
import { openMenu } from "./layout";

test.use({ storageState: { cookies: [], origins: [] } });

test("the introduction comes up once, and goes through the window", async ({
  page,
}) => {
  await page.goto("/");
  const balloon = page.getByRole("dialog", { name: "Welcome to cfedit" });
  await expect(balloon).toBeVisible();
  // Single-user mode has no notifications: that step is left out.
  await expect(balloon).toContainText("1 of 9");
  await expect(balloon.getByRole("button", { name: "Next" })).toBeFocused();

  await page.keyboard.press("Enter");
  const files = page.getByRole("dialog", { name: "Files" });
  await expect(files).toContainText("2 of 9");
  // The balloon is just below the Files tab it points at.
  const tab = await page
    .getByRole("button", { name: "Files", exact: true })
    .boundingBox();
  const box = await files.boundingBox();
  expect(box!.y).toBeGreaterThan(tab!.y + tab!.height);
  expect(box!.y).toBeLessThan(tab!.y + tab!.height + 40);

  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "New file" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(files).toBeVisible();
  await files.getByRole("button", { name: "Next" }).click();
  for (let i = 3; i < 9; i++)
    await page.getByRole("button", { name: "Next" }).click();
  const last = page.getByRole("dialog", { name: "Account and settings" });
  await expect(last).toContainText("9 of 9");
  await last.getByRole("button", { name: "Done" }).click();
  await expect(last).toBeHidden();

  // Not again by itself.
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Files", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // From the account menu, and Escape closes it.
  await openMenu(page);
  await page.getByRole("button", { name: "Introduction" }).click();
  await expect(balloon).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(balloon).toBeHidden();

  // From the command palette.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("introduction");
  await page.getByRole("option", { name: /Show the introduction/ }).click();
  await expect(balloon).toBeVisible();
});

test("closing the introduction at once also keeps it away", async ({
  page,
}) => {
  await page.goto("/");
  const balloon = page.getByRole("dialog", { name: "Welcome to cfedit" });
  await balloon.getByRole("button", { name: "Close" }).click();
  await expect(balloon).toBeHidden();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Files", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
