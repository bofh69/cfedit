// The About dialog, from the account menu and the command palette, on
// the single-user e2e server.

import { expect, test } from "./test";
import { openMenu } from "./layout";

test("the account menu opens About, with the credits", async ({ page }) => {
  await page.goto("/");
  await openMenu(page);
  await page.getByRole("button", { name: "About CF Creator" }).click();
  const dialog = page.getByRole("dialog", { name: "About CF Creator" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "GNU General Public License, version 2" }),
  ).toHaveAttribute("href", /\/LICENSE$/);
  const browser = dialog.getByRole("region", { name: "In the browser" });
  await expect(
    browser.getByRole("link", { name: "CodeMirror" }),
  ).toHaveAttribute("href", "https://codemirror.net/");
  await expect(
    dialog
      .getByRole("region", { name: "On the server" })
      .getByRole("link", { name: "SQLite" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // The command palette has it too.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("About");
  await page.getByRole("option", { name: /About CF Creator/ }).click();
  await expect(dialog).toBeVisible();
});
