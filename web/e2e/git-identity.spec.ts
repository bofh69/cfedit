// The git name and e-mail in the account menu, against the e2e server with
// accounts: a user sets them, and they are there the next time.

import { expect, test } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { openMenu } from "./layout";

test("a user sets their git name and e-mail", async ({ page }) => {
  const admin = await adminApi();
  const user = await invite(admin, "git");
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "git user password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await page.goto(ACCOUNTS);

  await openMenu(page);
  await page.getByRole("button", { name: "Git name and e-mail" }).click();
  const dialog = page.getByRole("dialog", { name: "Git name and e-mail" });
  await expect(dialog.getByLabel("Name")).toHaveValue("");
  await dialog.getByLabel("Name").fill("Gitta Tester");
  await dialog.getByLabel("E-mail").fill("not an address");
  await dialog.getByRole("button", { name: "Save" }).click();
  // The browser stops it first: not a valid address.
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByLabel("E-mail").fill("gitta@example.org");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Saved.");
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.reload();
  await openMenu(page);
  await page.getByRole("button", { name: "Git name and e-mail" }).click();
  await expect(dialog.getByLabel("Name")).toHaveValue("Gitta Tester");
  await expect(dialog.getByLabel("E-mail")).toHaveValue("gitta@example.org");
});
