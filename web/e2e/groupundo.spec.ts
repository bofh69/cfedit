// The group dialog keeps its own undo: its buttons and Ctrl+Z and Ctrl+Y
// outside its text fields.

import { expect, test } from "@playwright/test";
import { showPaneTab } from "./layout";

test("the group dialog undoes and redoes its changes", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/start")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-groupundo-${info.project.name}-${Date.now()}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(page.locator(".scroll canvas")).toBeVisible();
  await showPaneTab(page, "Brushes");
  await page.getByRole("button", { name: "Groups", exact: true }).click();
  await page.getByRole("button", { name: "New random group" }).click();
  const dialog = page.getByRole("dialog");
  const name = dialog.getByRole("textbox", { name: "Name" });
  await name.fill("Flowers");
  await name.press("Tab");

  const undo = dialog.getByRole("button", { name: "Undo", exact: true });
  const redo = dialog.getByRole("button", { name: "Redo", exact: true });
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect(name).toHaveValue("");
  await redo.click();
  await expect(name).toHaveValue("Flowers");
  // The keys work outside the text fields.
  await dialog.getByRole("heading").click();
  await page.keyboard.press("Control+z");
  await expect(name).toHaveValue("");
  await page.keyboard.press("Control+y");
  await expect(name).toHaveValue("Flowers");

  await page.request.delete(`/api/v1/copies/${id}`);
});
