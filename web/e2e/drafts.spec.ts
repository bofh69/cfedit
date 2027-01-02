// Unsaved edits to a copy are kept in the browser (IndexedDB) as they are
// made: opened again, as after a crash, the copy brings them back. Edits
// made to a version that has been saved over since wait for the user to
// bring them back or throw them away. Maps are the fixture's
// (e2e/server.mjs).

import { expect, test, type Page } from "./test";

const shown = (page: Page) => page.locator(".page:not([hidden])");

/** The version the edits kept for copy `id` were made to, or null. */
function keptBase(page: Page, id: number): Promise<number | null> {
  return page.evaluate(
    (id) =>
      new Promise<number | null>((resolve, reject) => {
        const open = indexedDB.open("crossfire-creator");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const d = open.result;
          if (!d.objectStoreNames.contains("drafts")) return resolve(null);
          const get = d.transaction("drafts").objectStore("drafts").get(id);
          get.onsuccess = () => {
            resolve((get.result as { base: number } | undefined)?.base ?? null);
            d.close();
          };
        };
      }),
    id,
  );
}

async function openCopy(page: Page, id: number) {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(shown(page).locator(".scroll canvas")).toBeVisible();
}

test("unsaved edits are kept in the browser and brought back", async ({
  page,
  context,
}, info) => {
  const name = `e2e-drafts-${info.project.name}-${Date.now()}`;
  const from = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: { path: `maps/test/${name}`, new: true, content: from },
  });
  expect(res.status()).toBe(201);
  const { id } = (await res.json()) as { id: number };
  await openCopy(page, id);

  // An edit: the objects on tile 0, 0 deleted. It is kept.
  const box = (await shown(page).locator(".scroll .area").boundingBox())!;
  const size = box.width / 6;
  await page.mouse.click(box.x + size / 2, box.y + size / 2);
  await page.keyboard.press("Delete");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await expect.poll(() => keptBase(page, id)).not.toBeNull();
  const first = (await keptBase(page, id))!;

  // Opened again elsewhere, as after a crash: the edit is back.
  const again = await context.newPage();
  await openCopy(again, id);
  await expect(again.getByRole("status")).toContainText(
    "Brought back your unsaved edits",
  );
  await expect(again.getByText("Unsaved changes")).toBeVisible();
  // Saved, they are forgotten.
  await again.getByRole("button", { name: "Save a version…" }).click();
  await again.getByRole("button", { name: "Save version" }).click();
  await expect(again.getByText("All changes saved")).toBeVisible();
  await expect.poll(() => keptBase(again, id)).toBeNull();
  await again.close();

  // The first window, still on the older version, edits again: the
  // objects on tile 1, 1 deleted too.
  await page.bringToFront();
  await page.mouse.click(box.x + size * 1.5, box.y + size * 1.5);
  await page.keyboard.press("Delete");
  await expect.poll(() => keptBase(page, id)).toBe(first);

  // Opened again, they were made to a version saved over since: they wait.
  const third = await context.newPage();
  await openCopy(third, id);
  const offer = third.getByRole("status").filter({ hasText: "kept unsaved" });
  await expect(offer).toContainText(`made to version ${first}`);
  await expect(third.getByText("All changes saved")).toBeVisible();
  await offer.getByRole("button", { name: "Bring them back" }).click();
  await expect(third.getByText("Unsaved changes")).toBeVisible();
  await third.getByRole("button", { name: "Throw them away" }).click();
  await expect(third.getByText("All changes saved")).toBeVisible();
  await expect.poll(() => keptBase(third, id)).toBeNull();
});
