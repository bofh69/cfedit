// Signing in with an OpenID Connect provider, against the e2e server with
// accounts and its fake provider (e2e/fake-oidc.mjs): finish an invitation
// with it, sign in with the button, link and unlink an account from the
// Linked accounts dialog, see why a sign-in was refused, and sign in with
// the fake GitHub, which makes a new user.

import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { openMenu } from "./layout";

// They share the server's first administrator.
test.describe.configure({ mode: "serial" });

/** Plays the provider's sign-in page as `user`. */
async function atProvider(page: Page, user: string) {
  await expect(page).toHaveTitle("Fake SSO");
  await page.getByLabel("Fake SSO user").fill(user);
  await page.getByRole("button", { name: "Continue" }).click();
}

const linkedLink = (page: Page) =>
  page.getByRole("button", { name: "Linked accounts", exact: true });

test("an invitation finishes with the provider, which then signs in", async ({
  page,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, "sso");

  await page.goto(`${ACCOUNTS}/#setup=${user.token}`);
  await page.getByRole("button", { name: "Use Fake SSO instead" }).click();
  await atProvider(page, user.name);
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();
  // The used setup link is not put back in the address.
  await expect(page).toHaveURL(`${ACCOUNTS}/`);
  await openMenu(page);
  await expect(
    page.getByRole("button", { name: "Set a password" }),
  ).toBeVisible();

  // The linked account is listed; as the only way in it cannot go.
  await openMenu(page);
  await linkedLink(page).click();
  const dialog = page.getByRole("dialog", { name: "Linked accounts" });
  await expect(dialog.getByText(`(${user.name}@example.org)`)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Unlink" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Close" }).click();

  // Sign out, and in again with the button, from the keyboard.
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  const button = page.getByRole("button", { name: "Sign in with Fake SSO" });
  await button.focus();
  await page.keyboard.press("Enter");
  await atProvider(page, user.name);
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();

  const users = (await (await admin.get("/api/v1/users")).json()) as {
    name: string;
    identities: number;
  }[];
  expect(users.find((u) => u.name === user.name)?.identities).toBe(1);
});

test("a password user links an account, and unlinks it", async ({ page }) => {
  const admin = await adminApi();
  const user = await invite(admin, "link");
  await page.goto(`${ACCOUNTS}/#setup=${user.token}`);
  await page.getByLabel("New password").fill("a good password");
  await page.getByLabel("The same password again").fill("a good password");
  await page.getByRole("button", { name: "Set password and sign in" }).click();
  await openMenu(page);
  await expect(linkedLink(page)).toBeVisible();

  // Not linked yet: the provider's sign-in is refused, and says why.
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with Fake SSO" }).click();
  await atProvider(page, user.name);
  await expect(page.getByRole("alert")).toContainText("is not linked");

  // Cancelling at the provider says so too.
  await page.getByRole("button", { name: "Sign in with Fake SSO" }).click();
  await expect(page).toHaveTitle("Fake SSO");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alert")).toContainText("The user cancelled");

  // Sign in with the password and link the account.
  await page.getByLabel("User name").fill(user.name);
  await page.getByLabel("Password").fill("a good password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await openMenu(page);
  await linkedLink(page).click();
  let dialog = page.getByRole("dialog", { name: "Linked accounts" });
  await expect(
    dialog.getByText("You have no linked accounts yet."),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Link a Fake SSO account" }).click();
  await atProvider(page, user.name);
  // Back with the dialog open and the account in it.
  dialog = page.getByRole("dialog", { name: "Linked accounts" });
  await expect(
    dialog.getByText("Your Fake SSO account is linked."),
  ).toBeVisible();
  await expect(dialog.getByText(`(${user.name}@example.org)`)).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  // Now it signs in.
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with Fake SSO" }).click();
  await atProvider(page, user.name);
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();

  // Unlink it (the password is still there).
  await openMenu(page);
  await linkedLink(page).click();
  dialog = page.getByRole("dialog", { name: "Linked accounts" });
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "Unlink" }).click();
  await expect(
    dialog.getByText("Unlinked your Fake SSO account."),
  ).toBeVisible();
  await expect(
    dialog.getByText("You have no linked accounts yet."),
  ).toBeVisible();
});

test("signing in with GitHub makes a new user", async ({ page }) => {
  const name = `gh${Date.now().toString(36)}`;
  await page.goto(`${ACCOUNTS}/`);
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveTitle("Fake GitHub");
  await page.getByLabel("Fake GitHub user").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  // Named after the GitHub login; the account is linked.
  await expect(page.getByText(`${name} Hub`, { exact: true })).toBeVisible();
  await openMenu(page);
  await linkedLink(page).click();
  const dialog = page.getByRole("dialog", { name: "Linked accounts" });
  await expect(dialog.getByText(`(${name}@example.org)`)).toBeVisible();
});
