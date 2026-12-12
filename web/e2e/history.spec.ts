// A file's history: the changes between two versions, from the History
// tab, with the fixture map `test/history` (two commits, see
// e2e/server.mjs).

import { expect, test } from "@playwright/test";
import { mapOf, showPaneTab } from "./layout";

test("shows what a commit changed in a map, and goes to a tile", async ({
  page,
}) => {
  await page.goto(`/#file=${encodeURIComponent("maps/test/history")}`);
  await expect(mapOf(page, "maps/test/history")).toBeVisible();
  await showPaneTab(page, "History");
  const rows = page.locator("table.history tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Wall it in");

  // The newest commit's changes, from its row.
  await rows.nth(0).getByRole("link", { name: "Changes" }).click();
  const diff = page.getByRole("region", { name: /^Changes from/ });
  await expect(diff).toContainText("Changes from");
  await expect(diff.getByRole("status")).toHaveText(
    /^6 lines added,\s+1\s+removed\.$/,
  );
  await expect(diff).toContainText("name: Old → New");
  await expect(diff).toContainText("difficulty: (none) → 3");
  await expect(diff).toContainText("1 tile changed");
  await expect(diff).toContainText("added wall");
  await expect(
    rows.nth(0).getByRole("link", { name: "Changes" }),
  ).toHaveAttribute("aria-current", "page");

  // The text diff, with the added wall.
  await diff.getByText("Text", { exact: true }).click();
  await expect(
    diff.locator("tr.add").filter({ hasText: "arch wall" }),
  ).toHaveCount(1);

  // The tile: the map (the newest version) points it out.
  await diff.getByRole("button", { name: "Show tile 1, 1" }).click();
  await expect(page.getByText(/^Tile 1, 1: wall, grass/)).toBeVisible();

  // The oldest commit added the file: all of it is new.
  await rows.nth(1).getByRole("link", { name: "Changes" }).click();
  await expect(diff).toContainText("Changes from nothing (the file is new)");
  await expect(diff).toContainText("9 tiles changed");

  // Compare picked versions: the same pair as the first, both ways round.
  await page
    .getByRole("radio", { name: /^Compare from / })
    .nth(0)
    .check();
  await page
    .getByRole("radio", { name: /^Compare to / })
    .nth(1)
    .check();
  await page
    .getByRole("button", { name: "Compare the versions picked" })
    .click();
  await expect(diff).toContainText("name: New → Old");
  await expect(diff).toContainText("removed wall");

  await diff.getByRole("link", { name: "Close" }).click();
  await expect(diff).toHaveCount(0);
});
