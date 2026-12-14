// Files and copies in tabs: a preview tab for files looked at, a tab of
// its own for each copy, which keeps its unsaved edits while another tab
// is in front and asks before it closes. Maps are the fixture's
// (e2e/server.mjs).

import { expect, test, type Page } from "@playwright/test";
import { mapOf } from "./layout";

const tabs = (page: Page) => page.getByRole("tablist", { name: "Open files" });
const tab = (page: Page, name: RegExp) => tabs(page).getByRole("tab", { name });
/** The tab panel in front; the others are hidden. */
const shown = (page: Page) => page.locator(".page:not([hidden])");

async function names(page: Page): Promise<string[]> {
  return tabs(page)
    .getByRole("tab")
    .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
}

/** The middle of tile (x, y) of the map in front, `width` tiles wide. */
async function tile(page: Page, width: number, x: number, y: number) {
  const box = (await shown(page).locator(".scroll .area").boundingBox())!;
  const size = box.width / width;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

/** A copy of `from` next to the fixture maps, opened in its tab. */
async function openCopy(
  page: Page,
  name: string,
  from = "maps/test/start",
  edit = (text: string) => text,
) {
  const text = await (await page.request.get(`/api/v1/content/${from}`)).text();
  const res = await page.request.post("/api/v1/copies", {
    data: { path: `maps/test/${name}`, new: true, content: edit(text) },
  });
  expect(res.status()).toBe(201);
  const { id } = (await res.json()) as { id: number };
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(shown(page).locator(".scroll canvas")).toBeVisible();
  return id;
}

test("files open in the preview tab, and a kept tab stays", async ({
  page,
}) => {
  await page.goto("/#file=maps%2Ftest%2Fstart");
  await expect(tab(page, /^start \(in git\)/)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // The next file takes the preview tab's place.
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await expect(mapOf(page, "maps/test/dest")).toBeVisible();
  expect(await names(page)).toEqual(["dest (in git)"]);
  // Kept, it stays when another file opens.
  await tab(page, /^dest/).dblclick();
  await page.goto("/#file=maps%2Ftest%2Fstart");
  await expect(mapOf(page, "maps/test/start")).toBeVisible();
  expect(await names(page)).toEqual(["dest (in git)", "start (in git)"]);
  await expect(tab(page, /^start/)).toHaveAttribute("aria-selected", "true");

  // A click shows a tab; Alt+. and Alt+, step through them.
  await tab(page, /^dest/).click();
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest$/);
  await expect(mapOf(page, "maps/test/dest")).toBeVisible();
  await page.keyboard.press("Alt+.");
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Fstart$/);
  await page.keyboard.press("Alt+,");
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest$/);

  // The middle button closes a tab; Alt+W the one in front.
  await tab(page, /^start/).click({ button: "middle" });
  expect(await names(page)).toEqual(["dest (in git)"]);
  await page.keyboard.press("Alt+w");
  await expect(tabs(page)).toBeHidden();
  await expect(page.getByText("Pick a file on the left.")).toBeVisible();

  // Kept over a reload.
  await page.goto("/#file=maps%2Ftest%2Fstart");
  await tab(page, /^start/).dblclick();
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await page.reload();
  await expect(tab(page, /^dest/)).toHaveAttribute("aria-selected", "true");
  expect(await names(page)).toEqual(["start (in git)", "dest (in git)"]);
});

test("a copy keeps its edits behind another tab, and asks before closing", async ({
  page,
}, info) => {
  const name = `e2e-tabs-${info.project.name}-${Date.now()}`;
  await openCopy(page, name);
  const copyTab = tab(page, new RegExp(`^${name}`));
  // An edit: the objects on tile 0, 0 deleted.
  const t = await tile(page, 6, 0, 0);
  await page.mouse.click(t.x, t.y);
  await page.keyboard.press("Delete");
  await expect(copyTab).toHaveAccessibleName(/unsaved/);

  // A file opens in a tab of its own; the copy's stays.
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await expect(mapOf(page, "maps/test/dest")).toBeVisible();
  expect(await names(page)).toHaveLength(2);
  // The copy behind it answers no keys and lists no commands.
  await shown(page).getByRole("application").click();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", {
    name: "Search commands, files and arches",
  });
  await box.fill("undo");
  await expect(page.getByRole("option", { name: /Undo/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Back in front, the edit is still there, and can be undone.
  await copyTab.click();
  await expect(shown(page).getByText(/Unsaved changes/)).toBeVisible();
  const undo = shown(page).getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeEnabled();

  // Closing it asks first; "no" keeps it open.
  const close = tabs(page).getByRole("button", { name: `Close ${name}` });
  page.once("dialog", (d) => void d.dismiss());
  await close.click();
  await expect(copyTab).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await close.click();
  await expect(copyTab).toHaveCount(0);
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Fdest$/);
});

