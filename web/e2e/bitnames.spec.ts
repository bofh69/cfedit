// Names for the values of bit fields (attacktype, material, …) and
// attack_movement: notes and completion in the text editor, on a copy
// of the fixture map test/pasture.

import { expect, test } from "@playwright/test";

test("the text editor names bits and completes them as numbers", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/pasture")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-bits-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await page.getByRole("button", { name: "Text", exact: true }).click();
  const box = page.getByRole("textbox", { name: "File text" });
  await expect(box).toBeEditable();

  // A new object: its attack type picked by name, written as a number.
  await box.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("arch chest\nattacktype ");
  await page.getByRole("option", { name: /^fire/ }).click();
  await page.keyboard.type(" co");
  await page.getByRole("option", { name: /^cold/ }).click();
  // How it moves: one half of attack_movement picked, the other kept.
  await page.keyboard.type("\nattack_movement 5 ");
  await page
    .getByRole("option", { name: /^walks a new random way each step/ })
    .click();
  await expect(
    page.locator(".cm-value-hint", { hasText: "rushes" }),
  ).toHaveText("rushes at the enemy; walks a new random way each step");
  await page.keyboard.type("\nend\n");
  await expect(
    page.locator(".cm-line", { hasText: /^attacktype 20/ }),
  ).toBeVisible();
  await expect(
    page.locator(".cm-value-hint", { hasText: "fire, cold" }),
  ).toBeVisible();

  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(saved).toContain(
    "arch chest\nattacktype 20\nattack_movement 117\nend",
  );
});

test("the attribute form picks attack movement by name", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/pasture")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-bitform-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeVisible();

  // The pacing chest at 2,1 (attack_movement 64).
  await page.keyboard.press("g");
  for (const k of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowDown"])
    await page.keyboard.press(k);
  await page.getByRole("button", { name: "Form", exact: true }).click();
  const moves = page.getByLabel("until it sees an enemy");
  await expect(moves).toHaveValue("64");
  await expect(page.getByLabel("fights")).toHaveValue("0");
  await moves.selectOption("walks in a small circle");

  // The raw view shows the new number, and what it means.
  await page.getByRole("button", { name: "Raw", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "attack_movement", exact: true }),
  ).toHaveValue("32");
  await expect(
    page.getByText("walks at the enemy and hits it; walks in a small circle"),
  ).toBeVisible();
});

test("a flag unchecked in the form stays where it was", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-formorder-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeVisible();

  // The cart at 3,0, whose arch sets no_pick.
  await page.keyboard.press("g");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Form", exact: true }).click();
  const box = page.locator("#f-no_pick");
  await expect(box).toBeChecked();
  /** The group heading above the no_pick row. */
  const group = () =>
    box.evaluate((el) => {
      let row = el.closest("tr")?.previousElementSibling;
      while (row && !row.querySelector(".group"))
        row = row.previousElementSibling;
      return row?.textContent?.trim();
    });
  expect(await group()).toBe("From the arch");
  await box.uncheck();
  await expect(box).not.toBeChecked();
  expect(await group()).toBe("From the arch");
});
