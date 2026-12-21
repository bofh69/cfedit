// The map can be saved as a PNG picture from the View menu or Ctrl+K, on
// its own or with the maps it joins onto. Fixture maps (e2e/server.mjs):
// test/west and test/east are 4×4 and side by side; tiles are 32 pixels.

import { expect, test, type Page } from "./test";
import { readFileSync } from "node:fs";
import { mapOf } from "./layout";

/** The width, height and pixel at (x, y) of a downloaded PNG. */
async function picture(page: Page, file: string, x: number, y: number) {
  const data = readFileSync(file).toString("base64");
  return page.evaluate(
    async ({ data, x, y }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const p = [...ctx.getImageData(x, y, 1, 1).data];
      return { width: c.width, height: c.height, pixel: p };
    },
    { data, x, y },
  );
}

async function saveFromMenu(page: Page, button: string) {
  await page.getByRole("button", { name: "View", exact: true }).first().click();
  const download = page.waitForEvent("download");
  await page
    .getByRole("group", { name: "View settings" })
    .getByRole("button", { name: button })
    .click();
  return download;
}

test("a map is saved as a picture, alone or with its neighbours", async ({
  page,
}) => {
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#file=${encodeURIComponent("maps/test/west")}`);
  await index;
  await expect(mapOf(page, "maps/test/west")).toBeVisible();

  const alone = await saveFromMenu(page, "Save as PNG");
  expect(alone.suggestedFilename()).toBe("west.png");
  const a = await picture(page, await alone.path(), 16, 16);
  expect([a.width, a.height]).toEqual([4 * 32, 4 * 32]);
  // The grass is drawn: not the black of an empty picture.
  expect(a.pixel.slice(0, 3)).not.toEqual([0, 0, 0]);

  const both = await saveFromMenu(page, "With the neighbours");
  expect(both.suggestedFilename()).toBe("west-with-neighbours.png");
  const b = await picture(page, await both.path(), 4 * 32 + 16, 16);
  expect([b.width, b.height]).toEqual([8 * 32, 4 * 32]);
  // The east map is drawn to the right.
  expect(b.pixel.slice(0, 3)).not.toEqual([0, 0, 0]);

  // Ctrl+K has it too.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("png picture");
  await expect(
    page.getByRole("option", { name: /Save the map as a PNG picture/ }),
  ).toBeVisible();
  const typed = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  expect((await typed).suggestedFilename()).toBe("west.png");
});

test("the editor saves its map as a picture too", async ({ page }, info) => {
  const text = await (
    await page.request.get("/api/v1/content/maps/test/west")
  ).text();
  const path = `maps/test/picture-${info.project.name}-${Date.now()}`;
  const res = await page.request.post("/api/v1/copies", {
    data: { path, new: true, content: text },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(mapOf(page, path)).toBeVisible();
  const download = await saveFromMenu(page, "Save as PNG");
  expect(download.suggestedFilename()).toBe(`${path.split("/").at(-1)}.png`);
  const p = await picture(page, await download.path(), 16, 16);
  expect([p.width, p.height]).toEqual([4 * 32, 4 * 32]);
  await expect(page.getByText(/^Saved picture-.*\.png\.$/)).toBeVisible();
});

test("the picture leaves out what the view hides", async ({ page }, info) => {
  // Grass on both tiles; on the right one an event connector (invisible)
  // and a wall.
  const content =
    "arch map\nname Hidden\nwidth 3\nheight 1\nend\n" +
    "arch grass\nend\narch grass\nx 1\nend\narch grass\nx 2\nend\n" +
    "arch event_say\nx 1\nend\narch wall\nx 2\nend\n";
  const path = `maps/test/hidden-${info.project.name}-${Date.now()}`;
  const res = await page.request.post("/api/v1/copies", {
    data: { path, new: true, content },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(mapOf(page, path)).toBeVisible();

  /** The centre pixels of the three tiles, in a picture saved now. */
  const centres = async () => {
    const d = await saveFromMenu(page, "Save as PNG");
    const file = await d.path();
    return Promise.all(
      [0, 1, 2].map(
        async (x) => (await picture(page, file, x * 32 + 16, 16)).pixel,
      ),
    );
  };
  const toggle = async (name: string) => {
    await page
      .getByRole("button", { name: "View", exact: true })
      .first()
      .click();
    await page
      .getByRole("group", { name: "View settings" })
      .getByRole("checkbox", { name })
      .click();
    await page.keyboard.press("Escape");
  };

  // Shown: the connector and the wall are drawn over the grass.
  const [grass, shown, wall] = await centres();
  expect(shown).not.toEqual(grass);
  expect(wall).not.toEqual(grass);

  // Hidden in the view, they are left out of the picture too.
  await toggle("What players can't see");
  await toggle("Walls and doors");
  expect(await centres()).toEqual([grass, grass, grass]);
  // The menu says so.
  await page.getByRole("button", { name: "View", exact: true }).first().click();
  await expect(
    page
      .getByRole("group", { name: "View settings" })
      .getByText(/^Drawn as shown/),
  ).toHaveText(
    "Drawn as shown here: without the layer turned off above, and without what players can't see.",
  );
});
