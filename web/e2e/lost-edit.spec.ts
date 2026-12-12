// A user who loses `edit` on a path keeps their copy of it, read-only:
// the copy editor offers no saving or restoring, the map takes no edits,
// and the copy list says so. Discard is still there.

import { expect, test } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";

test("a copy is read-only once edit is taken away", async ({ page }) => {
  const admin = await adminApi();
  const user = await invite(admin, "lost");
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "lost edit password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  const made = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/start" },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = (await made.json()) as { id: number };

  // With edit, the copy can be saved.
  await page.goto(`${ACCOUNTS}/#copy=${id}`);
  await expect(
    page.getByRole("button", { name: "Save a version…" }),
  ).toBeVisible();

  const deny = await admin.send("POST", "/api/v1/grants", {
    user_id: user.id,
    pattern: "maps/test/**",
    permissions: ["edit"],
    effect: "deny",
  });
  expect(deny.status(), await deny.text()).toBe(201);

  await page.reload();
  await expect(page.getByText(/no longer have edit access/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save a version…" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Restore" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Discard this copy" }),
  ).toBeVisible();
  // The text can be read, not changed.
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await expect(page.getByLabel("File text")).not.toBeEditable();
  // The copy list marks it.
  await expect(page.locator(".copies").getByText(/read-only/)).toBeVisible();
});
