// Crossfire Creator served under a path, as behind nginx at /crossfire-creator/: the client's
// assets and API calls, and GitHub sign-in (its callback URL, cookies and
// the way back), against the third server in e2e/server.mjs.

import { expect, test } from "./test";
import { mapOf } from "./layout";

const port = Number(process.env.E2E_PORT ?? 8790);
const SUBPATH = `http://localhost:${port + 3}/crossfire-creator`;

test("signing in with GitHub under /crossfire-creator/", async ({ page }) => {
  const name = `sub${Date.now().toString(36)}`;
  // Without the slash, the proxy sends the browser on to /crossfire-creator/.
  await page.goto(SUBPATH);
  await expect(page).toHaveURL(`${SUBPATH}/`);
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveTitle("Fake GitHub");
  await page.getByLabel("Fake GitHub user").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  // Back at /crossfire-creator/, signed in as a new user named after the login.
  await expect(page.getByText(`${name} Hub`, { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/crossfire-creator/");
  // The API works through the path: a map opens and is drawn.
  const map = page.waitForResponse(
    (r) => r.url().startsWith(`${SUBPATH}/api/v1/map/`) && r.ok(),
  );
  await page.goto(
    `${SUBPATH}/#file=${encodeURIComponent("maps/test/history")}`,
  );
  await map;
  await expect(mapOf(page, "maps/test/history")).toBeVisible();
  await expect(page.getByText(/^\d+ × \d+, \d+ objects$/)).toBeVisible();
  await expect(page.locator(".scroll canvas")).toBeVisible();
  // A reload keeps the session (its cookie's path is /crossfire-creator/).
  await page.reload();
  await expect(page.getByText(`${name} Hub`, { exact: true })).toBeVisible();
});
