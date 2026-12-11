// Moving a map: its own paths to other maps are written anew from its new
// folder, and the paths on other maps that lead to it follow it, in the
// user's copies of those maps.

import { expect, test } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";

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

  await expect(page.getByRole("heading", { name: target })).toBeVisible();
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
});
