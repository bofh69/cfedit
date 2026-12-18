// The editor marks the tiles changed since the copy started, from the
// View menu, and goes to them from the command palette. Positions are
// those of maps/test/start (e2e/server.mjs): a cart at 3,0, a chest at
// 4,3, grass everywhere.

import { expect, test, type Page } from "./test";
import { ACCOUNTS, adminApi, invite } from "./accounts";

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

test("the changes since the copy started are counted and gone to", async ({
  page,
  browserName,
}) => {
  // A user of their own, so the copy of maps/test/start is a new one.
  const admin = await adminApi();
  const user = await invite(admin, `changes${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "changes test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  const started = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/start" },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(started.ok(), await started.text()).toBe(true);
  const { id } = (await started.json()) as { id: number };

  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`${ACCOUNTS}/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();

  const tools = page.getByRole("toolbar", { name: "Map tools" });
  await tools.getByRole("button", { name: /^View/ }).click();
  await page.getByLabel("Changes since the copy started").check();
  await page.keyboard.press("Escape");
  const note = tools.getByRole("status").filter({ hasText: /change/i });
  await expect(note).toHaveText(/No changes/);

  // The eraser takes the cart off 3,0 and everything off 1,1.
  await tools.getByRole("button", { name: /^Erase/ }).click();
  let at = await tile(page, 6, 3, 0);
  await page.mouse.click(at.x, at.y);
  await expect(note).toHaveText(/1 tile changed/);
  await tools
    .getByLabel("Removes")
    .selectOption({ label: "Everything on the tile" });
  at = await tile(page, 6, 1, 1);
  await page.mouse.click(at.x, at.y);
  await expect(note).toHaveText(/2 tiles changed/);

  // The palette goes to them in reading order.
  const said = page.locator("[aria-live=polite]").filter({ hasText: "Tile" });
  await map.focus();
  for (const [text, spoken] of [
    ["1 of 2: 3, 0, changed since", "Tile 3, 0: grass. Changed since"],
    ["2 of 2: 1, 1, emptied since", "Tile 1, 1: empty. Emptied since"],
  ] as const) {
    await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", {
      name: "Search commands, files and arches",
    });
    await box.fill("next change");
    await page.keyboard.press("Enter");
    await expect(page.getByText(text)).toBeVisible();
    await expect(said).toHaveText(new RegExp(spoken));
  }

  // The buttons beside the note go the same way.
  await note.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("1 of 2: 3, 0, changed since")).toBeVisible();
  await note.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("2 of 2: 1, 1, emptied since")).toBeVisible();

  // Undone, nothing has changed; hidden, the note goes.
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(note).toHaveText(/No changes/);
  await note.getByRole("button", { name: "Hide" }).click();
  await expect(note).toBeHidden();
});
