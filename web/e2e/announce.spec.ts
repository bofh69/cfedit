// Announcements, against the e2e server with accounts: an administrator
// writes one, and a user finds it under Notifications.

import { expect, test } from "./test";
import { ACCOUNTS, adminApi, invite, signInAsAdmin } from "./accounts";
import { newContext } from "./layout";

test("an administrator's announcement reaches a user", async ({
  page,
  browser,
}) => {
  const user = await invite(await adminApi(), "told");
  // Tests in other browsers run on the same server: a text of its own.
  const text = `Maintenance tonight, ${user.name}.`;

  await signInAsAdmin(page);
  await page.goto(`${ACCOUNTS}/#admin=announce`);
  await page.getByLabel("Message").fill(text);
  // The e2e server has no [mail].
  const email = page.getByLabel("Also send it by e-mail");
  await expect(email).not.toBeChecked();
  await expect(email).toBeDisabled();
  await page.getByRole("button", { name: "Send announcement" }).click();
  await expect(page.getByRole("status")).toContainText("Sent to");
  await expect(page.getByLabel("Message")).toHaveValue("");

  const context = await newContext(browser);
  const theirs = await context.newPage();
  const res = await theirs.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "announce test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await theirs.goto(ACCOUNTS);
  await theirs
    .getByRole("button", { name: /^Notifications, \d+ unread/ })
    .click();
  const item = theirs
    .getByRole("list", { name: "Notifications, newest first" })
    .getByRole("listitem")
    .filter({ hasText: text });
  await expect(item).toContainText("Announcement from");
  await expect(item).toContainText("Unread");

  // Clicking it marks it read, and stays in the list.
  await item.getByRole("button").click();
  await expect(item).not.toContainText("Unread");
  await expect(item).toBeVisible();
  await context.close();
});
