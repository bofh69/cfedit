// The inspector's object editor: the type picker, the treasure list
// picker, the Raw view's arch values and value problems, the object's
// problems, events, the random map settings and "Go there", on a copy of
// a small map made here.

import { expect, test, type Page } from "./test";
import { showPaneTab } from "./layout";

// 3×3, no floor, so a tile's top object is the one tested:
// - 0,0: a chest with a Str no 8-bit field holds, a treasure list and a
//   say event;
// - 1,1: an exit to a random map;
// - 2,2: an exit to test/dest, tile 1,1.
const MAP = `arch map
name Object editor
width 3
height 3
end
arch chest
Str 200
randomitems chest_loot
arch event_say
title Python
slaying /test/hello.py
end
end
arch door
x 1
y 1
slaying /!
msg
layoutstyle onion
xsize 20
endmsg
end
arch door
x 2
y 2
slaying dest
hp 1
sp 1
end
`;

/** Opens a new copy of MAP in the editor; returns its id. */
async function openCopy(page: Page, name: string): Promise<number> {
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-${name}-${Date.now()}`,
      new: true,
      content: MAP,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  const index = page.waitForResponse((r) => r.url().endsWith("/api/v1/arches"));
  await page.goto(`/#copy=${id}`);
  await index;
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\// }),
  ).toBeVisible();
  return id;
}

/** Selects tile x, y from the keyboard and shows the inspector. */
async function selectTile(page: Page, x: number, y: number) {
  await page.keyboard.press("g");
  // The first arrow key selects tile 0, 0.
  await page.keyboard.press("ArrowRight");
  for (let i = 0; i < x; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < y; i++) await page.keyboard.press("ArrowDown");
  await showPaneTab(page, "Tile");
}

async function saved(page: Page, id: number): Promise<string> {
  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  return (await page.request.get(`/api/v1/copies/${id}/content`)).text();
}

test("the type picker changes the type in one edit", async ({ page }, info) => {
  const id = await openCopy(page, `type-${info.project.name}`);
  await selectTile(page, 0, 0);
  const picker = page.getByRole("combobox", { name: "Type", exact: true });
  await expect(picker.locator("option:checked")).toHaveText(
    "Container (type 122)",
  );
  await picker.selectOption({ label: "Weapon (type 15)" });
  await expect(picker.locator("option:checked")).toHaveText("Weapon (type 15)");
  expect(await saved(page, id)).toContain(
    "arch chest\nStr 200\nrandomitems chest_loot\ntype 15\narch event_say\n",
  );
  // One step undoes it.
  await page.keyboard.press("Control+z");
  await expect(picker.locator("option:checked")).toHaveText(
    "Container (type 122)",
  );
});

test("a treasure list opens from the form", async ({ page }, info) => {
  await openCopy(page, `treasure-${info.project.name}`);
  await selectTile(page, 0, 0);
  await page.getByRole("button", { name: "Open list" }).click();
  await expect(page).toHaveURL(
    new RegExp(`#file=${encodeURIComponent("arch/misc/chest.trs")}`),
  );
});

test("the arch's file opens in the viewer from the form", async ({
  page,
}, info) => {
  await openCopy(page, `archfile-${info.project.name}`);
  await selectTile(page, 1, 1);
  await page.locator("details.about summary").click();
  await page.getByRole("link", { name: "exit/door.arc" }).click();
  await expect(page).toHaveURL(
    new RegExp(`#file=${encodeURIComponent("arch/exit/door.arc")}$`),
  );
});

test("the arch's file opens in your copy of it", async ({ page }, info) => {
  // Both browsers share one copy of the chest's file: the second is told
  // which copy it already has.
  const res = await page.request.post("/api/v1/copies", {
    data: { path: "arch/misc/chest.arc" },
  });
  expect([201, 409]).toContain(res.status());
  const body = (await res.json()) as { id?: number; copy_id?: number };
  const copy = body.id ?? body.copy_id;
  await openCopy(page, `archcopy-${info.project.name}`);
  await selectTile(page, 0, 0);
  await page.locator("details.about summary").click();
  await page.getByRole("link", { name: "misc/chest.arc" }).click();
  await expect(page).toHaveURL(new RegExp(`#copy=${copy}$`));
});

