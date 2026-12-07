// Image licences: the licence beside an image, and the licence file as
// the images it covers beside a form, with the licence picked from a list.

import { expect, test } from "@playwright/test";

test("an image shows its licence, and the licence its images", async ({
  page,
}, info) => {
  await page.goto("/#file=arch/misc/chest.base.111.png");
  const note = page.getByRole("complementary", { name: "Image licence" });
  await expect(note.getByRole("link", { name: "CC BY 3.0" })).toHaveAttribute(
    "href",
    "https://creativecommons.org/licenses/by/3.0/legalcode",
  );
  await expect(note.getByText("Tester")).toBeVisible();
  await note.getByRole("link", { name: "chest.base.LICENSE" }).click();

  const images = page.getByRole("region", { name: "Images" });
  await expect(
    images.getByRole("link", { name: /chest\.base\.111\.png/ }),
  ).toBeVisible();
  await expect(images.getByRole("link")).toHaveCount(1);
  const form = page.getByRole("region", { name: "Licence" });
  await expect(form.getByLabel("Licence of row 2")).toHaveValue("cc-by-3.0");
  await expect(
    form.getByText(
      "The licence is usually written “cc-by-3.0”, not “CC BY 3.0”.",
    ),
  ).toBeVisible();

  // An image without one is under the default licence.
  await page.goto("/#file=arch/misc/chest_open.base.111.png");
  await expect(
    page
      .getByRole("complementary", { name: "Image licence" })
      .getByText(
        /Under the default licence: there is no chest_open\.base\.LICENSE/,
      ),
  ).toBeVisible();

  // Edit a copy (as a new file, so reruns do not meet an old copy).
  const original = await (
    await page.request.get("/api/v1/content/arch/misc/chest.base.LICENSE")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `arch/misc/e2e-${info.project.name}-${Date.now()}.base.LICENSE`,
      new: true,
      content: original,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(
    images.getByText("No image is named", { exact: false }),
  ).toBeVisible();
  await form.getByLabel("Licence of row 2").selectOption("cc-by-sa-4.0");
  await expect(form.getByLabel("Licence URL of row 3")).toHaveValue(
    "https://creativecommons.org/licenses/by-sa/4.0/legalcode",
  );
  await form.getByLabel("Field to add").selectOption("sourceurl");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(form.getByLabel("Source of row 5")).toBeFocused();
  await form.getByLabel("Source of row 5").fill("misc/chest.base.111.png");
  await form.getByLabel("Source of row 5").press("Tab");
  await expect(form.getByRole("link", { name: "go" })).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("arch/misc/chest.base.111.png")}`,
  );
  await form.getByRole("button", { name: "Remove row 1" }).click();

  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(saved).toBe(
    "license cc-by-sa-4.0\nlicenseurl https://creativecommons.org/licenses/by-sa/4.0/legalcode\nsourcename Tester\nsourceurl misc/chest.base.111.png\n",
  );
});
