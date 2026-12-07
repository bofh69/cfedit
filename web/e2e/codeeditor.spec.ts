// The text editor: colours, completion of arch names from the arch index,
// and markers for what is wrong, on a copy of the fixture map.

import { expect, test } from "@playwright/test";

test("the text editor completes arch names and marks unknown arches", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-code-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await page.getByRole("button", { name: "Text", exact: true }).click();
  const box = page.getByRole("textbox", { name: "File text" });
  await expect(box).toBeEditable();
  await expect(page.locator(".cm-content .tok-keyword").first()).toHaveText(
    "arch",
  );

  // At the end: an arch that does not exist is marked.
  await box.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("arch nosuch\nend\n");
  await expect(page.locator(".cm-lintRange-error")).toHaveText("arch nosuch");
  await box.hover();
  await page.locator(".cm-lint-marker-error").hover();
  await expect(page.getByText("No arch is named nosuch.")).toBeVisible();
  await page.mouse.move(0, 0);

  // Completion offers the index's arches: picking one clears the marker.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  for (let i = 0; i < "nosuch".length; i++)
    await page.keyboard.press("Backspace");
  await page.keyboard.type("che");
  const option = page.getByRole("option", { name: "chest" });
  await expect(option).toBeVisible();
  // (Enter within 75 ms of the list changing makes a new line instead,
  // which a quick test would hit; a click picks it at once.)
  await option.click();
  await expect(page.locator(".cm-lintRange-error")).toHaveCount(0);

  // The edit is saved like any other.
  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(saved.trimEnd().endsWith("arch chest\nend")).toBe(true);
});

test("a saved version is checked, and its problems lead to their lines", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-check-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(page.getByText("Version 1 passes the checks.")).toBeVisible();

  // An arch that does not exist, off the map, saved: the server finds both.
  await page.getByRole("button", { name: "Text", exact: true }).click();
  const box = page.getByRole("textbox", { name: "File text" });
  await box.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("arch nosuch\nx 40\n");
  await page.keyboard.press("Escape");
  await page.keyboard.type("end\n");
  await page.keyboard.press("Control+s");
  const report = page.getByRole("list", {
    name: "Problems in the saved version",
  });
  await expect(page.getByText("Checks of version 2: 2 errors")).toBeVisible();
  await expect(report).toContainText("No arch is named nosuch.");
  await expect(report).toContainText("nosuch is at 40, 0, outside the map");

  // Its line link goes to the line, from the map view too.
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const lines = text.trimEnd().split("\n").length;
  await report
    .getByRole("button", { name: `line ${lines + 1}` })
    .first()
    .click();
  await expect(box).toBeFocused();
  await expect(page.locator(".cm-activeLine")).toHaveText("arch nosuch");
});