test("an exit from a copy opens its map in a new tab, keeping the edits", async ({
  page,
}, info) => {
  const b = info.project.name;
  const name = `e2e-tabs-exit-${b}-${Date.now()}`;
  // The exit leads to the user's copy of its map (test/summit-<browser>,
  // as test/dest is left uncopied for the viewer's tests).
  const res = await page.request.post("/api/v1/copies", {
    data: { path: `maps/test/summit-${b}` },
  });
  const body = (await res.json()) as { id?: number; copy_id?: number };
  const dest = body.id ?? body.copy_id;
  const id = await openCopy(page, name, "maps/test/start", (t) =>
    t.replaceAll("slaying dest", `slaying summit-${b}`),
  );
  const t = await tile(page, 6, 0, 0);
  await page.mouse.click(t.x, t.y);
  await page.keyboard.press("Delete");
  // No question about saving: the copy stays open in its tab.
  page.on("dialog", () => {
    throw new Error("asked");
  });
  const exit = await tile(page, 6, 2, 2);
  await page.mouse.dblclick(exit.x, exit.y);
  await expect(page).toHaveURL(new RegExp(`#copy=${dest}&x=1&y=1$`));
  await expect(
    tab(page, new RegExp(`^summit-${b} \\(your copy`)),
  ).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, new RegExp(`^${name}`))).toHaveAccessibleName(
    /unsaved/,
  );
  // The keyboard reaches the tabs: Left goes to the copy's, Enter shows it.
  await tab(page, new RegExp(`^summit-${b}`)).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, new RegExp(`^${name}`))).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#copy=${id}$`));
  await expect(shown(page).getByText(/Unsaved changes/)).toBeVisible();
});

test("a copy brought back at a tile, or by its tab, keeps its edits", async ({
  page,
}, info) => {
  const name = `e2e-tabs-back-${info.project.name}-${Date.now()}`;
  const id = await openCopy(page, name);
  const copyTab = tab(page, new RegExp(`^${name}`));
  const t = await tile(page, 6, 0, 0);
  await page.mouse.click(t.x, t.y);
  await page.keyboard.press("Delete");
  await expect(copyTab).toHaveAccessibleName(/unsaved/);

  // Back at a tile, as an exit on another map leads there.
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await page.goto(`/#copy=${id}&x=4&y=3`);
  await expect(page.getByRole("heading", { name: /^Tile 4, 3/ })).toBeVisible();
  await expect(shown(page).getByText(/Unsaved changes/)).toBeVisible();

  // Then by its tab, which leaves the tile out.
  await tab(page, /^dest/).click();
  await copyTab.click();
  await expect(page).toHaveURL(new RegExp(`#copy=${id}$`));
  await expect(shown(page).getByText(/Unsaved changes/)).toBeVisible();
  await expect(copyTab).toHaveAccessibleName(/unsaved/);
  await expect(
    shown(page).getByRole("button", { name: "Undo", exact: true }),
  ).toBeEnabled();
});

test("an exit double-clicked with the Move tool says to use Select", async ({
  page,
}, info) => {
  const name = `e2e-tabs-move-${info.project.name}-${Date.now()}`;
  const id = await openCopy(page, name);
  await shown(page)
    .getByRole("button", { name: /^Move(?! or rename)/ })
    .click();
  const exit = await tile(page, 6, 2, 2);
  await page.mouse.dblclick(exit.x, exit.y);
  await expect(
    shown(page)
      .getByRole("status")
      .filter({ hasText: "Exits are followed with the Select tool" }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#copy=${id}$`));
  // The hint goes away by itself.
  await expect(
    shown(page)
      .getByRole("status")
      .filter({ hasText: "Exits are followed with the Select tool" }),
  ).toBeHidden({ timeout: 5000 });
});

test("a tab brought to the front at a tile shows that tile", async ({
  page,
}, info) => {
  // A window lower than the map's view, which then goes past its bottom.
  await page.setViewportSize({ width: 1280, height: 500 });
  // A copy of a big map, looked at from its top left corner.
  const name = `e2e-tabs-far-${info.project.name}-${Date.now()}`;
  const id = await openCopy(page, name, "maps/test/big");
  // Another tab in front, then the big map's tab at a far tile, as when
  // an exit on another map leads there.
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await expect(mapOf(page, "maps/test/dest")).toBeVisible();
  const far = `/#copy=${id}&x=70&y=60`;
  await page.goto(far);
  await expect(
    page.getByRole("heading", { name: /^Tile 70, 60/ }),
  ).toBeVisible();
  await inView(page, 70, 60);

  // Again, after looking elsewhere: the same tile is gone to again.
  await shown(page)
    .locator(".scroll")
    .evaluate((el) => el.scrollTo(0, 0));
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await page.goto(far);
  await inView(page, 70, 60);

  // After a reload, with the big map's tab behind another one.
  await shown(page)
    .locator(".scroll")
    .evaluate((el) => el.scrollTo(0, 0));
  await page.goto("/#file=maps%2Ftest%2Fdest");
  await page.reload();
  await expect(mapOf(page, "maps/test/dest")).toBeVisible();
  await page.goto(far);
  await inView(page, 70, 60);
});

/** Tile (x, y) of the 80 × 80 map in front is in its view, on screen. */
async function inView(page: Page, x: number, y: number) {
  await expect(async () => {
    const view = (await shown(page).locator(".scroll").boundingBox())!;
    const t = await tile(page, 80, x, y);
    expect(t.x).toBeGreaterThan(view.x);
    expect(t.x).toBeLessThan(view.x + view.width);
    expect(t.y).toBeGreaterThan(view.y);
    expect(t.y).toBeLessThan(view.y + view.height);
    expect(t.y).toBeLessThan(page.viewportSize()!.height);
  }).toPass({ timeout: 3000 });
}
