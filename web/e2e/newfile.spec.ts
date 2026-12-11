// New files: the dialog starts a private copy of a file of any kind from
// its template, and opens it in its editor; images can be replaced.

import { expect, test } from "@playwright/test";

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

test("new files start from a template and open in their editor", async ({
  page,
}, info) => {
  const stamp = `e2e-${info.project.name}-${Date.now()}`;
  await page.goto("/#file=maps/test/dance.animation");
  await page.getByRole("button", { name: "New file", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New file" });
  await expect(dialog.getByLabel("Kind")).toBeFocused();
  // It starts in the folder of the file on screen.
  await expect(dialog.getByLabel("Folder")).toHaveValue("maps/test");
  await dialog.getByLabel("Kind").selectOption("scene");
  await dialog.getByLabel("File name").fill("dance");
  await expect(
    dialog.getByText("There is a file of that name already."),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Create" })).toBeDisabled();
  await dialog.getByLabel("File name").fill(stamp);
  await expect(dialog.getByText(`maps/test/${stamp}.animation`)).toBeVisible();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#copy=\d+/);
  const settings = page.getByRole("region", { name: "Settings" });
  await expect(settings.getByLabel("Scene to play")).toHaveValue("Start");
  await expect(
    page
      .getByRole("region", { name: "Scene Start" })
      .getByLabel("Text of row 1"),
  ).toHaveValue("Hello.");

  // An image: a blank tile in the arch repository, then replaced.
  const sceneUrl = page.url();
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await dialog.getByLabel("Kind").selectOption("image");
  await expect(dialog.getByLabel("Folder")).toHaveValue("arch");
  await dialog.getByLabel("Folder").fill("arch/misc");
  await dialog.getByLabel("Face name").fill(stamp);
  await expect(
    dialog.getByText(`arch/misc/${stamp}.base.111.png`),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page).not.toHaveURL(sceneUrl);
  const id = Number(/#copy=(\d+)/.exec(page.url())![1]);
  await expect(page.getByRole("img", { name: /version 1$/ })).toBeVisible();
  await page
    .getByLabel("Replace it with a PNG")
    .setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("img", { name: /version 2$/ })).toBeVisible();
  await expect(
    page.getByText("It is 1 × 1: faces are usually a multiple of 32"),
  ).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).body();
  expect(saved.toString("base64")).toBe(PNG.toString("base64"));

  // An image without a licence offers to start one.
  await page.goto("/#file=arch/misc/chest_open.base.111.png");
  await page
    .getByRole("button", { name: "Give it a licence of its own" })
    .click();
  await expect(dialog.getByLabel("Kind")).toHaveValue("licence");
  await expect(
    dialog.getByText("arch/misc/chest_open.base.LICENSE"),
  ).toBeVisible();
});
