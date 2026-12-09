// The map checks can be turned off in the View menu, and stay off for the
// user: after a reload, and in another browser they sign in from.

import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";

const PASSWORD = "check settings password";

async function openStart(page: Page) {
  await page.goto(`${ACCOUNTS}/#file=${encodeURIComponent("maps/test/start")}`);
  await expect(
    page.getByRole("heading", { name: "maps/test/start" }),
  ).toBeVisible();
}

/** The problems listed under the map, once the checks have run. */
async function problems(page: Page) {
  const list = page.locator("details.problems");
  await expect(list.locator("summary")).toHaveText(/^Problems: /);
  if (!(await list.evaluate((d) => (d as HTMLDetailsElement).open)))
    await list.locator("summary").click();
  return list;
}

test("checks turned off stay off for the user", async ({ page, browser }) => {
  const admin = await adminApi();
  const user = await invite(admin, "checks");
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: PASSWORD },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await openStart(page);
  await expect(await problems(page)).toContainText("not absolute");

  await page.getByRole("button", { name: "View" }).first().click();
  const exits = page
    .getByRole("group", { name: "View settings" })
    .getByRole("checkbox", { name: "Exit paths that are not absolute" });
  await expect(exits).toBeChecked();
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/me/settings/checks.off") &&
      r.request().method() === "PUT",
  );
  await exits.uncheck();
  expect((await saved).status()).toBe(204);
  await page.keyboard.press("Escape");
  // Both of the map's warnings are exit paths that are not absolute.
  await expect(page.locator("details.problems")).toHaveCount(0);

  // After a reload...
  const loaded = page.waitForResponse((r) =>
    r.url().endsWith("/api/v1/me/settings"),
  );
  await page.reload();
  await openStart(page);
  await loaded;
  await page.getByRole("button", { name: "View" }).first().click();
  await expect(
    page
      .getByRole("group", { name: "View settings" })
      .getByRole("checkbox", { name: "Exit paths that are not absolute" }),
  ).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.locator("details.problems")).toHaveCount(0);

  // ...and in another browser.
  const other = await browser.newContext();
  const page2 = await other.newPage();
  const login = await page2.request.post(`${ACCOUNTS}/api/v1/auth/login`, {
    data: { name: user.name, password: PASSWORD },
  });
  expect(login.ok(), await login.text()).toBe(true);
  await openStart(page2);
  await page2.getByRole("button", { name: "View" }).first().click();
  await expect(
    page2
      .getByRole("group", { name: "View settings" })
      .getByRole("checkbox", { name: "Exit paths that are not absolute" }),
  ).not.toBeChecked();
  await other.close();
});

test("a View menu taller than the window scrolls, by keyboard and wheel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await page.goto(`/#file=${encodeURIComponent("maps/test/start")}`);
  await expect(
    page.getByRole("heading", { name: "maps/test/start" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "View", exact: true }).click();
  const panel = page.getByRole("group", { name: "View settings" });
  // It fits in the window, and scrolls inside.
  const box = (await panel.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(420);
  expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
    true,
  );

  // Each check says more about itself as its tooltip.
  const last = panel.getByRole("checkbox", {
    name: "NPC @match dialogue syntax",
  });
  await expect(last).toHaveAttribute("title", /@reply or @question/);

  // Tab reaches the last check, and shows it.
  for (let i = 0; i < 40; i++) {
    if (await last.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(panel).toBeVisible();

  // The wheel goes back to the top, and down to the end again.
  await panel.hover();
  await page.mouse.wheel(0, -5000);
  await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(last).not.toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, 5000);
  await expect(last).toBeInViewport({ ratio: 1 });
});
