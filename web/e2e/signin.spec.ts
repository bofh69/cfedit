// The sign-in page, signed out.

import { expect, test } from "./test";
import { ACCOUNTS } from "./accounts";

test("the sign-in page links to the project on GitHub", async ({ page }) => {
  await page.goto(ACCOUNTS);
  await expect(page.getByRole("heading", { name: "CF Creator" })).toBeVisible();
  const fork = page.getByRole("link", { name: "Fork me on GitHub" });
  await expect(fork).toHaveAttribute(
    "href",
    "https://github.com/bofh69/crossfire-creator",
  );
  await expect(fork).toHaveAttribute("target", "_blank");
  // The ribbon across the corner does not make the page scroll sideways.
  const wide = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});
