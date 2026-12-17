// Sync profiles in a real browser, against the e2e server with accounts:
// make one with a copy laid over git, see how its agent stands, change
// and delete it.

import { expect, test, type Browser } from "@playwright/test";
import { ACCOUNTS, adminApi, invite } from "./accounts";
import { openMenu, showPaneTab, newContext } from "./layout";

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
  // A map of its own: other tests commit to maps/test while this one runs,
  // and a profile that listed their files would fall behind on its own.
  const path = `maps/test/sync-${user.name}`;
  const start = await (
    await page.request.get(`${ACCOUNTS}/api/v1/content/maps/test/start`)
  ).text();
  const copy = await page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path, new: true, content: start },
    headers,
  });
  expect(copy.ok(), await copy.text()).toBe(true);
  await page.goto(ACCOUNTS);

  await openMenu(page);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sync to your server" });
  await expect(dialog.getByText("You have no sync profiles.")).toBeVisible();
  await dialog.getByRole("button", { name: "New profile" }).click();
  await expect(dialog.getByLabel("Name")).toBeFocused();
  await page.keyboard.type("Test server");
  await dialog.getByLabel(/Files to sync/).fill(path);
  await dialog.getByLabel(`Your copy of ${path}`).check();
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog.getByText("Test server")).toBeVisible();
  await expect(dialog.getByText(`${path}; 1 laid over git`)).toBeVisible();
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
  await openMenu(page);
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
  await openMenu(page);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    dialog.getByText(/^Behind \(at 1 of 2\) on cfhost/),
  ).toBeVisible();

  // Changed: the copy taken off.
  await dialog.getByRole("button", { name: "Change" }).click();
  await expect(dialog.getByLabel(`Your copy of ${path}`)).toBeChecked();
  await dialog.getByLabel(`Your copy of ${path}`).uncheck();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText(path, { exact: true })).toBeVisible();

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
  await showPaneTab(page, "Test server");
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

  // The Sync dialog shows the same, and what it changes shows here.
  await openMenu(page);
  await page.getByRole("button", { name: "Sync" }).click();
  const sync = page.getByRole("dialog", { name: "Sync to your server" });
  await expect(sync).toContainText("1 laid over git");
  await sync.getByRole("button", { name: "Change" }).click();
  await sync.getByLabel("Name").fill("Home");
  await sync.getByRole("button", { name: "Save" }).click();
  await expect(sync.getByText("Home", { exact: true })).toBeVisible();
  await sync.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("On your sync profile “Home”.")).toBeVisible();
  await page.getByRole("button", { name: "Take it off" }).click();
  await expect(
    page.getByRole("button", { name: "Push to “Home”" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Push to “Home”" }).click();
  await openMenu(page);
  await page.getByRole("button", { name: "Sync" }).click();
  await expect(sync).toContainText("1 laid over git");
  await sync.getByRole("button", { name: "Change" }).click();
  await sync.getByLabel("Name").fill("Test server");
  await sync.getByRole("button", { name: "Save" }).click();
  await sync.getByRole("button", { name: "Close" }).click();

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

/** A page signed in as a newly invited user, and their CSRF headers. */
async function signedIn(browser: Browser, token: string) {
  const page = await (await newContext(browser)).newPage();
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token, password: "try it test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  return { page, headers: { "X-CSRF-Token": csrf } };
}

test("a reviewer tries a request on their test server", async ({
  browser,
  browserName,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, `tryauthor${browserName}`);
  const reviewer = await invite(admin, `tryreviewer${browserName}`);
  const grant = await admin.send("POST", "/api/v1/grants", {
    user_id: reviewer.id,
    pattern: "maps/**",
    permissions: ["read", "review"],
  });
  expect(grant.status(), await grant.text()).toBe(201);

  // The author's copy of maps/test/start with a chest added, submitted.
  const a = await signedIn(browser, author.token);
  const started = await a.page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/start" },
    headers: a.headers,
  });
  expect(started.status(), await started.text()).toBe(201);
  const copy = ((await started.json()) as { id: number }).id;
  const original = await (
    await a.page.request.get(`${ACCOUNTS}/api/v1/copies/${copy}/content`)
  ).text();
  const saved = await a.page.request.post(
    `${ACCOUNTS}/api/v1/copies/${copy}/versions?message=chest`,
    {
      data: `${original}arch chest\nend\n`,
      headers: {
        ...a.headers,
        "If-Match": '"1"',
        "Content-Type": "text/plain",
      },
    },
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  const submitted = await a.page.request.post(`${ACCOUNTS}/api/v1/requests`, {
    data: { copy_id: copy, title: `Try it from ${author.name}` },
    headers: a.headers,
  });
  expect(submitted.status(), await submitted.text()).toBe(201);
  const request = ((await submitted.json()) as { id: number }).id;

  // The reviewer has a profile already: one click lays the request on it.
  const r = await signedIn(browser, reviewer.token);
  const made = await r.page.request.post(`${ACCOUNTS}/api/v1/sync/profiles`, {
    data: { name: "Home", include: ["maps/test/**"] },
    headers: r.headers,
  });
  expect(made.status(), await made.text()).toBe(201);
  const profile = (await made.json()) as { id: number };
  const manifest = async () =>
    (await (
      await r.page.request.get(
        `${ACCOUNTS}/api/v1/sync/profiles/${profile.id}/manifest`,
      )
    ).json()) as { files: { path: string; size: number }[] };
  const sizeOfStart = async () =>
    (await manifest()).files.find((f) => f.path === "maps/test/start")?.size;
  const before = await sizeOfStart();

  await r.page.goto(`${ACCOUNTS}/#request=${request}`);
  await showPaneTab(r.page, "Test server");
  await r.page.getByRole("button", { name: "Try it on “Home”" }).click();
  await expect(r.page.getByText("On your sync profile “Home”.")).toBeVisible();
  await expect(
    r.page.getByText(/Its files go there as the request shows them/),
  ).toBeVisible();
  expect(await sizeOfStart()).toBe(before! + "arch chest\nend\n".length);

  await r.page.getByRole("button", { name: "Take it off" }).click();
  await expect(
    r.page.getByRole("button", { name: "Try it on “Home”" }),
  ).toBeVisible();
  expect(await sizeOfStart()).toBe(before);
});

test("the profiles are not loaded again and again", async ({
  page,
  browserName,
}) => {
  const admin = await adminApi();
  const user = await invite(admin, `syncpoll${browserName}`);
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "sync poll password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  let loads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/sync/profiles?fresh=true")) loads++;
  });
  await page.goto(ACCOUNTS);
  await openMenu(page);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sync to your server" });
  await expect(dialog.getByText("You have no sync profiles.")).toBeVisible();
  await page.waitForTimeout(2000);
  expect(loads).toBeLessThanOrEqual(2);
});
