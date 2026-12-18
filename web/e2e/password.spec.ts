// Signing in with a password, in a real browser, against the e2e server
// with accounts: success, a wrong password, signing out, and the limit on
// failed sign-ins.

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
  await expect(page.getByRole("alert")).toHaveText(
    "wrong user name or password",
  );
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await fillAndSubmit(page, `${user.name}-nobody`, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText(
    "wrong user name or password",
  );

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

test("after five failed sign-ins the sixth is refused, even with the right password", async ({
  page,
}) => {
  const user = await userWithPassword("lock");
  await page.goto(ACCOUNTS);
  for (let i = 0; i < 5; i++) {
    await fillAndSubmit(page, user.name, `wrong ${i}`);
    await expect(page.getByRole("alert")).toHaveText(
      "wrong user name or password",
    );
  }
  await fillAndSubmit(page, user.name, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText(
    "too many failed sign-ins; wait 15 minutes",
  );
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  // Other users are not affected.
  const other = await userWithPassword("lock-other");
  await fillAndSubmit(page, other.name, PASSWORD);
  await openMenu(page);
  await expect(page.getByText(other.name, { exact: true })).toBeVisible();
});
