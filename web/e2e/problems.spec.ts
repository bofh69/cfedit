// The Problems tab of the administration screen, against the e2e server
// with accounts: every commit there is made and nothing pushes, so there
// is nothing to look at, and "Administration" carries no count. (The
// server's tests cover failed commits and pushes.)

import { expect, test } from "@playwright/test";
import { ACCOUNTS, signInAsAdmin } from "./accounts";
import { openMenu } from "./layout";

test("administrators have a Problems tab", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto(ACCOUNTS);
  await openMenu(page);
  const admin = page.getByRole("button", { name: "Administration" });
  await expect(admin).toBeVisible();
  await expect(admin).toHaveAccessibleName("Administration");
  await admin.click();
  await page.getByRole("tab", { name: "Problems" }).click();
  await expect(page).toHaveURL(/#admin=problems$/);
  await expect(page.getByText("Nothing to look at")).toBeVisible();
});
