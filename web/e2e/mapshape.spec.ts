// Growing a map at the left or top, shifting what is on it, and the
// difficulty the monsters suggest, in the map editor's Map panel. The copy
// is a new file made from maps/test/start (e2e/server.mjs): 6×5, with a
// door at 2,2 that is an exit to dest, and no monsters.

import { expect, test } from "@playwright/test";
import { showPaneTab } from "./layout";

/** The arch lines of the objects on tile (x, y), bottom first. */
function archesAt(text: string, x: number, y: number): string[] {
  return text
    .split(/^arch /m)
    .slice(2)
    .filter(
      (b) =>
        Number(/^x (\d+)$/m.exec(b)?.[1] ?? 0) === x &&
        Number(/^y (\d+)$/m.exec(b)?.[1] ?? 0) === y,
    )
    .map((b) => b.split("\n")[0]!.trim());
}

test("a map grows at the left and top, and what is on it moves", async ({
  page,
}, info) => {
  const name = `e2e-shape-${info.project.name}-${Date.now()}`;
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
  await expect(
    page.getByText("No monsters to suggest a difficulty from."),
  ).toBeVisible();

  await page.getByText("Shift or grow the map").click();
  const left = page.getByRole("spinbutton", {
    name: "Columns to add at the left",
  });
  await left.fill("2");
  await left.press("Enter");
  await expect(page.getByRole("textbox", { name: "Map width" })).toHaveValue(
    "8",
  );
  const top = page.getByRole("spinbutton", { name: "Rows to add at the top" });
  await top.fill("1");
  await page.getByRole("button", { name: "Add the rows at the top" }).click();
  await expect(page.getByRole("textbox", { name: "Map height" })).toHaveValue(
    "6",
  );

  // Then everything one tile up again: the empty top row goes, the
  // wall along the bottom stays.
  await page
    .getByRole("spinbutton", { name: /move everything down/ })
    .fill("-1");
  await page.getByRole("button", { name: "Move everything" }).click();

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
  expect(after).toMatch(/^width 8$/m);
  expect(after).toMatch(/^height 6$/m);
  // The door was at 2,2: two columns right, one row down and up again.
  expect(archesAt(after, 4, 2)).toContain("door");
  expect(archesAt(after, 2, 4)).toContain("wall");
  expect(archesAt(after, 0, 0)).toEqual([]);

  await page.request.delete(`/api/v1/copies/${id}`);
});
