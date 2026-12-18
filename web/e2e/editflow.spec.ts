// The editing journey, start to finish: start a copy of a map from the
// viewer, edit it, save a version, open it again and find the edit there,
// undo after saving and save again. The map is the fixture
// maps/test/journey-<browser> (e2e/server.mjs): 4×3 of grass with a
// wall at 3,2.

import { expect, test, type APIRequestContext, type Page } from "./test";

/** The arches on tile (x, y) of a map file's text, bottom first. */
function archesAt(text: string, x: number, y: number): string[] {
  const out: string[] = [];
  for (const block of text.split(/^arch /m).slice(2)) {
    const ox = Number(/^x (\d+)$/m.exec(block)?.[1] ?? 0);
    const oy = Number(/^y (\d+)$/m.exec(block)?.[1] ?? 0);
    if (ox === x && oy === y) out.push(block.split("\n")[0]!.trim());
  }
  return out;
}

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page
    .locator(".page:not([hidden]) .scroll .area")
    .boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

/** Throws away the user's copy of `path`, left by an earlier run. */
async function noCopy(request: APIRequestContext, path: string) {
  const res = await request.post("/api/v1/copies", { data: { path } });
  const body = (await res.json()) as { id?: number; copy_id?: number };
  await request.delete(`/api/v1/copies/${body.id ?? body.copy_id}`);
}

test("start a copy, edit, save, reload, undo and save again", async ({
  page,
  request,
}, info) => {
  const path = `maps/test/journey-${info.project.name}`;
  await noCopy(request, path);

  // Open the map in the viewer and start a copy with Edit.
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#file=${encodeURIComponent(path)}`);
  await index;
  await page
    .getByRole("button", { name: /^Edit \(start a private copy\)/ })
    .click();
  await expect(page).toHaveURL(/#copy=\d+/);
  const id = Number(/#copy=(\d+)/.exec(page.url())![1]);
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await expect(page.getByText("All changes saved")).toBeVisible();
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  const undo = tools.getByRole("button", { name: /^Undo/ });
  await expect(undo).toBeDisabled();

  // Paint the wall, picked at 3,2, on 0,0 and 1,0.
  await tools.getByRole("button", { name: /^Pick/ }).click();
  const wall = await tile(page, 4, 3, 2);
  await page.mouse.click(wall.x, wall.y);
  await tools.getByRole("button", { name: /^Paint/ }).click();
  for (const x of [0, 1]) {
    const at = await tile(page, 4, x, 0);
    await page.mouse.click(at.x, at.y);
  }
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  // Nothing is in the saved version until it is saved.
  const content = async () =>
    (await request.get(`/api/v1/copies/${id}/content`)).text();
  const versions = async () =>
    (
      (await (await request.get(`/api/v1/copies/${id}`)).json()) as {
        versions: { number: number; message: string }[];
      }
    ).versions;
  expect(archesAt(await content(), 0, 0)).toEqual(["grass"]);

  // Save a version with a message.
  await page.getByRole("button", { name: "Save a version…" }).click();
  const dialog = page.getByRole("dialog", { name: "Save a version" });
  await dialog.getByLabel("Version message").fill("Two walls");
  await dialog.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  let text = await content();
  expect(archesAt(text, 0, 0)).toEqual(["grass", "wall"]);
  expect(archesAt(text, 1, 0)).toEqual(["grass", "wall"]);
  expect(archesAt(text, 2, 0)).toEqual(["grass"]);
  let saved = await versions();
  expect(saved.map((v) => v.number)).toEqual([2, 1]);
  expect(saved[0]!.message).toBe("Two walls");

  // The edit is still there when the copy is opened afresh.
  const again = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.reload();
  await again;
  await expect(map).toBeVisible();
  await expect(page.getByText("All changes saved")).toBeVisible();
  await expect(undo).toBeDisabled();
  // Not just the saved text: the editor's map has the walls too, as the
  // tile list of the Select tool shows.
  await tools.getByRole("button", { name: /^Select/ }).click();
  const walled = await tile(page, 4, 1, 0);
  await page.mouse.click(walled.x, walled.y);
  await expect(page.getByRole("heading", { name: "Tile 1, 0" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^wall/ })).toBeVisible();
  const bare = await tile(page, 4, 2, 0);
  await page.mouse.click(bare.x, bare.y);
  await expect(page.getByRole("heading", { name: "Tile 2, 0" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^wall/ })).toHaveCount(0);

  // Erase a wall, undo the erasing (the saved version stays what it was),
  // erase it again and save: a third version without that wall.
  await tools.getByRole("button", { name: /^Erase/ }).click();
  const first = await tile(page, 4, 0, 0);
  await page.mouse.click(first.x, first.y);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await undo.click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  await expect(undo).toBeDisabled();
  await page.mouse.click(first.x, first.y);
  await map.focus();
  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  text = await content();
  expect(archesAt(text, 0, 0)).toEqual(["grass"]);
  expect(archesAt(text, 1, 0)).toEqual(["grass", "wall"]);
  saved = await versions();
  expect(saved.map((v) => v.number)).toEqual([3, 2, 1]);

  await request.delete(`/api/v1/copies/${id}`);
});

test("an edit undone after saving is a change to save again", async ({
  page,
  request,
}, info) => {
  // A new file, so as not to meet the copy of the other test.
  const text = await (
    await request.get(`/api/v1/content/maps/test/journey-${info.project.name}`)
  ).text();
  const res = await request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-editflow-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  const tools = page.getByRole("toolbar", { name: "Map tools" });
  const undo = tools.getByRole("button", { name: /^Undo/ });
  const saveState = page.getByText(/^(All changes saved|Unsaved changes)$/);

  // Delete the wall at 3,2 and save.
  const wall = await tile(page, 4, 3, 2);
  await page.mouse.click(wall.x, wall.y);
  await page.keyboard.press("Delete");
  await expect(saveState).toHaveText("Unsaved changes");
  await map.focus();
  await page.keyboard.press("Control+s");
  await expect(saveState).toHaveText("All changes saved");
  const content = async () =>
    (await request.get(`/api/v1/copies/${id}/content`)).text();
  expect(archesAt(await content(), 3, 2)).toEqual(["grass"]);

  // Undoing the deletion goes back past the saved version: unsaved again.
  await undo.click();
  await expect(saveState).toHaveText("Unsaved changes");
  await expect(undo).toBeDisabled();
  expect(archesAt(await content(), 3, 2)).toEqual(["grass"]);
  await page.keyboard.press("Control+s");
  await expect(saveState).toHaveText("All changes saved");
  expect(archesAt(await content(), 3, 2)).toEqual(["grass", "wall"]);

  await request.delete(`/api/v1/copies/${id}`);
});
