// API tokens in a real browser, against the e2e server with accounts:
// make one in the account menu's dialog, use it as a Bearer token, and
// revoke it; and an administrator's token for Prometheus metrics.

import { expect, request, test } from "./test";
import { ACCOUNTS, adminApi, invite, signInAsAdmin } from "./accounts";
import { openMenu } from "./layout";

test("a token is made, used and revoked", async ({ page }) => {
  const admin = await adminApi();
  const user = await invite(admin, "tok");
  // Finishing the invitation signs the page in.
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "token user password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await page.goto(ACCOUNTS);

  await openMenu(page);
  await page.getByRole("button", { name: "API tokens" }).click();
  const dialog = page.getByRole("dialog", { name: "API tokens" });
  await expect(dialog.getByText("You have no API tokens.")).toBeVisible();
  // The name field has focus.
  await expect(dialog.getByLabel("Name")).toBeFocused();
  await page.keyboard.type("sync agent");
  await dialog.getByLabel("Path pattern 1").fill("maps/test/**");
  await dialog
    .getByRole("group", { name: "Permissions on pattern 1" })
    .getByLabel("edit")
    .check();
  await dialog.getByLabel("Expires").selectOption("30");
  await dialog.getByRole("button", { name: "Make the token" }).click();

  const shown = dialog.locator("#new-token");
  await expect(shown).toHaveValue(/^cfe_[0-9a-f]{64}$/);
  const token = await shown.inputValue();
  await expect(dialog.getByText("maps/test/**: read, edit")).toBeVisible();

  // The token acts for the user, within its scope.
  const api = await request.newContext({
    baseURL: ACCOUNTS,
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
  const me = await api.get("/api/v1/auth/me");
  expect(me.ok()).toBe(true);
  expect(((await me.json()) as { name: string }).name).toBe(user.name);
  const files = (await (await api.get("/api/v1/files")).json()) as {
    files: { path: string }[];
  };
  expect(files.files.length).toBeGreaterThan(0);
  expect(files.files.every((f) => f.path.startsWith("maps/test/"))).toBe(true);

  // Revoking it.
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "Revoke" }).click();
  await expect(dialog.getByText("You have no API tokens.")).toBeVisible();
  expect((await api.get("/api/v1/auth/me")).status()).toBe(401);
  await api.dispose();
});

test("an administrator makes a token for Prometheus metrics", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await page.goto(ACCOUNTS);

  await openMenu(page);
  await page.getByRole("button", { name: "API tokens" }).click();
  const dialog = page.getByRole("dialog", { name: "API tokens" });
  await dialog.getByLabel("Name").fill("prometheus");
  await dialog.getByLabel("For").selectOption("metrics");
  await dialog.getByRole("button", { name: "Make the token" }).click();
  const shown = dialog.locator("#new-token");
  await expect(shown).toHaveValue(/^cfe_[0-9a-f]{64}$/);
  const token = await shown.inputValue();
  await expect(
    dialog.getByText("Prometheus metrics only").first(),
  ).toBeVisible();

  const none = await request.newContext({ baseURL: ACCOUNTS });
  expect((await none.get("/metrics")).status()).toBe(401);
  await none.dispose();
  const api = await request.newContext({
    baseURL: ACCOUNTS,
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
  const metrics = await api.get("/metrics");
  expect(metrics.ok()).toBe(true);
  expect(await metrics.text()).toContain("# TYPE ");
  expect((await api.get("/api/v1/files")).status()).toBe(403);
  await api.dispose();
});
