// The file panel lists the maps opened lately and the files bookmarked
// with the star, for the user wherever they sign in. On the server with
// accounts, as both are kept per user.

import { expect, test } from "./test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { mapOf, newContext } from "./layout";

test("recent maps and bookmarks are listed in the file panel", async ({
  browser,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, "marks");
  const context = await newContext(browser);
  const page = await context.newPage();
  const setup = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "bookmarks test password" },
  });
  expect(setup.ok(), await setup.text()).toBe(true);

  const open = async (path: string) => {
    await page.goto(`${ACCOUNTS}/#file=${encodeURIComponent(path)}`);
    await expect(mapOf(page, path)).toBeVisible();
  };
  const recent = page.getByRole("list", { name: "Recent maps" });
  const marks = page.getByRole("list", { name: "Bookmarks" });

  await open("maps/test/start");
  await expect(recent.getByRole("button")).toHaveText([/^start/]);
  // The star bookmarks the file.
  const star = page.locator(".viewbar").getByRole("button", {
    name: "Bookmark",
  });
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/me/settings/files.bookmarks") &&
      r.request().method() === "PUT",
  );
  await star.click();
  expect((await saved).status()).toBe(204);
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(marks.getByRole("button", { name: /^start/ })).toBeVisible();

  // Another map goes first among the recent ones, and stays after a
  // reload.
  await open("maps/test/dest");
  await expect(recent.getByRole("button")).toHaveText([/^dest/, /^start/]);
  await page.reload();
  await expect(recent.getByRole("button")).toHaveText([/^dest/, /^start/]);

  // A bookmark opens its file; its × takes it away.
  await marks.getByRole("button", { name: /^start/ }).click();
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Fstart/);
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await marks
    .getByRole("button", { name: "Remove the bookmark of maps/test/start" })
    .click();
  await expect(marks).toHaveCount(0);
  await expect(star).toHaveAttribute("aria-pressed", "false");

  // Ctrl+K finds the recent maps too.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("test/dest");
  await expect(
    page.getByRole("dialog").getByText("Recent map", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await recent.getByRole("button").first().waitFor();
  await page.getByRole("button", { name: "Forget these" }).click();
  await expect(recent).toHaveCount(0);
  await context.close();
});
