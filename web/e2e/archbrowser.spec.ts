// The arch browser in the Arches tab: folders, favourites and multi-part
// footprints, with the mouse and with the keyboard. The arches are those
// of the fixture arch repository in e2e/server.mjs.

import { expect, test } from "@playwright/test";
import { showPaneTab } from "./layout";

test("arches by folder, with footprints and favourites", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-archbrowser-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await showPaneTab(page, "Brushes");
  await page
    .getByRole("group", { name: "Brushes" })
    .getByRole("button", { name: "Arches" })
    .click();

  // The top: the folders, with how many arches each holds.
  const browse = page.getByRole("list", { name: "All arches" });
  const exitFolder = browse.getByRole("button", { name: /^exit/ });
  await expect(exitFolder).toContainText("2");
  await exitFolder.click();

  // In exit/: the door, and the tower with its 2×2 footprint. Focus goes
  // to the first entry, the way up.
  const exits = page.getByRole("list", { name: "Folder exit" });
  const tower = exits.getByRole("button", { name: /^tower/ });
  await expect(tower).toContainText("2×2");
  await expect(exits.getByRole("button", { name: /^door/ })).not.toContainText(
    "×",
  );
  await expect(
    exits.getByRole("button", { name: /Up to all arches/ }),
  ).toBeFocused();
  await expect(
    page.getByRole("navigation", { name: "Arch folder" }),
  ).toContainText("All arches›exit");

  // Choosing it makes it the brush.
  await tower.click();
  await expect(tower).toHaveClass(/selected/);

  // The star marks it as a favourite, kept after a reload.
  await exits.getByRole("button", { name: "Favourite tower" }).click();
  const favs = page.getByRole("list", { name: "Favourites" });
  await expect(favs.getByRole("button", { name: /^tower/ })).toBeVisible();
  await page.reload();
  await expect(favs.getByRole("button", { name: /^tower/ })).toBeVisible();
  // The folder browsed is remembered too.
  await expect(exits).toBeVisible();

  // The keyboard: F takes it away again and marks the door; Backspace
  // goes up, with focus on the folder just left; Enter goes into another.
  await favs.getByRole("button", { name: /^tower/ }).focus();
  await page.keyboard.press("f");
  await expect(favs).toBeHidden();
  const door = exits.getByRole("button", { name: /^door/ });
  await door.focus();
  await page.keyboard.press("f");
  await expect(favs.getByRole("button", { name: /^door/ })).toBeVisible();
  await door.focus();
  await page.keyboard.press("Backspace");
  await expect(exitFolder).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(browse.getByRole("button", { name: /^floor/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByRole("list", { name: "Folder floor" })
      .getByRole("button", { name: /^grass/ }),
  ).toBeVisible();

  // A search names each arch's folder.
  await page.getByRole("searchbox", { name: "Search arches" }).fill("car");
  await expect(
    page
      .getByRole("list", { name: "Arches found" })
      .getByRole("button", { name: /^cart/ }),
  ).toContainText("misc");
});
