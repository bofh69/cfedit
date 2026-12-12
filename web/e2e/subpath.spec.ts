// cfedit served under a path, as behind nginx at /cfedit/: the client's
// assets and API calls, and GitHub sign-in (its callback URL, cookies and
// the way back), against the third server in e2e/server.mjs.

import { expect, test } from "@playwright/test";
import { mapOf } from "./layout";

const port = Number(process.env.E2E_PORT ?? 8790);
const SUBPATH = `http://localhost:${port + 3}/cfedit`;

test("signing in with GitHub under /cfedit/", async ({ page }) => {
  const name = `sub${Date.now().toString(36)}`;
  // Without the slash, the proxy sends the browser on to /cfedit/.
  await page.goto(SUBPATH);
  await expect(page).toHaveURL(`${SUBPATH}/`);
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveTitle("Fake GitHub");
  await page.getByLabel("Fake GitHub user").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  // Back at /cfedit/, signed in as a new user named after the login.
  await expect(page.getByText(`${name} Hub`, { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/cfedit/");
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
  // A reload keeps the session (its cookie's path is /cfedit/).
  await page.reload();
  await expect(page.getByText(`${name} Hub`, { exact: true })).toBeVisible();
});
