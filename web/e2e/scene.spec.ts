// The CFAnim scene editor: a scene file's settings, what starts it, and
// its scenes as timelines and commands, with edits that change only what
// they touch.

import { expect, test } from "@playwright/test";

test("a scene file is shown and edited as settings and commands", async ({
  page,
}, info) => {
  await page.goto("/#file=maps/test/dance.animation");
  const settings = page.getByRole("region", { name: "Settings" });
  await expect(settings.getByLabel("Actor kind")).toHaveValue("object");
  await expect(settings.getByLabel("Scene to play")).toHaveValue("Dance");
  await expect(settings.getByLabel("Actor cannot act")).toHaveValue("");

  // What starts it: the chest's event in the hall, and the dancer's
  // dialogue, which asks for the other scene.
  const starters = page.getByLabel("What starts this scene");
  await expect(
    starters.getByRole("link", { name: /hall, tile 1, 1/ }),
  ).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("maps/test/hall")}&x=1&y=1`,
  );
  await expect(
    starters.getByText("event_time on chest starts it"),
  ).toBeVisible();
  await starters.getByRole("button", { name: "Bow" }).click();
  const bow = page.getByRole("region", { name: "Scene Bow" });
  await expect(bow.getByLabel("Text of row 1")).toHaveValue("Thank you.");
  await page
    .getByRole("button", { name: "Dance", exact: true })
    .first()
    .click();

  const dance = page.getByRole("region", { name: "Scene Dance" });
  await expect(dance.getByLabel("Command 2", { exact: true })).toHaveValue(
    "moveto",
  );
  await expect(dance.getByLabel("x of row 2")).toHaveValue("2");
  // The chest is in the hall, so the actor walks there.
  await expect(dance.getByRole("link", { name: "tile" })).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("maps/test/hall")}&x=2&y=1`,
  );
  await expect(
    dance.getByText(
      "The server does not know the command “spin”: the scene ends here.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Timeline of Dance: 1 s" }),
  ).toBeVisible();

  // Edit a copy (as a new file, so reruns do not meet an old copy).
  const original = await (
    await page.request.get("/api/v1/content/maps/test/dance.animation")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-${info.project.name}-${Date.now()}.animation`,
      new: true,
      content: original,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await settings.getByLabel("Actor cannot act").selectOption("no");
  await dance.getByLabel("Delay of row 2").fill("3");
  await dance.getByLabel("Delay of row 2").press("Tab");
  await dance.getByRole("button", { name: "Remove row 3" }).click();
  await dance
    .getByRole("button", { name: "Add a command after row 1" })
    .click();
  await expect(dance.getByLabel("Command 2", { exact: true })).toBeFocused();
  await dance.getByLabel("Command 2", { exact: true }).selectOption("notice");
  await dance.getByLabel("Text of row 2").fill("Clap along!");
  await dance.getByLabel("Text of row 2").press("Tab");
  await expect(
    page.getByRole("group", { name: "Timeline of Dance: 4 s" }),
  ).toBeVisible();

  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(saved).toBe(
    original
      .replace("animation= Dance\n", "animation= Dance\nparalyzed= no\n")
      .replace(
        "0 say Watch this!\n1 moveto 2 1\n1 spin\n",
        "0 say Watch this!\n1 notice Clap along!\n3 moveto 2 1\n",
      ),
  );
});
