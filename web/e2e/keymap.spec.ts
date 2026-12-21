// The map editor's keys can be the user's own: the Gridarta preset moves
// the cursor with the numeric keypad, inserts with Insert and deletes with
// Delete, and any action can have a key added. On the server with
// accounts, as the keys are kept per user and the single user's are
// shared by every test.

import { expect, test, type Page } from "./test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { newContext } from "./layout";

/** Presses `key` `n` times. */
async function press(page: Page, key: string, n = 1) {
  for (let i = 0; i < n; i++) await page.keyboard.press(key);
}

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

test("the Gridarta keys and keys of your own edit the map", async ({
  browser,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, "keymap");
  const context = await newContext(browser);
  const page = await context.newPage();
  const setup = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "keymap test password" },
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  const { csrf } = (await setup.json()) as { csrf: string };

  const text = await (
    await page.request.get(`${ACCOUNTS}/api/v1/content/maps/test/start`)
  ).text();
  const started = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: `maps/test/keymap-${user.name}`, new: true, content: text },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(started.status(), await started.text()).toBe(201);
  const id = ((await started.json()) as { id: number }).id;
  await page.goto(`${ACCOUNTS}/#copy=${id}`);
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  // The Gridarta preset, and F9 for Undo.
  await page.getByRole("button", { name: /^Account and settings/ }).click();
  await page.getByRole("button", { name: "Map editor keys" }).click();
  const dialog = page.getByRole("dialog", { name: "Map editor keys" });
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/me/settings/keys.map") &&
      r.request().method() === "PUT",
  );
  await dialog.getByLabel("Preset").selectOption("gridarta");
  expect((await saved).status()).toBe(204);
  await dialog.getByRole("button", { name: "Add a key for Undo" }).click();
  await press(page, "F9");
  await expect(dialog.getByRole("row", { name: /^Undo/ })).toContainText("F9");
  // Escape while waiting for a key stops waiting, and keeps the dialog.
  await dialog.getByRole("button", { name: "Add a key for Redo" }).click();
  await press(page, "Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Preset")).toHaveValue("custom");
  await dialog.getByRole("button", { name: "Close" }).click();

  await map.focus();
  // 5 clicks at the cursor (0,0); the keypad goes to the chest at 4,3,
  // and Delete takes it off.
  await press(page, "Numpad5");
  await press(page, "Numpad3", 3);
  await press(page, "Numpad6");
  await press(page, "Delete");
  // Pick the wall at 4,4, then insert it at 5,1 with Insert.
  await press(page, "Numpad2");
  await press(page, "i");
  await press(page, "Numpad5");
  await press(page, "s");
  await press(page, "Numpad9");
  await press(page, "Numpad8", 2);
  await press(page, "Insert");
  // F9 undoes it, and the keypad's 0 inserts it again.
  await press(page, "F9");
  await press(page, "Numpad0");

  // The `?` overview lists the keys of your own.
  await press(page, "?");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys).toContainText("Map editor: your keys");
  await expect(keys).toContainText("Insert, Numpad0");
  await press(page, "Escape");

  const done = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/copies/${id}`) &&
      r.request().method() !== "GET",
  );
  await press(page, "Control+s");
  expect((await done).ok()).toBe(true);
  const after = await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies/${id}/content`)
  ).text();
  expect(archesAt(after, 4, 3)).toEqual(["grass"]);
  expect(archesAt(after, 5, 1)).toEqual(["grass", "wall"]);
  expect(archesAt(after, 5, 2)).toEqual(["grass"]);
  await context.close();
});
