// The map properties pane: every header key the server reads, in the
// editor and in the viewer. maps/test/start (e2e/server.mjs) is named
// "Start" and sets no darkness or shop keys.

import { expect, test } from "@playwright/test";
import { showPaneTab } from "./layout";

test("the editor sets any map property and refuses what cannot be kept", async ({
  page,
}, info) => {
  const name = `e2e-props-${info.project.name}-${Date.now()}`;
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: { path: `maps/test/${name}`, new: true, content: text },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeVisible();
  await showPaneTab(page, "Map properties");

  // The suggested difficulty is under the difficulty field, and describes it.
  await expect(
    page.getByRole("textbox", { name: "Map difficulty" }),
  ).toHaveAccessibleDescription("No monsters to suggest a difficulty from.");
  const rows = page.locator(".mapprops tr");
  const at = async (text: RegExp) =>
    (await rows.allInnerTexts()).findIndex((t) => text.test(t));
  expect(await at(/No monsters to suggest/)).toBe(
    (await at(/^Difficulty/)) + 1,
  );

  const darkness = page.getByRole("textbox", { name: "Map darkness" });
  await darkness.fill("300");
  await darkness.press("Enter");
  await expect(page.getByText(/Darkness must be from 0 to 255/)).toBeVisible();
  await expect(darkness).toHaveValue("");
  await darkness.fill("3");
  await darkness.press("Enter");
  await page.getByRole("checkbox", { name: "Map outdoor" }).check();
  // The shop's keys are folded away until one is set.
  await page.getByText("Shop", { exact: true }).click();
  const greed = page.getByRole("textbox", { name: "Map shopgreed" });
  await greed.fill("1.5");
  await greed.press("Enter");

  // The entry point is one field, x, y, set in one edit, and its button
  // selects the tile.
  const entry = page.getByRole("textbox", { name: "Map entry point" });
  await entry.fill("3");
  await entry.press("Enter");
  await expect(
    page.getByText(
      "Map entry point must be two whole numbers, x and y, such as 3, 7.",
    ),
  ).toBeVisible();
  await entry.fill("3 2");
  await entry.press("Enter");
  await expect(entry).toHaveValue("3, 2");
  await page.getByRole("button", { name: "Show the map entry point" }).click();
  await showPaneTab(page, "Tile");
  await expect(page.getByRole("heading", { name: "Tile 3, 2" })).toBeVisible();

  // Or it is picked on the map: a click, or the arrow keys and Enter.
  await showPaneTab(page, "Map properties");
  await page
    .getByRole("button", { name: "Pick the map entry point on the map" })
    .click();
  const picker = page.getByRole("dialog", {
    name: `Pick the map entry point on maps/test/${name}`,
  });
  await expect(
    picker.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(entry).toHaveValue("2, 2");

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await page.keyboard.press("Control+s");
  expect((await saved).ok()).toBe(true);
  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(after).toMatch(/^darkness 3$/m);
  expect(after).toMatch(/^outdoor 1$/m);
  expect(after).toMatch(/^shopgreed 1\.5$/m);
  expect(after).toMatch(/^enter_x 2$/m);
  expect(after).toMatch(/^enter_y 2$/m);

  await page.request.delete(`/api/v1/copies/${id}`);
});

test("the viewer shows the map's properties", async ({ page }) => {
  await page.goto(`/#file=${encodeURIComponent("maps/test/start")}`);
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\/start/ }),
  ).toBeVisible();
  await showPaneTab(page, "Map properties");
  const name = page.getByRole("textbox", { name: "Map name" });
  await expect(name).toHaveValue("Start");
  await expect(name).toHaveAttribute("readonly");
  // The map sets no entry point, so the server uses 0, 0.
  await expect(
    page.getByRole("textbox", { name: "Map entry point" }),
  ).toHaveCount(0);
  // Only the keys the map sets: it has no darkness.
  await expect(page.getByRole("textbox", { name: "Map darkness" })).toHaveCount(
    0,
  );
});

test("an exit's destination is one field whose button opens the map there", async ({
  page,
}) => {
  // The tower at 0,2 leads to 3,3 on maps/test/dest.
  await page.goto(`/#file=${encodeURIComponent("maps/test/start")}&x=0&y=2`);
  await showPaneTab(page, "Tile");
  const dest = page.getByRole("textbox", { name: "destination", exact: true });
  await expect(dest).toHaveValue("3, 3");
  await page.getByRole("button", { name: "Show the destination" }).click();
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest&x=3&y=3$/);
});

test("an exit's destination is picked on the map it leads to", async ({
  page,
}, info) => {
  const name = `e2e-pick-${info.project.name}-${Date.now()}`;
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: { path: `maps/test/${name}`, new: true, content: text },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  // The tower at 0,2 leads to 3,3 on maps/test/dest.
  await page.goto(`/#copy=${id}&x=0&y=2`);
  await showPaneTab(page, "Tile");
  const dest = page.getByRole("textbox", { name: "destination", exact: true });
  await expect(dest).toHaveValue("3, 3");
  await page
    .getByRole("button", { name: "Pick the destination on the map" })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Pick the destination on maps/test/dest",
  });
  const map = picker.getByRole("application", {
    name: /^Map maps\/test\/dest/,
  });
  await expect(map).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(picker.getByText("Tile 3, 2", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(dest).toHaveValue("3, 2");
  await expect(dest).toBeFocused();
  await page.request.delete(`/api/v1/copies/${id}`);
});
