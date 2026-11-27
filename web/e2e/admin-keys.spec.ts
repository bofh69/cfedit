// The administration screens from the keyboard, against the e2e server
// with accounts: the tabs, the arrow keys in the users table, Delete on a
// row, and a form that takes focus.

import { expect, test } from "@playwright/test";
import { ACCOUNTS, adminApi, invite, signInAsAdmin } from "./accounts";

test("the admin screens work from the keyboard", async ({ page }) => {
  const admin = await adminApi();
  const a = await invite(admin, "kbd-a");
  const b = await invite(admin, "kbd-b");
  await signInAsAdmin(page);
  await page.goto(`${ACCOUNTS}/#admin=users`);

  const rowOf = (name: string) =>
    page.getByRole("row").filter({ hasText: name });
  const editA = rowOf(a.name).getByRole("button", { name: "Edit" });
  await expect(editA).toBeVisible();

  // Along the row and back; down a row and back up.
  await editA.focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    rowOf(a.name).getByRole("button", { name: "New invitation" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(editA).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(editA).not.toBeFocused();
  await expect(page.locator(":focus")).toHaveText("Edit");
  await page.keyboard.press("ArrowUp");
  await expect(editA).toBeFocused();
  await page.keyboard.press("Home");
  await expect(page.locator(":focus")).toHaveText("Edit");

  // Delete on a row presses its Delete button, which asks first.
  page.once("dialog", (d) => void d.accept());
  await rowOf(b.name).getByRole("button", { name: "Edit" }).focus();
  await page.keyboard.press("Delete");
  await expect(rowOf(b.name)).toHaveCount(0);
  await expect(rowOf(a.name)).toHaveCount(1);

  // The tabs: Right to Groups, Enter shows it; New group focuses its
  // first field, Cancel gives focus back to the button.
  const users = page.getByRole("tab", { name: "Users" });
  await users.focus();
  await page.keyboard.press("ArrowRight");
  const groups = page.getByRole("tab", { name: "Groups" });
  await expect(groups).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tabpanel", { name: "Groups" })).toBeVisible();
  const newGroup = page.getByRole("button", { name: "New group" });
  await newGroup.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("form.box input").first()).toBeFocused();
});
