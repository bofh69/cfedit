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
  await expect(
    dance.getByRole("textbox", { name: "Destination of row 2" }),
  ).toHaveValue("2, 1");
  await expect(
    dance.getByText(
      "The server does not know the command “spin”: the scene ends here.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Timeline of Dance: 1 s" }),
  ).toBeVisible();

  // The chest is in the hall, so the actor walks there.
  await dance
    .getByRole("button", { name: "Show the destination of row 2" })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`#file=${encodeURIComponent("maps/test/hall")}&x=2&y=1$`),
  );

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

  // Nothing starts this new file, so where its moveto walks is not known;
  // a teleport names its map, where the tile is picked: by a click, then
  // with the keys.
  const pick = dance.getByRole("button", {
    name: "Pick the destination of row 3 on the map",
  });
  await expect(pick).toBeDisabled();
  await dance.getByLabel("Command 3", { exact: true }).selectOption("teleport");
  await dance.getByLabel("Map of row 3").fill("/test/hall");
  await dance.getByLabel("Map of row 3").press("Tab");
  await dance
    .getByRole("button", { name: "Pick the destination of row 3 on the map" })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Pick the destination of row 3 on maps/test/hall",
  });
  const map = picker.getByRole("application", {
    name: /^Map maps\/test\/hall/,
  });
  await expect(map).toBeVisible();
  const box = (await picker.locator(".scroll .area").boundingBox())!;
  const size = box.width / 4;
  await page.mouse.click(box.x + 3.5 * size, box.y + 2.5 * size);
  await expect(picker).toBeHidden();
  await expect(
    dance.getByRole("textbox", { name: "Destination of row 3" }),
  ).toHaveValue("3, 2");
  await expect(
    dance.getByRole("textbox", { name: "Destination of row 3" }),
  ).toBeFocused();
  await dance
    .getByRole("button", { name: "Pick the destination of row 3 on the map" })
    .click();
  await expect(map).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(picker.getByText("Tile 3, 1", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(
    dance.getByRole("textbox", { name: "Destination of row 3" }),
  ).toHaveValue("3, 1");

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
        "0 say Watch this!\n1 notice Clap along!\n3 teleport 3 1 /test/hall\n",
      ),
  );
});

test("a scene plays on the map it runs on", async ({ page }) => {
  await page.goto("/#file=maps/test/dance.animation");
  const dance = page.getByRole("region", { name: "Scene Dance" });
  await dance.getByRole("button", { name: "Play on the map…" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Play scene Dance on the map",
  });
  await expect(dialog.getByLabel("Where the scene runs")).toHaveText(
    /maps\/test\/hall, 1, 1/,
  );
  // The chest with the event acts it, from where it stands.
  await expect(dialog.getByText(/^chest acts it, from 1, 1/)).toBeVisible();
  const map = dialog.getByRole("application", {
    name: /^Map maps\/test\/hall/,
  });
  await expect(map).toHaveAccessibleName(/chest is at 1, 1\./);
  const steps = dialog.getByRole("list", { name: "What the scene does" });
  await expect(steps.getByRole("listitem")).toHaveCount(2);
  await expect(steps.getByRole("listitem").first()).toContainText(
    "0.12 s say says it: “Watch this!”",
  );
  await expect(dialog.getByText(/The scene ends before “spin”/)).toBeVisible();

  // Scrubbed to the end: it said its line and walked to 2, 1.
  const time = dialog.getByLabel("Time");
  await time.fill("1080");
  await expect(map).toHaveAccessibleName(/chest is at 2, 1\./);
  await expect(dialog.getByRole("status")).toContainText(
    "chest says: Watch this!",
  );
  // A step's time goes back to it; Play plays on to the end.
  await steps.getByRole("button", { name: "0.12 s" }).click();
  await expect(map).toHaveAccessibleName(/chest is at 1, 1\./);
  await dialog.getByRole("button", { name: "Play" }).click();
  await expect(map).toHaveAccessibleName(/chest is at 2, 1\./);
  await expect(dialog.getByText("1.08 s of 1.08 s")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("the form's edits are undone and redone", async ({ page }, info) => {
  const original = await (
    await page.request.get("/api/v1/content/maps/test/dance.animation")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-undo-${info.project.name}-${Date.now()}.animation`,
      new: true,
      content: original,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  const dance = page.getByRole("region", { name: "Scene Dance" });
  const delay = dance.getByLabel("Delay of row 2");
  await expect(delay).toHaveValue("1");
  await delay.fill("3");
  await delay.press("Tab");
  await expect(delay).toHaveValue("3");

  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect(delay).toHaveValue("1");
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect(delay).toHaveValue("3");
  // The keys work outside the fields (in a field they undo its typing).
  await page.getByRole("heading", { name: "Settings" }).click();
  await page.keyboard.press("Control+z");
  await expect(delay).toHaveValue("1");
  await page.keyboard.press("Control+Shift+z");
  await expect(delay).toHaveValue("3");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  await expect(delay).toHaveValue("3");

  await page.request.delete(`/api/v1/copies/${id}`);
});
