// Sync profiles in a real browser, against the e2e server with accounts:
// make one with a copy laid over git, see how its agent stands, change
// and delete it.

import { expect, test } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";

test("a sync profile is made, reported on and deleted", async ({
  page,
  browserName,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, `sync${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "sync user password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  const headers = { "X-CSRF-Token": csrf };
  const copy = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/start" },
    headers,
  });
  expect(copy.ok(), await copy.text()).toBe(true);
  await page.goto(ACCOUNTS);

  await page.getByRole("button", { name: "Sync", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sync to your server" });
  await expect(dialog.getByText("You have no sync profiles.")).toBeVisible();
  await dialog.getByRole("button", { name: "New profile" }).click();
  await expect(dialog.getByLabel("Name")).toBeFocused();
  await page.keyboard.type("Test server");
  await dialog.getByLabel(/Files to sync/).fill("maps/test/**");
  await dialog.getByLabel("Your copy of maps/test/start").check();
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog.getByText("Test server")).toBeVisible();
  await expect(dialog.getByText("maps/test/**; 1 laid over git")).toBeVisible();
  await expect(
    dialog.getByText("No cfsync agent has reported yet."),
  ).toBeVisible();
  await dialog.getByText("Set up cfsync").click();
  await expect(
    dialog.getByText(/^CFSYNC_TOKEN=<API token> cfsync init --server http/),
  ).toBeVisible();

  // Its files, downloaded.
  const download = page.waitForEvent("download");
  await dialog
    .getByRole("link", { name: "Download its files (.tar.gz)" })
    .click();
  expect((await download).suggestedFilename()).toMatch(
    /^Test-server-\d+\.tar\.gz$/,
  );

  // A token for the profile alone, made from here.
  await dialog.getByRole("button", { name: "Make a token for it" }).click();
  const tokens = page.getByRole("dialog", { name: "API tokens" });
  await expect(tokens.getByLabel("Name")).toHaveValue("cfsync for Test server");
  await expect(tokens.getByLabel("For")).toHaveValue(/^\d+$/);
  await expect(tokens.getByText("What it may do")).toBeHidden();
  await tokens.getByRole("button", { name: "Make the token" }).click();
  const token = await tokens.locator("#new-token").inputValue();
  expect(token).toMatch(/^cfe_/);
  await expect(
    tokens.getByText("cfsync for the sync profile “Test server” only"),
  ).toBeVisible();
  const asAgent = { authorization: `Bearer ${token}` };
  const created = (await (
    await page.request.get(`${ACCOUNTS}/api/v1/sync/profiles`)
  ).json()) as { id: number }[];
  const manifest = await page.request.get(
    `${ACCOUNTS}/api/v1/sync/profiles/${created[0].id}/manifest`,
    { headers: asAgent },
  );
  expect(manifest.ok(), await manifest.text()).toBe(true);
  const files = await page.request.get(`${ACCOUNTS}/api/v1/files`, {
    headers: asAgent,
  });
  expect(files.status()).toBe(403);
  await tokens.getByRole("button", { name: "Close" }).click();
  await expect(dialog.getByText("Test server")).toBeVisible();

  // The agent reports.
  const list = (await (
    await page.request.get(`${ACCOUNTS}/api/v1/sync/profiles`)
  ).json()) as { id: number; generation: number }[];
  const { id, generation } = list[0];
  const put = await page.request.put(
    `${ACCOUNTS}/api/v1/sync/profiles/${id}/status`,
    {
      data: {
        generation,
        changed: 3,
        conflicts: ["maps/x: left alone"],
        agent: "cfhost",
      },
      headers,
    },
  );
  expect(put.ok(), await put.text()).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    dialog.getByText(/^In sync on cfhost, just now; 1 conflict\.$/),
  ).toBeVisible();
  await expect(dialog.getByText("maps/x: left alone")).toBeVisible();

  // A save to the copy changes the manifest: the agent is behind.
  const copyId = ((await copy.json()) as { id: number }).id;
  const text = await (
    await page.request.get(`${ACCOUNTS}/api/v1/copies/${copyId}/content`)
  ).text();
  const saved = await page.request.post(
    `${ACCOUNTS}/api/v1/copies/${copyId}/versions`,
    {
      data: text + "\n",
      headers: { ...headers, "content-type": "text/plain", "if-match": "1" },
    },
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    dialog.getByText(/^Behind \(at 1 of 2\) on cfhost/),
  ).toBeVisible();

  // Changed: the copy taken off.
  await dialog.getByRole("button", { name: "Change" }).click();
  await expect(dialog.getByLabel("Your copy of maps/test/start")).toBeChecked();
  await dialog.getByLabel("Your copy of maps/test/start").uncheck();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("maps/test/**", { exact: true })).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog.getByText("You have no sync profiles.")).toBeVisible();
});

test("a copy is pushed to the test server from its page", async ({
  page,
  browserName,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, `push${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "push user password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  const copy = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/start" },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(copy.ok(), await copy.text()).toBe(true);
  const { id } = (await copy.json()) as { id: number };
  const profiles = async () =>
    (await (
      await page.request.get(`${ACCOUNTS}/api/v1/sync/profiles`)
    ).json()) as { name: string; overlays: unknown[] }[];

  // With no profile yet, one is made.
  await page.goto(`${ACCOUNTS}/#copy=${id}`);
  await expect(
    page.getByText(/Makes a sync profile, “Test server”, with this copy/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Push to your test server" }).click();
  await expect(
    page.getByText("On your sync profile “Test server”."),
  ).toBeVisible();
  await expect(
    page.getByText("No cfsync agent has reported yet."),
  ).toBeVisible();
  expect(await profiles()).toEqual([
    expect.objectContaining({
      name: "Test server",
      overlays: [{ kind: "copy", id }],
    }),
  ]);

  // Taken off, and pushed to the profile that is there.
  await page.getByRole("button", { name: "Take it off" }).click();
  await page.getByRole("button", { name: "Push to “Test server”" }).click();
  await expect(page.getByRole("button", { name: "Take it off" })).toBeVisible();
  await page.getByRole("button", { name: "Take it off" }).click();
  await expect(
    page.getByRole("button", { name: "Push to “Test server”" }),
  ).toBeVisible();
  expect((await profiles())[0].overlays).toEqual([]);
});
