// The Ctrl+K command palette: files, tiles, commands and arches, from
// the keyboard. Positions are those of maps/test/start (e2e/server.mjs).

import { expect, test, type Page } from "@playwright/test";
import { mapOf } from "./layout";

/** Opens the palette, types `text` and runs the first result. */
async function palette(page: Page, text: string, first?: RegExp | string) {
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", {
    name: "Search commands, files and arches",
  });
  await expect(box).toBeFocused();
  await box.fill(text);
  if (first)
    await expect(
      page.locator("#palette-results").getByRole("option", { selected: true }),
    ).toContainText(first);
  await page.keyboard.press("Enter");
  await expect(box).toBeHidden();
}

test("Ctrl+K opens files, goes to tiles, edits and paints", async ({
  page,
}) => {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto("/");
  await index;

  // A file by part of its name.
  await palette(page, "test big", "maps/test/big");
  await expect(mapOf(page, "maps/test/big")).toBeVisible();

  // A tile, typed as x, y: the viewer inspects it.
  await palette(page, "2, 2", "Go to tile 2, 2");
  await expect(page.locator("aside h3").first()).toHaveText(/Tile 2, 2/);
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\/big/ }),
  ).toBeFocused();

  // Escape closes it, and focus goes back.
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\/big/ }),
  ).toBeFocused();

  // The view's command: edit (or open the copy an earlier run made). Not
  // maps/test/start: another test needs it to have no copy.
  await palette(page, "edit", /^Edit/);
  await expect(page).toHaveURL(/#copy=\d+/);
});

test("Ctrl+K chooses an arch, goes to a tile and saves", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-palette-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  // An arch as the brush (Paint is chosen with it), a tile, and Space.
  await palette(page, "wall", /^wall\s*Arch$/);
  await palette(page, "5,1", "Go to tile 5, 1");
  await expect(map).toBeFocused();
  await page.keyboard.press(" ");

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await palette(page, "save a version", "Save a version");
  expect((await saved).ok()).toBe(true);
  const after = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(after).toMatch(/^arch wall\nx 5\ny 1\n/m);

  // The `?` list names Ctrl+K.
  await page.keyboard.press("?");
  await expect(
    page.getByRole("dialog", { name: "Keyboard shortcuts" }),
  ).toContainText("Ctrl+K");
});

test("the palette and the shortcuts close with a click beside them", async ({
  page,
}) => {
  await page.goto("/");
  const commands = page.getByRole("button", { name: "Commands" });
  const box = page.getByRole("combobox", {
    name: "Search commands, files and arches",
  });
  // Its button opens and closes it.
  await commands.click();
  await expect(box).toBeFocused();
  await commands.click();
  await expect(box).toBeHidden();

  // Another of the header's buttons closes it and does its own thing.
  await commands.click();
  await expect(box).toBeVisible();
  await page.getByRole("button", { name: "Shortcuts" }).click();
  await expect(box).toBeHidden();
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys).toBeVisible();
  // A click beside the shortcuts closes them.
  await page.mouse.click(5, 5);
  await expect(keys).toBeHidden();

  // A click on the page closes the palette; so does Escape.
  await commands.click();
  await expect(box).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(box).toBeHidden();
  await commands.click();
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
});
