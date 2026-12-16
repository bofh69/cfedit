// Whole numbers too big or too small for the field the server keeps them
// in: listed as problems, and refused by the attribute form.

import { expect, test } from "@playwright/test";
import { showPaneTab } from "./layout";

test("a number the server cannot keep is a problem, and the form refuses one", async ({
  page,
}, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/pasture")
  ).text();
  // The pacing chest at 2,1 gets a Str no 8-bit field holds.
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-ranges-${info.project.name}-${Date.now()}`,
      new: true,
      content: text.replace(
        "attack_movement 64\n",
        "attack_movement 64\nStr 200\n",
      ),
    },
  });
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeVisible();

  await showPaneTab(page, "Problems");
  await expect(
    page.getByRole("button", {
      name: /Str “200” is outside -128 to 127, what the server can keep in it/,
    }),
  ).toBeVisible();

  // In the form, a value out of range is not taken. On a container, Str
  // is how much it takes off the weight of what is inside.
  await page.keyboard.press("g");
  for (const k of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowDown"])
    await page.keyboard.press(k);
  await showPaneTab(page, "Tile");
  await page.getByRole("button", { name: "Form", exact: true }).click();
  const str = page.getByRole("textbox", { name: "reduce weight %" });
  await expect(str).toHaveValue("200");
  await str.fill("100");
  await str.press("Enter");
  await expect(page.getByRole("button", { name: /Str “200”/ })).toHaveCount(0);
  await str.fill("300");
  await str.press("Enter");
  await expect(
    page.getByText(
      /reduce weight % must be from -128 to 127: the server cannot keep more in it/,
    ),
  ).toBeVisible();
});
