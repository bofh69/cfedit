// Passkeys in a real browser, against the e2e server with accounts: finish
// an invitation with a passkey, manage passkeys, sign in with the button
// and through autofill, and lose a passkey an administrator cleared.
// Chromium only: it has a virtual authenticator.

import { expect, test, type Page } from "./test";
import { ACCOUNTS, adminApi, invite, virtualAuthenticator } from "./accounts";
import { openMenu } from "./layout";

test.skip(
  ({ browserName }) => browserName !== "chromium",
  "virtual authenticators are Chromium only",
);
// They share the server's first administrator.
test.describe.configure({ mode: "serial" });

/** The header's Passkeys link, shown once signed in. */
const passkeysLink = (page: Page) =>
  page.getByRole("button", { name: "Passkeys", exact: true });

/** Turns the browser's passkey autofill off or back on. */
async function setAutofill(page: Page, on: boolean) {
  await page.evaluate((on) => {
    const pkc = PublicKeyCredential as unknown as {
      isConditionalMediationAvailable: () => Promise<boolean>;
      __real?: () => Promise<boolean>;
    };
    pkc.__real ??= pkc.isConditionalMediationAvailable;
    pkc.isConditionalMediationAvailable = on ? pkc.__real : async () => false;
  }, on);
}

test("an invitation finishes with a passkey, which signs in", async ({
  page,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, "pk");
  const device = await virtualAuthenticator(page);

  // Finish the invitation with a passkey instead of a password.
  await page.goto(`${ACCOUNTS}/#setup=${user.token}`);
  await page.getByRole("button", { name: "Use a passkey instead" }).click();
  await openMenu(page);
  await expect(passkeysLink(page)).toBeVisible();
  await expect(page.getByText(user.name, { exact: true })).toBeVisible();
  expect(await device.count()).toBe(1);
  // No password yet, so the menu offers to set one.
  await openMenu(page);
  await expect(
    page.getByRole("button", { name: "Set a password" }),
  ).toBeVisible();

  // The Passkeys dialog: the only passkey cannot be removed; the same
  // device cannot register twice; renaming works.
  await openMenu(page);
  await passkeysLink(page).click();
  const dialog = page.getByRole("dialog", { name: "Passkeys" });
  await expect(
    dialog.getByRole("listitem").getByText(/passkey$/),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Remove" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Add a passkey" }).click();
  await expect(
    dialog.getByText("This passkey is already registered here."),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Rename" }).click();
  await dialog.getByLabel("Passkey name").fill("Desk key");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Desk key")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  // Sign out and in with the button (autofill off, or it would sign in
  // by itself: the virtual authenticator answers at once).
  await setAutofill(page, false);
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await openMenu(page);
  await expect(passkeysLink(page)).toBeVisible();

  // With autofill on, signing out offers the passkey in the user name's
  // suggestions, and picking it signs in.
  await setAutofill(page, true);
  const login = page.waitForResponse((r) =>
    r.url().endsWith("/api/v1/auth/passkey/login"),
  );
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  expect((await login).status()).toBe(200);
  await openMenu(page);
  await expect(passkeysLink(page)).toBeVisible();

  // The administrator sees the passkey and clears it (a lost device).
  const users = (await (await admin.get("/api/v1/users")).json()) as {
    name: string;
    passkeys: number;
  }[];
  expect(users.find((u) => u.name === user.name)?.passkeys).toBe(1);
  const cleared = await admin.send(
    "DELETE",
    `/api/v1/users/${user.id}/passkeys`,
  );
  expect(cleared.ok()).toBe(true);
  await setAutofill(page, false);
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(
    page.getByText("this passkey is not registered here, or was removed"),
  ).toBeVisible();
});

test("a password user adds a passkey and drops the password", async ({
  page,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, "pw");
  await virtualAuthenticator(page);

  await page.goto(`${ACCOUNTS}/#setup=${user.token}`);
  await page.getByLabel("New password").fill("a good password");
  await page.getByLabel("The same password again").fill("a good password");
  await page.getByRole("button", { name: "Set password and sign in" }).click();
  await openMenu(page);
  await expect(
    page.getByRole("button", { name: "Change password" }),
  ).toBeVisible();

  await openMenu(page);
  await passkeysLink(page).click();
  const dialog = page.getByRole("dialog", { name: "Passkeys" });
  await expect(dialog.getByText("You have no passkeys yet.")).toBeVisible();
  await dialog.getByLabel("Name for the new passkey").fill("Laptop");
  await dialog.getByRole("button", { name: "Add a passkey" }).click();
  await expect(dialog.getByText("Added “Laptop”.")).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await dialog
    .getByRole("button", { name: "Remove my password and use passkeys only" })
    .click();
  await expect(dialog.getByText("Your password is removed.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await openMenu(page);
  await expect(
    page.getByRole("button", { name: "Set a password" }),
  ).toBeVisible();

  // The password no longer signs in; the passkey does.
  await setAutofill(page, false);
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("User name").fill(user.name);
  await page.getByLabel("Password").fill("a good password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Held back on purpose, and slow in a debug build (see password.spec.ts).
  await expect(page.getByText("wrong user name or password")).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await openMenu(page);
  await expect(passkeysLink(page)).toBeVisible();
});
