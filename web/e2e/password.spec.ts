// Signing in with a password, in a real browser, against the e2e server
// with accounts: success, a wrong password, signing out, and the delay on
// wrong passwords.

import { expect, request, test, type Page } from "./test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { openMenu } from "./layout";

const PASSWORD = "correct horse battery";

/** An invited user who has chosen a password (through the API). */
async function userWithPassword(prefix: string) {
  const user = await invite(await adminApi(), prefix);
  const ctx = await request.newContext({ baseURL: ACCOUNTS });
  const res = await ctx.post("/api/v1/auth/setup", {
    data: { token: user.token, password: PASSWORD },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await ctx.dispose();
  return user;
}

async function fillAndSubmit(page: Page, name: string, password: string) {
  await page.getByLabel("User name").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/**
 * Waits for the answer to a wrong password. The server holds it back on
 * purpose, and its debug build is slow to check passwords, so on a busy
 * machine it can take longer than the usual 5 s.
 */
async function expectRefused(page: Page) {
  await expect(page.getByRole("alert")).toHaveText(
    "wrong user name or password",
    { timeout: 15_000 },
  );
}

test("a password signs in, a wrong one does not, and signing out signs out", async ({
  page,
}) => {
  const user = await userWithPassword("pw");
  await page.goto(ACCOUNTS);

  // Passkeys are recommended, with where to get something that keeps them.
  await expect(page.getByText("We recommend passkeys")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "these credential managers" }),
  ).toHaveAttribute(
    "href",
    "https://whatarepasskeys.info/?ref=passkeys.dev#credential-managers",
  );

  // A wrong password is refused, with the same message for a wrong name.
  await fillAndSubmit(page, user.name, "not the password");
  await expectRefused(page);
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await fillAndSubmit(page, `${user.name}-nobody`, PASSWORD);
  await expectRefused(page);

  // The right one signs in, and the session lasts across a reload.
  await fillAndSubmit(page, user.name, PASSWORD);
  await openMenu(page);
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();
  const me = await page.request.get(`${ACCOUNTS}/api/v1/auth/me`);
  expect(((await me.json()) as { name: string }).name).toBe(user.name);
  await page.reload();
  await openMenu(page);
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();

  // Signing out ends the session on the server too.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("User name")).toBeVisible();
  const after = await page.request.get(`${ACCOUNTS}/api/v1/auth/me`);
  expect(after.status()).toBe(401);
  const files = await page.request.get(`${ACCOUNTS}/api/v1/files`);
  expect(files.status()).toBe(401);
});

test("wrong passwords are held back, but the right one still signs in", async ({
  page,
}) => {
  const user = await userWithPassword("slow");
  await page.goto(ACCOUNTS);
  // The answers wait 1 s and then 2 s; the button is busy meanwhile.
  for (let i = 0; i < 2; i++) {
    await fillAndSubmit(page, user.name, `wrong ${i}`);
    await expectRefused(page);
  }
  await fillAndSubmit(page, user.name, PASSWORD);
  await openMenu(page);
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();
});
