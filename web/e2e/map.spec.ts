// The map viewer and editor in a real browser, against the fixture maps in
// e2e/server.mjs. Tile positions below are the fixture's.

import { expect, test, type Page } from "@playwright/test";
import { mapOf, showPaneTab } from "./layout";

/** Opens a map in the viewer and waits until its arches are known. */
async function openMap(page: Page, path: string) {
  const url = `/#file=${encodeURIComponent(path)}`;
  if (page.url() === "about:blank") {
    // Exits and big objects are only known once the arch index is in.
    const index = page.waitForResponse((r) =>
      r.url().endsWith("/api/v1/arches"),
    );
    await page.goto(url);
    await index;
  } else {
    // Only the hash changes: the page stays, and so does its arch index.
    await page.goto(url);
  }
  await loaded(page, path);
}

/**
 * Waits until `path` is the map shown. Its label changes at once, but
 * the previous map stays drawn until the new one has loaded; its size line
 * only shows then.
 */
async function loaded(page: Page, path: string) {
  await expect(mapOf(page, path)).toBeVisible();
  await expect(page.getByText(/^\d+ × \d+, \d+ objects$/)).toBeVisible();
  await expect(page.locator(".scroll canvas")).toBeVisible();
}

/** The middle of tile (x, y) on the page, for a map `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = await page
    .locator(".page:not([hidden]) .scroll .area")
    .boundingBox();
  if (!box) throw new Error("no map area");
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

/** The user's copy of `path`, started if there is none. */
async function copyOf(page: Page, path: string): Promise<number> {
  const res = await page.request.post("/api/v1/copies", { data: { path } });
  const body = (await res.json()) as { id?: number; copy_id?: number };
  const id = body.id ?? body.copy_id;
  expect(id, JSON.stringify(body)).toBeDefined();
  return id!;
}

/**
 * Double-clicks the neighbouring map `path`, drawn dimmed beside the
 * map shown, found by pointing along the middle of the drawing.
 */
async function enterNeighbour(page: Page, path: string) {
  const box = (await page.locator(".scroll .area").boundingBox())!;
  const canvas = page.locator(".scroll canvas");
  const y = box.y + box.height / 2;
  for (let x = box.x + 4; x < box.x + box.width - 4; x += 8) {
    await page.mouse.move(x, y);
    if ((await canvas.getAttribute("title"))?.includes(path)) {
      await page.mouse.dblclick(x, y);
      return;
    }
  }
  throw new Error(`${path} is not drawn`);
}

const inspector = (page: Page) => page.locator("aside");
/** The tile list's arch names, top first. */
const listed = (page: Page) =>
  inspector(page)
    .locator("ol > li")
    .evaluateAll((lis) =>
      lis.map((li) => (li as HTMLElement).innerText.split("\n")[0]!.trim()),
    );

