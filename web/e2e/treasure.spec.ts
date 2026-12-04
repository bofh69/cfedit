// The treasure list editor: a `.trs` file shown as lists of entries, with
// chances as shares, checks, and edits that keep the rest of the file.

import { expect, test } from "@playwright/test";

test("a treasure file is shown and edited as lists", async ({ page }, info) => {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto("/#file=arch/misc/chest.trs");
  await index;
  const lists = page.getByRole("navigation", { name: "Treasure lists" });
  await expect(lists.getByRole("button", { name: /chest_loot/ })).toBeVisible();
  const list = page.getByRole("region", { name: "The list chest_loot" });
  // 3 + 1 + 4: the chest is 3/8 of the list.
  await expect(list.getByText("37.5 % of the list")).toBeVisible();
  await expect(list.getByText("50 % of the list")).toBeVisible();
  // The other list uses it, and links back.
  await expect(list.getByText("Used by:")).toBeVisible();
  await list.getByRole("button", { name: "Show the list chest_extra" }).click();
  const extra = page.getByRole("region", { name: "The list chest_extra" });
  await expect(extra.getByText("If it was not made:")).toBeVisible();
  await expect(
    extra.getByLabel("Chance of entry 1", { exact: true }),
  ).toHaveValue("50");

  // Edit a copy of it (as a new file, so reruns do not meet an old copy).
  const original = await (
    await page.request.get("/api/v1/content/arch/misc/chest.trs")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `arch/misc/e2e-${info.project.name}-${Date.now()}.trs`,
      new: true,
      content: original,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  const loot = page.getByRole("region", { name: "The list chest_loot" });
  await loot.getByLabel("Chance of entry 1", { exact: true }).fill("4");
  await loot.getByLabel("Chance of entry 1", { exact: true }).press("Tab");
  // 4 of 4 + 1 + 4, for the chest and for nothing.
  await expect(loot.getByText("44.4 % of the list")).toHaveCount(2);
  // A new entry with an arch that does not exist is flagged.
  await loot
    .getByLabel("New entry in the list", { exact: true })
    .fill("nosuch");
  await loot.getByRole("button", { name: "Add entry" }).click();
  await expect(loot.getByText("There is no arch nosuch.")).toBeVisible();
  await loot.getByRole("button", { name: "Remove entry 4" }).click();
  await expect(loot.getByText("There is no arch nosuch.")).toHaveCount(0);

  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  // Only the changed line differs.
  expect(saved).toBe(
    original.replace(
      "\tarch chest\n\t\tchance 3",
      "\tarch chest\n\t\tchance 4",
    ),
  );
});