test("the object's problems, the arch's values and bad values", async ({
  page,
}, info) => {
  const id = await openCopy(page, `raw-${info.project.name}`);
  await selectTile(page, 0, 0);
  await expect(
    page.getByRole("list", { name: "Problems with this object" }),
  ).toContainText(/Str “200” is outside -128 to 127/);

  await page.getByRole("button", { name: "Raw", exact: true }).click();
  // The problems stay in the Raw view.
  await expect(
    page.getByRole("list", { name: "Problems with this object" }),
  ).toBeVisible();
  const str = page.getByRole("textbox", { name: "Str", exact: true });
  await expect(str).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator(".bad", { hasText: "“200”" })).toBeVisible();

  await page.getByRole("button", { name: /^Show the arch's values/ }).click();
  await page.getByRole("button", { name: "Override face" }).click();
  await expect(
    page.getByRole("textbox", { name: "face", exact: true }),
  ).toHaveValue("chest.111");
  expect(await saved(page, id)).toContain("face chest.111\n");
});

test("events are listed, added, opened and removed", async ({ page }, info) => {
  const id = await openCopy(page, `events-${info.project.name}`);
  await selectTile(page, 0, 0);
  await expect(
    page.getByRole("textbox", { name: "Script of the say event" }),
  ).toHaveValue("/test/hello.py");

  await page
    .getByRole("combobox", { name: "Kind of the new event" })
    .selectOption("apply");
  await page
    .getByRole("textbox", { name: "Script of the new event" })
    .fill("/test/apply.py");
  await page.getByRole("button", { name: "Add event" }).click();
  await expect(
    page.getByRole("textbox", { name: "Script of the apply event" }),
  ).toHaveValue("/test/apply.py");
  let text = await saved(page, id);
  expect(text).toContain(
    "arch event_apply\ntitle Python\nslaying /test/apply.py\nend\n",
  );

  await page.getByRole("button", { name: "Remove the say event" }).click();
  await expect(
    page.getByRole("textbox", { name: "Script of the say event" }),
  ).toHaveCount(0);
  text = await saved(page, id);
  expect(text).not.toContain("event_say");

  await page.getByRole("button", { name: "Open script" }).click();
  await expect(page).toHaveURL(
    new RegExp(`#file=${encodeURIComponent("maps/test/apply.py")}`),
  );
});

test("a random map's settings are edited in a dialog", async ({
  page,
}, info) => {
  const id = await openCopy(page, `random-${info.project.name}`);
  await selectTile(page, 1, 1);
  await page.getByRole("button", { name: "Random map settings…" }).click();
  const dialog = page.getByRole("dialog", { name: "Random map settings" });
  await expect(dialog).toBeVisible();
  const width = dialog.getByRole("textbox", { name: "Width", exact: true });
  await expect(width).toHaveValue("20");
  await width.fill("30");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect(await saved(page, id)).toContain(
    "msg\nlayoutstyle onion\nxsize 30\nendmsg\n",
  );
});

test("Go there follows an exit's path", async ({ page }, info) => {
  await openCopy(page, `follow-${info.project.name}`);
  await selectTile(page, 2, 2);
  await page.getByRole("button", { name: "Go there" }).click();
  await expect(page).toHaveURL(
    new RegExp(`#file=${encodeURIComponent("maps/test/dest")}&x=1&y=1$`),
  );
});

test("a focused field shows what the attribute does", async ({
  page,
}, info) => {
  await openCopy(page, `help-${info.project.name}`);
  await selectTile(page, 0, 0);
  const str = page.getByRole("textbox", { name: "reduce weight %" });
  const help = await str
    .locator("xpath=ancestor::tr")
    .getAttribute("data-help");
  expect(help).toBeTruthy();
  await str.focus();
  await expect(page.locator("p.help")).toHaveText(help!);
  await expect(str).toHaveAccessibleDescription(help!);
  // Leaving the field clears it.
  await page.keyboard.press("Tab");
  await expect(str).not.toHaveAttribute("aria-describedby", /./);
});