test.describe("map viewer", () => {
  test("shows the map with its name, size and objects", async ({ page }) => {
    await openMap(page, "maps/test/start");
    // 30 floors, the exit, the cart, the chest, the tower and 6 walls.
    await expect(page.getByText("6 × 5, 40 objects")).toBeVisible();
    await expect(page.getByText("Start", { exact: true })).toBeVisible();
  });

  test("lists what is on the tile under the pointer", async ({ page }) => {
    await openMap(page, "maps/test/start");
    const t = await tile(page, 6, 4, 3);
    await page.mouse.move(t.x, t.y);
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 4, 3/);
    expect(await listed(page)).toEqual(["chest", "grass"]);
  });

  test("a click pins a tile and a second click lets go", async ({ page }) => {
    await openMap(page, "maps/test/start");
    const t = await tile(page, 6, 1, 1);
    await page.mouse.click(t.x, t.y);
    const unpin = inspector(page).getByRole("button", { name: "unpin" });
    await expect(unpin).toBeVisible();
    // The pinned tile stays shown while the pointer is elsewhere.
    const other = await tile(page, 6, 4, 3);
    await page.mouse.move(other.x, other.y);
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 1, 1/);
    await page.mouse.click(t.x, t.y);
    await expect(unpin).toHaveCount(0);
  });

  test("the inspector shows the values of the object chosen, the top one first", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    const t = await tile(page, 6, 0, 2);
    await page.mouse.click(t.x, t.y);
    const objects = inspector(page).getByRole("list", {
      name: "Objects on the tile",
    });
    const tower = objects.getByRole("button", { name: "tower" });
    const grass = objects.getByRole("button", { name: "grass" });
    await expect(tower).toHaveAttribute("aria-pressed", "true");
    await expect(grass).toHaveAttribute("aria-pressed", "false");
    // Its values, as the editor shows them, but read-only.
    const x = inspector(page).getByRole("textbox", {
      name: "destination",
      exact: true,
    });
    await expect(x).toHaveValue("3, 3");
    await expect(x).not.toBeEditable();
    await grass.click();
    await expect(grass).toHaveAttribute("aria-pressed", "true");
    await expect(
      inspector(page).getByRole("textbox", {
        name: "destination",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      inspector(page).getByRole("heading", { name: "grass", exact: true }),
    ).toBeVisible();
    // Another tile starts with its top object again.
    const chest = await tile(page, 6, 4, 3);
    await page.mouse.click(chest.x, chest.y);
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 4, 3/);
    await expect(objects.getByRole("button").first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("NPCs on the map can be talked to", async ({ page }) => {
    await openMap(page, "maps/test/gatehouse");
    // A porter with old-style @match lines.
    const porter = await tile(page, 3, 2, 2);
    await page.mouse.click(porter.x, porter.y);
    await inspector(page).getByRole("button", { name: "Talk to it…" }).click();
    let talk = page.getByRole("dialog", { name: "Talk to Porter" });
    await talk.getByLabel("Say to the NPC").fill("Hi there");
    await talk.getByLabel("Say to the NPC").press("Enter");
    const log = talk.getByRole("list", { name: "Conversation" });
    await expect(log).toContainText("Welcome, traveller.");
    await talk.getByRole("button", { name: "What do you do?" }).click();
    await expect(log).toContainText("You reply: What do you do?");
    await expect(log).toContainText("I carry bags.");
    await talk.getByRole("button", { name: "Close" }).click();

    // The guard's dialogue is in the file its npc_dialog names.
    const guard = await tile(page, 3, 0, 2);
    await page.mouse.click(guard.x, guard.y);
    await inspector(page).getByRole("button", { name: "Talk to it…" }).click();
    talk = page.getByRole("dialog", { name: "Talk to Gate guard" });
    await expect(
      talk.getByRole("link", { name: "maps/test/guard.msg" }),
    ).toBeVisible();
    await talk.getByLabel("Say to the NPC").fill("hello");
    await talk.getByLabel("Say to the NPC").press("Enter");
    await expect(talk.getByText("Halt! Who goes there?")).toBeVisible();
  });

  test("dragging moves the pinned tile", async ({ page }) => {
    await openMap(page, "maps/test/start");
    const from = await tile(page, 6, 1, 1);
    const to = await tile(page, 6, 4, 3);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await page.mouse.move(5, 5);
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 4, 3/);
  });

  test("big objects are listed on every tile they cover, as drawn", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    // The cart's head is on 3,0 and its second part on 4,0.
    for (const x of [3, 4]) {
      const t = await tile(page, 6, x, 0);
      await page.mouse.move(t.x, t.y);
      await expect(inspector(page).locator("h3").first()).toHaveText(
        new RegExp(`Tile ${x}, 0`),
      );
      expect(await listed(page)).toEqual(["cart", "grass"]);
    }
    const part = await tile(page, 6, 4, 0);
    await page.mouse.click(part.x, part.y);
    await expect(inspector(page)).toContainText("part of a big object at");
    await inspector(page).getByRole("button", { name: "3, 0" }).click();
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 3, 0/);
  });

  test("double-clicking an exit opens the map it leads to", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    const exit = await tile(page, 6, 2, 2);
    await page.mouse.dblclick(exit.x, exit.y);
    await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest&x=1&y=1$/);
    await loaded(page, "maps/test/dest");
    await expect(page.getByText("4 × 4, 17 objects")).toBeVisible();
    // The tile the exit leads to is pointed out.
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 1, 1/);
    // The new map has the focus, so + and - and the arrow keys work on it.
    await expect(
      page.getByRole("application", { name: /^Map maps\/test\/dest/ }),
    ).toBeFocused();
    // And back again.
    await page.mouse.move(5, 5);
    const back = await tile(page, 4, 0, 0);
    await page.mouse.dblclick(back.x, back.y);
    await expect(page).toHaveURL(/#file=maps%2Ftest%2Fstart&x=2&y=2$/);
    await loaded(page, "maps/test/start");
  });

  test("an exit to a random map is no problem, and leads to its last map", async ({
    page,
  }) => {
    await openMap(page, "maps/test/random");
    await expect(page.locator("section.problems li")).toHaveCount(0);
    const overview = page.locator("section.mapoverview");
    await showPaneTab(page, "Overview");
    await overview.getByRole("button", { name: /^Exits/ }).click();
    await expect(overview.locator(".row")).toHaveText([
      /1, 1\s*door\s*→ a random map \(onion, 20 × 20, 2 levels\), ending at maps\/test\/start/,
    ]);
    // The inspector says so, and follows it to the map it ends at.
    // From the keyboard: to the door at 1,1, and Enter.
    await page.keyboard.press("g");
    for (const k of ["ArrowRight", "ArrowRight", "ArrowDown"])
      await page.keyboard.press(k);
    await expect(inspector(page)).toContainText(
      "leads to a random map (onion, 20 × 20, 2 levels), ending at maps/test/start",
    );
    await page.keyboard.press("Enter");
    await loaded(page, "maps/test/start");
  });

  test("the overview and X go to the map's exits", async ({ page }) => {
    await openMap(page, "maps/test/start");
    await showPaneTab(page, "Overview");
    const overview = page.locator("section.mapoverview");
    await overview.getByRole("button", { name: /^Exits/ }).click();
    await overview.locator(".row").nth(1).click();
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 0, 2/);
    await page.keyboard.press("x");
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 2, 2/);
    await page.keyboard.press("x");
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 0, 2/);
    // Also with a button focused, after clicking it.
    await overview.getByRole("button", { name: /^Exits/ }).click();
    await page.keyboard.press("x");
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 2, 2/);
  });

  test("lists the map's problems; choosing one inspects its tile", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    const problems = page.locator("section.problems");
    await expect(problems.locator("h3")).toHaveText(
      "Problems: 0 errors, 2 warnings",
    );
    // The tab's icon is coloured by what was found, and says it.
    const tab = page.getByRole("button", { name: "Problems", exact: true });
    await expect(tab).toHaveAccessibleDescription(/0 errors, 2 warnings/);
    await expect(tab.locator("svg")).toHaveAttribute(
      "style",
      /var\(--warning\)/,
    );
    await showPaneTab(page, "Problems");
    await problems.getByRole("button", { name: /tower/ }).click();
    await expect(inspector(page).locator("h3").first()).toHaveText(/Tile 0, 2/);
    // The tile's problems are its tooltip. (The click on the problem may
    // have scrolled the page past the map.)
    await page.locator(".scroll .area").scrollIntoViewIfNeeded();
    const t = await tile(page, 6, 2, 2);
    await page.mouse.move(t.x, t.y);
    await expect(page.locator(".scroll canvas")).toHaveAttribute(
      "title",
      /not absolute/,
    );
  });

  test("double-clicking a neighbouring map goes there, focused", async ({
    page,
  }) => {
    await openMap(page, "maps/test/west");
    await enterNeighbour(page, "maps/test/east");
    await loaded(page, "maps/test/east");
    const map = page.getByRole("application", {
      name: /^Map maps\/test\/east/,
    });
    await expect(map).toBeFocused();
    // + zooms the new map from the keyboard.
    const area = page.locator(".scroll .area");
    const before = (await area.boundingBox())!.width;
    await page.keyboard.press("+");
    await expect
      .poll(async () => (await area.boundingBox())!.width)
      .toBeGreaterThan(before);
  });

  test("in the editor, the copy of a neighbouring map opens focused", async ({
    page,
  }) => {
    await openMap(page, "maps/test/west");
    await page.keyboard.press("Control+s");
    await expect(page).toHaveURL(/#copy=\d+/);
    const west = page.getByRole("application", {
      name: /^Map maps\/test\/west/,
    });
    await expect(west).toBeVisible();
    await enterNeighbour(page, "maps/test/east");
    const east = page.getByRole("application", {
      name: /^Map maps\/test\/east/,
    });
    await expect(east).toBeVisible();
    await expect(east).toBeFocused();
  });

  test("double-clicking an exit works after clicking around", async ({
    page,
  }) => {
    // Pinning, unpinning and dragging first must not break double-clicks.
    await openMap(page, "maps/test/start");
    const a = await tile(page, 6, 1, 1);
    const b = await tile(page, 6, 4, 3);
    await page.mouse.click(a.x, a.y);
    await page.mouse.click(b.x, b.y);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    const exit = await tile(page, 6, 2, 2);
    await page.mouse.click(exit.x, exit.y);
    await page.waitForTimeout(600);
    await page.mouse.dblclick(exit.x, exit.y);
    await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest&x=1&y=1$/);
  });

  test("double-clicking a big exit on any of its tiles follows it", async ({
    page,
  }) => {
    // The tower's head is on 0,2; 1,3 is its far corner.
    for (const [x, y] of [
      [0, 2],
      [1, 3],
    ]) {
      await openMap(page, "maps/test/start");
      const t = await tile(page, 6, x!, y!);
      await page.mouse.dblclick(t.x, t.y);
      await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest&x=3&y=3$/);
    }
  });

  test("double-clicking a big object that is not an exit stays", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    const cart = await tile(page, 6, 4, 0);
    await page.mouse.dblclick(cart.x, cart.y);
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#file=maps%2Ftest%2Fstart$/);
  });

  test("the View menu opens over the map, not under the file list", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    await page.getByRole("button", { name: "View", exact: true }).click();
    const panel = page.getByRole("group", { name: "View settings" });
    await expect(panel).toBeVisible();
    const p = await panel.boundingBox();
    const main = await page.locator("main").boundingBox();
    expect(p && main).toBeTruthy();
    expect(p!.x).toBeGreaterThanOrEqual(main!.x);
    // Nothing covers it: the topmost element at its middle is inside it.
    const onTop = await panel.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      return !!hit && el.contains(hit);
    });
    expect(onTop).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  test("layers can be hidden, and stay hidden", async ({ page }) => {
    await openMap(page, "maps/test/start");
    const pixels = () =>
      page
        .locator(".scroll canvas")
        .first()
        .evaluate((c: HTMLCanvasElement) => {
          const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
          let h = 0;
          for (let i = 0; i < d.data.length; i += 4)
            h = (h * 31 + d.data[i]! + d.data[i + 1]! * 7) >>> 0;
          return h;
        });
    const before = await pixels();
    await page.getByRole("button", { name: "View", exact: true }).click();
    const panel = page.getByRole("group", { name: "View settings" });
    await panel.getByRole("checkbox", { name: "Walls and doors" }).uncheck();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Hidden: walls and doors")).toBeVisible();
    await expect.poll(pixels).not.toBe(before);

    // Remembered in the browser.
    await page.reload();
    await loaded(page, "maps/test/start");
    await expect(page.getByText("Hidden: walls and doors")).toBeVisible();
    await page.getByRole("button", { name: "View", exact: true }).click();
    await expect(
      panel.getByRole("checkbox", { name: "Walls and doors" }),
    ).not.toBeChecked();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Show all" }).click();
    await expect(page.getByText(/^Hidden:/)).toHaveCount(0);
    await expect.poll(pixels).toBe(before);
  });

  test("clicking a setting's text toggles it and keeps the menu open", async ({
    page,
  }) => {
    await openMap(page, "maps/test/start");
    await page.getByRole("button", { name: "View", exact: true }).click();
    const panel = page.getByRole("group", { name: "View settings" });
    const box = panel.getByRole("checkbox", { name: "Monsters", exact: true });
    await expect(box).toBeChecked();
    // On the words, well clear of the box itself.
    await panel.getByText("Monsters", { exact: true }).click({
      position: { x: 60, y: 8 },
    });
    await expect(box).not.toBeChecked();
    await expect(panel).toBeVisible();
    await panel.getByText("Monsters", { exact: true }).click({
      position: { x: 60, y: 8 },
    });
    await expect(box).toBeChecked();
    await expect(panel).toBeVisible();
  });

  test("the minimap shows a map too big for the view, and moves it", async ({
    page,
  }) => {
    // Small enough to fit: no minimap.
    await openMap(page, "maps/test/start");
    await expect(page.locator(".minimap")).toHaveCount(0);

    await openMap(page, "maps/test/big");
    const minimap = page.locator(".minimap");
    await expect(minimap).toBeVisible();
    const scroller = page.locator(".scroll");
    const pos = () =>
      scroller.evaluate((el) => [
        el.scrollLeft,
        el.scrollTop,
        el.scrollWidth - el.clientWidth,
        el.scrollHeight - el.clientHeight,
      ]);
    const box = (await minimap.boundingBox())!;
    // A click in its bottom right corner goes to the end of the map, and
    // focuses the map.
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.mouse.click(box.x + box.width - 3, box.y + box.height - 3);
    await expect(
      page.getByRole("application", { name: /^Map maps\/test\/big/ }),
    ).toBeFocused();
    await expect
      .poll(async () => {
        const [x, y, maxX, maxY] = await pos();
        return maxX > 0 && x === maxX && y === maxY;
      })
      .toBe(true);
    // The outline of what is in view is there too.
    const view = (await minimap.locator(".in-view").boundingBox())!;
    expect(view.x + view.width).toBeGreaterThan(box.x + box.width - 8);

    // Dragging to the top left corner goes back to the start.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 2, box.y + 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await pos()).slice(0, 2)).toEqual([0, 0]);
    // It only moved the view: no tile was pinned.
    await expect(
      inspector(page).getByRole("button", { name: "unpin" }),
    ).toHaveCount(0);

    // The View menu turns it off.
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page
      .getByRole("group", { name: "View settings" })
      .getByRole("checkbox", { name: "Minimap" })
      .uncheck();
    await page.keyboard.press("Escape");
    await expect(minimap).toHaveCount(0);
  });

  test("the minimap moves with the right button, and Shift+M hides it", async ({
    page,
  }) => {
    await openMap(page, "maps/test/big");
    const minimap = page.locator(".minimap");
    const scroller = page.locator(".scroll");
    const view = (await scroller.boundingBox())!;
    const before = (await minimap.boundingBox())!;
    const scrolled = () =>
      scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    const start = await scrolled();

    // Dragged with the right button to the top left of the view.
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(view.x + 20, view.y + 20, { steps: 5 });
    await page.mouse.up({ button: "right" });
    const after = (await minimap.boundingBox())!;
    // As far as it goes: against the view's top left corner.
    expect(Math.abs(after.x - view.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(after.y - view.y)).toBeLessThanOrEqual(3);
    // Only the minimap moved, not the view.
    expect(await scrolled()).toEqual(start);

    // Where it was put is remembered.
    await page.reload();
    await loaded(page, "maps/test/big");
    const again = (await minimap.boundingBox())!;
    expect(Math.abs(again.x - after.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(again.y - after.y)).toBeLessThanOrEqual(1);

    // Shift+M on the map hides it and shows it again.
    await page.locator(".scroll canvas").focus();
    await page.keyboard.press("Shift+M");
    await expect(minimap).toHaveCount(0);
    await page.keyboard.press("Shift+M");
    await expect(minimap).toBeVisible();

    // So does the Ctrl+K palette.
    await page.keyboard.press("Control+k");
    await page
      .getByRole("combobox", { name: "Search commands, files and arches" })
      .fill("minimap");
    await expect(
      page.locator("#palette-results").getByRole("option", { selected: true }),
    ).toContainText("Hide the minimap");
    await page.keyboard.press("Enter");
    await expect(minimap).toHaveCount(0);
  });

  test("dragging with the middle button scrolls the map", async ({ page }) => {
    await openMap(page, "maps/test/big");
    const scroller = page.locator(".scroll");
    const box = (await scroller.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(cx - 200, cy - 150, { steps: 5 });
    await page.mouse.up({ button: "middle" });
    const pos = await scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    expect(pos[0]).toBeGreaterThanOrEqual(195);
    expect(pos[0]).toBeLessThanOrEqual(205);
    expect(pos[1]).toBeGreaterThanOrEqual(145);
    expect(pos[1]).toBeLessThanOrEqual(155);
    // It scrolled only: no tile was pinned.
    await expect(
      inspector(page).getByRole("button", { name: "unpin" }),
    ).toHaveCount(0);
  });
});

test.describe("map editor", () => {
  /** Starts a copy of a new file holding a fixture map, unique per test. */
  async function newCopy(
    page: Page,
    name: string,
    from = "maps/test/big",
  ): Promise<number> {
    const text = await (
      await page.request.get(`/api/v1/content/${from}`)
    ).text();
    const res = await page.request.post("/api/v1/copies", {
      data: { path: `maps/test/${name}`, new: true, content: text },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: number }).id;
  }

  test("dragging with the middle button scrolls without editing", async ({
    page,
  }, info) => {
    const id = await newCopy(page, `e2e-${info.project.name}-${Date.now()}`);
    const index = page.waitForResponse((r) =>
      r.url().endsWith("/api/v1/arches"),
    );
    await page.goto(`/#copy=${id}`);
    await index;
    const scroller = page.locator(".scroll");
    await expect(scroller.locator("canvas")).toBeVisible();
    // Paint is the tool most likely to change the map if the press leaked.
    await page.getByRole("button", { name: "Paint", exact: true }).click();
    const box = (await scroller.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(cx - 120, cy - 90, { steps: 5 });
    await page.mouse.up({ button: "middle" });
    const pos = await scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    expect(pos[0]).toBeGreaterThan(100);
    expect(pos[1]).toBeGreaterThan(70);
    await expect(
      page.getByRole("button", { name: "Undo", exact: true }),
    ).toBeDisabled();
    const copy = await (await page.request.get(`/api/v1/copies/${id}`)).json();
    expect(copy.versions).toHaveLength(1);
  });

  /** Opens a copy in the editor and waits for its map and arches. */
  async function openCopy(page: Page, id: number) {
    const index = page.waitForResponse((r) =>
      r.url().endsWith("/api/v1/arches"),
    );
    await page.goto(`/#copy=${id}`);
    await index;
    await expect(page.locator(".scroll canvas")).toBeVisible();
  }

  test("the minimap moves and hides without editing the map", async ({
    page,
  }, info) => {
    const id = await newCopy(page, `e2e-${info.project.name}-${Date.now()}`);
    await openCopy(page, id);
    // Paint is the tool most likely to change the map if a press leaked.
    const paint = page.getByRole("button", { name: "Paint", exact: true });
    await paint.click();
    const minimap = page.locator(".minimap");
    await expect(minimap).toBeVisible();
    // The page scrolls; the minimap is at the bottom of the map view.
    await minimap.scrollIntoViewIfNeeded();
    const box = (await minimap.boundingBox())!;
    // Moved with the right button, which erases on the map itself.
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(box.x - 80, box.y - 60, { steps: 5 });
    await page.mouse.up({ button: "right" });
    const moved = (await minimap.boundingBox())!;
    expect(moved.x).toBeLessThan(box.x - 70);
    expect(moved.y).toBeLessThan(box.y - 50);
    // A click on it moves the view.
    await page.mouse.click(moved.x + 5, moved.y + 5);
    await expect(
      page.getByRole("button", { name: "Undo", exact: true }),
    ).toBeDisabled();

    // Shift+M hides it and keeps the tool: M alone chooses Move.
    await page.locator(".scroll canvas").focus();
    await page.keyboard.press("Shift+M");
    await expect(minimap).toHaveCount(0);
    await expect(paint).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Shift+M");
    await expect(minimap).toBeVisible();
    // Also just after clicking a tool's button.
    await paint.click();
    await page.keyboard.press("Shift+M");
    await expect(minimap).toHaveCount(0);
    await expect(paint).toHaveAttribute("aria-pressed", "true");
    // And + and - zoom from there too.
    const width = () =>
      page.locator(".scroll .area").evaluate((el) => el.clientWidth);
    const before = await width();
    await page.keyboard.press("+");
    await expect.poll(width).toBeGreaterThan(before);
    await page.keyboard.press("-");
    await expect.poll(width).toBe(before);
    const copy = await (await page.request.get(`/api/v1/copies/${id}`)).json();
    expect(copy.versions).toHaveLength(1);
  });

  test("double-clicking an exit with Select opens the copy of its map", async ({
    page,
  }, info) => {
    // A copy of test/start next to the fixture maps, its exit leading to
    // test/summit-<browser> (left uncopied by the others), and the
    // user's copy of that.
    const b = info.project.name;
    const text = await (
      await page.request.get("/api/v1/content/maps/test/start")
    ).text();
    const res = await page.request.post("/api/v1/copies", {
      data: {
        path: `maps/test/e2e-exit-${b}-${Date.now()}`,
        new: true,
        content: text.replaceAll("slaying dest", `slaying summit-${b}`),
      },
    });
    expect(res.status()).toBe(201);
    const { id } = (await res.json()) as { id: number };
    const dest = await copyOf(page, `maps/test/summit-${b}`);
    await openCopy(page, id);
    await expect(
      page.getByRole("button", { name: "Select", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const exit = await tile(page, 6, 2, 2);
    await page.mouse.dblclick(exit.x, exit.y);
    await expect(page).toHaveURL(new RegExp(`#copy=${dest}&x=1&y=1$`));
    // The tile it leads to is selected, with its top object.
    await expect(
      page.getByRole("heading", { name: /^Tile 1, 1/ }),
    ).toBeVisible();
  });

  test("an exit leads to the map in the viewer until there is a copy of it", async ({
    page,
  }, info) => {
    const b = info.project.name;
    const top = `maps/test/top-${b}`;
    // From an earlier run: no copy of the map the exit leads to.
    const copies = (await (
      await page.request.get("/api/v1/copies")
    ).json()) as { id: number; path: string }[];
    for (const c of copies.filter((c) => c.path === top))
      await page.request.delete(`/api/v1/copies/${c.id}`);

    // From the viewer, and from a copy in the editor: the viewer.
    const lookout = await copyOf(page, `maps/test/lookout-${b}`);
    await openCopy(page, lookout);
    let door = await tile(page, 3, 1, 1);
    await page.mouse.dblclick(door.x, door.y);
    const viewed = new RegExp(`#file=${encodeURIComponent(top)}&x=1&y=0$`);
    await expect(page).toHaveURL(viewed);
    await page.goto(`/#file=${encodeURIComponent(`maps/test/lookout-${b}`)}`);
    await expect(
      page.locator(".page:not([hidden]) .scroll canvas"),
    ).toBeVisible();
    door = await tile(page, 3, 1, 1);
    await page.mouse.dblclick(door.x, door.y);
    await expect(page).toHaveURL(viewed);

    // Once there is a copy, both lead to it in the editor.
    const mine = await copyOf(page, top);
    const edited = new RegExp(`#copy=${mine}&x=1&y=0$`);
    await page.goto(`/#file=${encodeURIComponent(`maps/test/lookout-${b}`)}`);
    await expect(
      page.locator(".page:not([hidden]) .scroll canvas"),
    ).toBeVisible();
    door = await tile(page, 3, 1, 1);
    await page.mouse.dblclick(door.x, door.y);
    await expect(page).toHaveURL(edited);
    await page.goto(`/#copy=${lookout}`);
    await expect(
      page.locator(".page:not([hidden]) .scroll canvas"),
    ).toBeVisible();
    door = await tile(page, 3, 1, 1);
    await page.mouse.dblclick(door.x, door.y);
    await expect(page).toHaveURL(edited);
  });

  test("View git version shows the same part of the map", async ({ page }) => {
    const id = await copyOf(page, "maps/test/big");
    await openCopy(page, id);
    /** The tile at the view's top left corner. */
    const corner = () =>
      page.locator(".page:not([hidden]) .scroll").evaluate((el) => {
        const area = el.querySelector(".area")!;
        const size = area.getBoundingClientRect().width / 80;
        return [
          Math.round(el.scrollLeft / size),
          Math.round(el.scrollTop / size),
        ];
      });
    await page
      .locator(".page:not([hidden]) .scroll")
      .evaluate((el) => el.scrollTo(el.scrollWidth / 3, el.scrollHeight / 4));
    const here = await corner();
    expect(here[0]).toBeGreaterThan(5);
    await showPaneTab(page, "File");
    await page.getByRole("button", { name: "View git version" }).click();
    await expect(page).toHaveURL(/#file=maps%2Ftest%2Fbig$/);
    await expect(async () => expect(await corner()).toEqual(here)).toPass();
  });

  test("double-clicking an exit with another tool does not follow it", async ({
    page,
  }, info) => {
    const id = await newCopy(
      page,
      `e2e-paint-${info.project.name}-${Date.now()}`,
      "maps/test/start",
    );
    await openCopy(page, id);
    await page.getByRole("button", { name: "Line", exact: true }).click();
    const exit = await tile(page, 6, 2, 2);
    await page.mouse.dblclick(exit.x, exit.y);
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(new RegExp(`#copy=${id}$`));
  });
});
