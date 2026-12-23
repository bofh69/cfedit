// Content generation: paint content types on tiles, Generate fills them with
// arches learned from an example, Re-roll does it again, Clear takes the
// types off. The library's content types and example are made through the
// API for each test (and deleted after it), on the fixture map
// maps/test/journey-<browser> (e2e/server.mjs): 4×3 of grass, with a
// wall at 3,2. The example teaches that a "fort" tile is grass with a
// wall on it.

import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "./test";
import { showPaneTab } from "./layout";

/** The arches on tile (x, y) of a map file's text, bottom first. */
function archesAt(text: string, x: number, y: number): string[] {
  const out: string[] = [];
  for (const block of text.split(/^arch /m).slice(2)) {
    const ox = Number(/^x (\d+)$/m.exec(block)?.[1] ?? 0);
    const oy = Number(/^y (\d+)$/m.exec(block)?.[1] ?? 0);
    if (ox === x && oy === y) out.push(block.split("\n")[0]!.trim());
  }
  return out;
}

/** The middle of tile (x, y) of the map, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

/** Makes an editor object and returns its id. */
async function make(
  request: APIRequestContext,
  kind: "content" | "example",
  name: string,
  data: unknown,
): Promise<number> {
  const res = await request.post("/api/v1/editor-objects", {
    data: { kind, name, shared: false, data },
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return ((await res.json()) as { id: number }).id;
}

/**
 * Saves with Ctrl+S and returns the copy's text. It does not wait for a
 * request: there is none when the map is unchanged, and the painted types
 * are saved by themselves, at a time of their own.
 */
async function save(page: Page, id: number, map: Locator) {
  await map.focus();
  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  return (await page.request.get(`/api/v1/copies/${id}/content`)).text();
}

/**
 * Sets the library up (a type "fort" that has an example, one "bare" that
 * has none) and opens a copy of the map with it. `ids` are what to delete.
 */
async function setUp(
  page: Page,
  info: { project: { name: string }; repeatEachIndex: number },
) {
  const request = page.request;
  const tag = `${info.project.name}-${info.repeatEachIndex}-${Date.now()}`;
  const fort = `fort ${tag}`;
  const bare = `bare ${tag}`;
  const fortId = await make(request, "content", fort, {
    parent: null,
    layers: "all",
    colour: "#cc00cc",
  });
  const bareId = await make(request, "content", bare, {
    parent: null,
    layers: "all",
    colour: "#00cccc",
  });
  const cell = { floor: ["grass"], other: ["wall"], label: fortId };
  const exampleId = await make(request, "example", `fort example ${tag}`, {
    width: 3,
    height: 3,
    cells: Array.from({ length: 9 }, () => cell),
  });

  const text = await (
    await request.get(`/api/v1/content/maps/test/journey-${info.project.name}`)
  ).text();
  const res = await request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-generate-${tag}`,
      new: true,
      content: text,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  const map = page.getByRole("application", { name: /^Map maps\/test\// });
  await expect(map).toBeVisible();
  await showPaneTab(page, "Brushes");
  await page.getByRole("button", { name: "Types", exact: true }).click();
  return {
    id,
    map,
    fort,
    bare,
    tools: page.getByRole("toolbar", { name: "Map tools" }),
    bar: page.getByRole("toolbar", { name: "Content types" }),
    cleanup: async () => {
      for (const o of [exampleId, fortId, bareId])
        await request
          .delete(`/api/v1/editor-objects/${o}`, { timeout: 3000 })
          .catch(() => {});
      await request
        .delete(`/api/v1/copies/${id}`, { timeout: 3000 })
        .catch(() => {});
    },
  };
}

test("painted tiles are generated from an example, re-rolled and cleared", async ({
  page,
}, info) => {
  const { id, map, fort, tools, bar, cleanup } = await setUp(page, info);
  try {
    // Saving the map must not load the painted types again: that would lose
    // those not saved yet.
    let loads = 0;
    page.on("request", (r) => {
      if (r.method() === "GET" && r.url().endsWith(`/copies/${id}/overlay`))
        loads++;
    });
    // Choose the type, and paint three tiles with it.
    await page.getByRole("button", { name: `${fort} all layers` }).click();
    await tools.getByRole("button", { name: /^Paint/ }).click();
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, 1],
    ] as const) {
      const at = await tile(page, 4, x, y);
      await page.mouse.click(at.x, at.y);
    }
    await expect(bar).toContainText("3 tiles painted with content types");
    // Painting the types changes no tile.
    expect(archesAt(await save(page, id, map), 0, 0)).toEqual(["grass"]);

    // Generate: those tiles, and only those, are a fort now.
    await bar.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText("Generated 3 tiles.")).toBeVisible();
    let text = await save(page, id, map);
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, 1],
    ] as const)
      expect(archesAt(text, x, y), `${x},${y}`).toEqual(["grass", "wall"]);
    for (const [x, y] of [
      [2, 0],
      [3, 0],
      [1, 1],
      [0, 2],
    ] as const)
      expect(archesAt(text, x, y), `${x},${y}`).toEqual(["grass"]);
    expect(archesAt(text, 3, 2)).toEqual(["grass", "wall"]);

    // Re-roll takes the generating back and does it again: a new seed, but
    // the example only knows one tile.
    const reroll = bar.getByRole("button", { name: "Re-roll" });
    await expect(reroll).toBeVisible();
    await reroll.click();
    await expect(bar.getByRole("button", { name: "Generate" })).toBeEnabled();
    text = await save(page, id, map);
    expect(archesAt(text, 0, 0)).toEqual(["grass", "wall"]);
    expect(archesAt(text, 1, 0)).toEqual(["grass", "wall"]);
    expect(archesAt(text, 0, 1)).toEqual(["grass", "wall"]);
    expect(archesAt(text, 2, 0)).toEqual(["grass"]);
    // Re-rolling made no second step: one undo takes the walls off.
    await tools.getByRole("button", { name: /^Undo/ }).click();
    text = await save(page, id, map);
    expect(loads).toBe(0);
    expect(archesAt(text, 0, 0)).toEqual(["grass"]);
    expect(archesAt(text, 1, 0)).toEqual(["grass"]);
    expect(archesAt(text, 0, 1)).toEqual(["grass"]);
    // The types are still painted, and Generate can be done again.
    await expect(bar).toContainText("3 tiles painted with content types");
    await bar.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText("Generated 3 tiles.")).toBeVisible();

    // Clear types takes them off the map; the generated tiles stay.
    await bar.getByRole("button", { name: "Clear types" }).click();
    await expect(bar).toContainText("0 tiles painted with content types");
    await expect(bar.getByRole("button", { name: "Generate" })).toBeDisabled();
    text = await save(page, id, map);
    expect(archesAt(text, 0, 0)).toEqual(["grass", "wall"]);
  } finally {
    await cleanup();
  }
});

test("a type without examples says so, and the map stays as it was", async ({
  page,
}, info) => {
  const { id, map, bare, tools, bar, cleanup } = await setUp(page, info);
  try {
    await page.getByRole("button", { name: `${bare} all layers` }).click();
    await tools.getByRole("button", { name: /^Paint/ }).click();
    const at = await tile(page, 4, 2, 1);
    await page.mouse.click(at.x, at.y);
    await expect(bar).toContainText("1 tile painted with content types");

    await bar.getByRole("button", { name: "Generate" }).click();
    await expect(
      page.getByText(`“${bare}” has no examples yet. (tile 2, 1)`),
    ).toBeVisible();
    expect(archesAt(await save(page, id, map), 2, 1)).toEqual(["grass"]);
    // Nothing was generated, so there is nothing to re-roll.
    await expect(bar.getByRole("button", { name: "Re-roll" })).toHaveCount(0);
  } finally {
    await cleanup();
  }
});
