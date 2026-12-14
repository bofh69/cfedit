// Moving a map: its own paths to other maps are written anew from its new
// folder, and the paths on other maps that lead to it follow it, in the
// user's copies of those maps.

import { expect, test } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { frontTab, tabTip } from "./layout";

test("a tiled map moves into a folder, and its neighbour follows", async ({
  page,
  browserName,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, `mover${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "move test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  const started = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/east" },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(started.ok(), await started.text()).toBe(true);
  const { id } = (await started.json()) as { id: number };
  const target = `maps/test/far/east-${browserName}`;

  const checked = page.waitForResponse((r) =>
    new URL(r.url()).pathname.endsWith(`/api/v1/copies/${id}/check`),
  );
  await page.goto(`${ACCOUNTS}/#copy=${id}`);
  await checked;
  await page.getByRole("button", { name: "Move or rename…" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Move or rename maps/test/east",
  });
  const path = dialog.getByLabel("New path");
  await expect(path).toHaveValue("maps/test/east");
  await expect(dialog.getByRole("button", { name: "Move" })).toBeDisabled();
  await path.fill("arch/east");
  await expect(
    dialog.getByText("A file is moved within maps/ only."),
  ).toBeVisible();
  await path.fill(target);
  // Its own path to the west, and the west's path to it.
  await expect(dialog.getByText("tile_path_4:")).toContainText(
    "west → ../west",
  );
  await expect(dialog.getByLabel("maps/test/west")).toBeChecked();
  await expect(dialog.getByText("tile_path_2:")).toContainText(
    `east → far/east-${browserName}`,
  );
  await dialog.getByRole("button", { name: "Move" }).click();
  await expect(dialog).toBeHidden();

  await expect(frontTab(page)).toHaveAttribute("title", tabTip(target));
  await expect(
    page.getByText(`Moved from maps/test/east to ${target}.`),
  ).toBeVisible();
  await expect(
    page.getByText("as maps/test/east, which is deleted"),
  ).toBeVisible();
  const text = await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies/${id}/content`)
  ).text();
  expect(text).toContain("tile_path_4 ../west\n");

  const copies = (await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies`)
  ).json()) as { id: number; path: string; moved_from?: string }[];
  expect(copies.find((c) => c.id === id)?.moved_from).toBe("maps/test/east");
  const west = copies.find((c) => c.path === "maps/test/west");
  expect(west).toBeDefined();
  const westText = await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies/${west!.id}/content`)
  ).text();
  expect(westText).toContain(`tile_path_2 far/east-${browserName}\n`);

  // The git version is the file the copy was moved from.
  await page.getByRole("button", { name: "View git version" }).click();
  await expect(page).toHaveURL(/#file=maps%2Ftest%2Feast$/);
});

test("a map is copied to a new file, and the old one stays", async ({
  page,
  browserName,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, `copier${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "copy test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const target = `maps/test/far/east-copy-${browserName}`;

  await page.goto(`${ACCOUNTS}/#file=${encodeURIComponent("maps/test/east")}`);
  await page.getByRole("button", { name: "Copy to a new file…" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Copy maps/test/east to a new file",
  });
  // The name is picked out, to type over.
  await expect(dialog.getByLabel("New path")).toBeFocused();
  await page.keyboard.type("east2");
  await expect(dialog.getByLabel("New path")).toHaveValue("maps/test/east2");
  await dialog.getByLabel("New path").fill(target);
  await expect(dialog.getByText("tile_path_4:")).toContainText(
    "west → ../west",
  );
  await dialog.getByRole("button", { name: "Make the new file" }).click();
  await expect(dialog).toBeHidden();
  await expect(frontTab(page)).toHaveAttribute("title", tabTip(target));
  await expect(page.getByText("New file.")).toBeVisible();

  const copies = (await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies`)
  ).json()) as { id: number; path: string; origin_commit: string | null }[];
  expect(copies.map((c) => c.path)).toEqual([target]);
  const text = await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies/${copies[0]!.id}/content`)
  ).text();
  expect(text).toContain("tile_path_4 ../west\n");

  // Not onto a file in git.
  await page.getByRole("button", { name: "Copy to a new file…" }).click();
  const again = page.getByRole("dialog", {
    name: `Copy ${target} to a new file`,
  });
  await again.getByLabel("New path").fill("maps/test/west");
  await again.getByRole("button", { name: "Make the new file" }).click();
  await expect(again.getByRole("alert")).toContainText("already exists");
  await again.getByRole("button", { name: "Cancel" }).click();
});

test("an image is copied to a new file", async ({ page, browserName }) => {
  const admin = await adminApi();
  const user = await invite(admin, `imgcopier${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "copy test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const from = "arch/misc/chest.base.111.png";
  const target = `arch/misc/chest-${browserName}.base.111.png`;
  await page.goto(`${ACCOUNTS}/#file=${encodeURIComponent(from)}`);
  await page.getByRole("button", { name: "Copy to a new file…" }).click();
  const dialog = page.getByRole("dialog", {
    name: `Copy ${from} to a new file`,
  });
  await dialog.getByLabel("New path").fill(target);
  await dialog.getByRole("button", { name: "Make the new file" }).click();
  await expect(frontTab(page)).toHaveAttribute("title", tabTip(target));
  const copies = (await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies`)
  ).json()) as { id: number; path: string }[];
  const made = await page.request.get(
    `${ACCOUNTS}/api/v1/copies/${copies[0]!.id}/content`,
  );
  const old = await page.request.get(`${ACCOUNTS}/api/v1/content/${from}`);
  expect(Buffer.compare(await made.body(), await old.body())).toBe(0);
});
