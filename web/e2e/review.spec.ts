// Review requests in a real browser, against the e2e server with accounts:
// a builder submits their copy from its page, and a reviewer finds the
// request, sees the changed tile, comments on it and approves.

import { expect, test, type Browser, type Page } from "./test";
import { ACCOUNTS, adminApi, invite, signInAsAdmin } from "./accounts";
import { showPaneTab, newContext } from "./layout";

/**
 * Opens a copy's page once its check has come back: the problems it lists
 * go above the Review section, and a button clicked while they arrive
 * would have moved from under the click.
 */
async function openCopy(page: Page, id: number) {
  const checked = page.waitForResponse((r) =>
    new URL(r.url()).pathname.endsWith(`/api/v1/copies/${id}/check`),
  );
  await page.goto(`${ACCOUNTS}/#copy=${id}`);
  await checked;
}

/** A page signed in as a newly invited user, and their CSRF token. */
async function userPage(
  browser: Browser,
  token: string,
): Promise<{ page: Page; csrf: string }> {
  const context = await newContext(browser);
  const page = await context.newPage();
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token, password: "review test password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  return { page, csrf };
}

test("a copy is submitted, commented on and approved", async ({ browser }) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const reviewer = await invite(admin, "reviewer");
  const grant = await admin.send("POST", "/api/v1/grants", {
    user_id: reviewer.id,
    pattern: "maps/**",
    permissions: ["read", "review"],
  });
  expect(grant.status(), await grant.text()).toBe(201);

  // Tests in other browsers run on the same server: a title of its own.
  const title = `A chest from ${author.name}`;

  // The author's new map, with a chest at 2, 2: a file of its own, as
  // approving commits it to the shared fixture repository.
  const path = `maps/test/review-${author.name}`;
  const a = await userPage(browser, author.token);
  const started = await a.page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: {
      path,
      new: true,
      content:
        "arch map\nname Review\nwidth 3\nheight 3\nend\narch chest\nx 2\ny 2\nend\n",
    },
    headers: { "X-CSRF-Token": a.csrf },
  });
  expect(started.status(), await started.text()).toBe(201);
  const copy = ((await started.json()) as { id: number }).id;

  // Submitted from the copy's page.
  await openCopy(a.page, copy);
  await showPaneTab(a.page, "Review");
  await a.page.getByRole("button", { name: "Submit for review…" }).click();
  await a.page.getByLabel("Title").fill(title);
  await a.page.getByLabel("What changed, and why").fill("Loot for the hall.");
  await a.page
    .getByRole("button", { name: "Submit version 1 for review" })
    .click();
  await expect(a.page.getByRole("heading", { name: title })).toBeVisible();
  await expect(a.page.getByText("waiting for review").first()).toBeVisible();
  // The author cannot review it, only withdraw it.
  await expect(
    a.page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  await showPaneTab(a.page, "Review");
  await expect(a.page.getByRole("button", { name: "Withdraw" })).toBeVisible();

  // The reviewer finds it among the requests.
  const r = await userPage(browser, reviewer.token);
  await r.page.goto(ACCOUNTS);
  await r.page.getByRole("button", { name: "Requests" }).click();
  await r.page.getByRole("button", { name: new RegExp(title) }).click();
  await expect(r.page.getByText("Loot for the hall.")).toBeVisible();
  await expect(r.page.getByText("1 tile changed")).toBeVisible();
  await expect(r.page.getByText("added chest")).toBeVisible();

  // A comment on the chest on the changed tile.
  await r.page.getByRole("button", { name: "Show tile 2, 2" }).click();
  await r.page.getByLabel("Comment", { exact: true }).fill("Is it locked?");
  await expect(r.page.getByLabel("tile 2, 2")).toBeChecked();
  await r.page
    .getByLabel("Which object of the tile")
    .selectOption({ label: "the chest, on top" });
  await r.page.getByRole("button", { name: "Comment", exact: true }).click();
  const thread = r.page.locator(".timeline > li", { hasText: "Is it locked?" });
  await expect(thread).toContainText("on the chest on tile 2, 2");

  // The author is told, and opens the request from the notification. (Other
  // specs may announce things to everyone meanwhile.)
  await a.page.goto(ACCOUNTS);
  const bell = a.page.getByRole("button", { name: /^Notifications/ });
  const told = a.page.getByRole("button", {
    name: /^Notifications, \d+ unread/,
  });
  await expect(told).toBeVisible();
  await told.click();
  const notes = a.page.getByRole("list", {
    name: "Notifications, newest first",
  });
  const note = notes.getByRole("button", {
    name: new RegExp(`commented on “${title}”`),
  });
  await expect(note).toContainText("Unread");
  await note.click();
  await expect(a.page.getByRole("heading", { name: title })).toBeVisible();
  await bell.click();
  await expect(note).not.toContainText("Unread");
  await a.page.keyboard.press("Escape");

  // The author answers.
  await a.page.reload();
  await showPaneTab(a.page, "Conversation");
  const theirs = a.page.locator(".timeline > li", {
    hasText: "Is it locked?",
  });
  await theirs.getByRole("button", { name: "Reply" }).click();
  await theirs.getByLabel("Reply").fill("No, it is a gift.");
  await theirs.getByRole("button", { name: "Reply" }).click();
  await expect(theirs).toContainText("No, it is a gift.");

  // Approved, and so committed to git.
  await showPaneTab(r.page, "Review");
  await r.page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(r.page.getByText("committed", { exact: true })).toBeVisible();
  await expect(r.page.getByText("Committed to git as")).toBeVisible();
  await expect(
    r.page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  const inGit = await r.page.request.get(`${ACCOUNTS}/api/v1/content/${path}`);
  expect(await inGit.text()).toContain("arch chest");

  // The author's copy is gone: its tab shows the file in git.
  await a.page.goto(`${ACCOUNTS}/#copy=${copy}`);
  await expect(a.page).toHaveURL(
    new RegExp(`#file=${encodeURIComponent(path)}$`),
  );
});

test("side by side, the maps before and after share a row", async ({
  browser,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const reviewer = await invite(admin, "reviewer");
  const grant = await admin.send("POST", "/api/v1/grants", {
    user_id: reviewer.id,
    pattern: "maps/**",
    permissions: ["read", "review"],
  });
  expect(grant.status(), await grant.text()).toBe(201);

  // A copy of maps/test/start with a chest added (at 0, 0), submitted.
  const a = await userPage(browser, author.token);
  const headers = { "X-CSRF-Token": a.csrf };
  const started = await a.page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "maps/test/start" },
    headers,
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
      headers: { ...headers, "If-Match": '"1"', "Content-Type": "text/plain" },
    },
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  const submitted = await a.page.request.post(`${ACCOUNTS}/api/v1/requests`, {
    data: { copy_id: copy, title: `Side by side from ${author.name}` },
    headers,
  });
  expect(submitted.status(), await submitted.text()).toBe(201);
  const request = ((await submitted.json()) as { id: number }).id;

  const r = await userPage(browser, reviewer.token);
  await r.page.goto(`${ACCOUNTS}/#request=${request}`);
  await r.page
    .getByRole("region", { name: "The map before and after" })
    .getByRole("button", { name: "Side by side" })
    .click();
  const after = r.page.getByRole("application", { name: /as proposed/ });
  const before = r.page.getByRole("application", { name: /map before/ });
  await expect(after).toBeVisible();
  await expect(before).toBeVisible();
  const [x, y] = [await after.boundingBox(), await before.boundingBox()];
  expect(x && y).toBeTruthy();
  expect(Math.abs(x!.y - y!.y)).toBeLessThan(2);
  expect(x!.x + x!.width).toBeLessThanOrEqual(y!.x);
});

test("renaming an arch shows what it breaks, and approving needs a reason", async ({
  browser,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const reviewer = await invite(admin, "reviewer");
  for (const pattern of ["maps/**", "arch/**"]) {
    const grant = await admin.send("POST", "/api/v1/grants", {
      user_id: reviewer.id,
      pattern,
      permissions: ["read", "review"],
    });
    expect(grant.status(), await grant.text()).toBe(201);
  }

  // The chest renamed: the treasure list that names it breaks.
  const a = await userPage(browser, author.token);
  const headers = { "X-CSRF-Token": a.csrf };
  const started = await a.page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path: "arch/misc/chest.arc" },
    headers,
  });
  expect(started.status(), await started.text()).toBe(201);
  const copy = ((await started.json()) as { id: number }).id;
  const saved = await a.page.request.post(
    `${ACCOUNTS}/api/v1/copies/${copy}/versions?message=rename`,
    {
      data: "Object strongbox\nface chest.111\ntype 122\nend\n",
      headers: { ...headers, "If-Match": '"1"', "Content-Type": "text/plain" },
    },
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  const submitted = await a.page.request.post(`${ACCOUNTS}/api/v1/requests`, {
    data: { copy_id: copy, title: `Strongbox from ${author.name}` },
    headers,
  });
  expect(submitted.status(), await submitted.text()).toBe(201);
  const request = ((await submitted.json()) as { id: number }).id;

  const r = await userPage(browser, reviewer.token);
  await r.page.goto(`${ACCOUNTS}/#request=${request}`);
  const impact = r.page.getByRole("region", { name: "Arch impact" });
  await expect(impact.getByText("removed or renamed")).toBeVisible();
  const row = impact.getByRole("row", { name: /arch\/misc\/chest\.trs/ });
  await expect(row).toContainText("breaks");
  await expect(row).toContainText("line 3");
  await expect(impact.getByText(/use what it removes/)).toBeVisible();

  // maps/test/start has a chest at 4, 3: shown with the tile marked.
  const start = impact.getByRole("row", { name: /maps\/test\/start/ });
  await expect(start).toContainText("4, 3");
  await start.getByRole("button", { name: "Show" }).click();
  await expect(
    impact.getByRole("application", { name: /^maps\/test\/start, with/ }),
  ).toBeVisible();
  await start.getByRole("button", { name: "Hide" }).click();
  await expect(impact.getByRole("application")).toHaveCount(0);

  // Kept with the request: after a reload it is all there at once, and
  // can be checked again.
  await r.page.reload();
  await expect(row).toContainText("breaks");
  await impact.getByRole("button", { name: "Check again" }).click();
  await expect(row).toContainText("line 3");

  // Approving asks why first; nothing is approved (or committed) here.
  await showPaneTab(r.page, "Review");
  await expect(
    r.page.getByLabel(/Why approve it although it breaks/),
  ).toBeVisible();
  await r.page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(r.page.getByRole("alert")).toContainText("Say why");
  await expect(r.page.getByText("waiting for review").first()).toBeVisible();

  const withdrawn = await a.page.request.post(
    `${ACCOUNTS}/api/v1/requests/${request}/withdraw`,
    { data: {}, headers },
  );
  expect(withdrawn.ok(), await withdrawn.text()).toBe(true);
});

test("a request of two files is built, reviewed file by file and committed", async ({
  browser,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const reviewer = await invite(admin, "reviewer");
  const grant = await admin.send("POST", "/api/v1/grants", {
    user_id: reviewer.id,
    pattern: "maps/**",
    permissions: ["read", "review"],
  });
  expect(grant.status(), await grant.text()).toBe(201);
  const title = `Two rooms from ${author.name}`;

  // Two new maps, files of their own.
  const a = await userPage(browser, author.token);
  const headers = { "X-CSRF-Token": a.csrf };
  const start = async (name: string, arch: string) => {
    const res = await a.page.request.post(`${ACCOUNTS}/api/v1/copies`, {
      data: {
        path: `maps/test/${name}-${author.name}`,
        new: true,
        content: `arch map\nname ${name}\nwidth 3\nheight 3\nend\narch ${arch}\nx 1\ny 1\nend\n`,
      },
      headers,
    });
    expect(res.status(), await res.text()).toBe(201);
    return ((await res.json()) as { id: number }).id;
  };
  const hall = await start("hall", "chest");
  await start("cellar", "chest");
  const cellarPath = `maps/test/cellar-${author.name}`;

  // Submitted together from the hall's page.
  await openCopy(a.page, hall);
  await showPaneTab(a.page, "Review");
  await a.page.getByRole("button", { name: "Submit for review…" }).click();
  await a.page.getByLabel("Title").fill(title);
  await a.page.getByRole("checkbox", { name: cellarPath }).check();
  await a.page
    .getByRole("button", { name: "Submit version 1 for review" })
    .click();
  await expect(a.page.getByRole("heading", { name: title })).toBeVisible();
  await showPaneTab(a.page, "Files");
  const files = a.page.getByRole("region", { name: "Files" });
  await expect(files.getByRole("listitem")).toHaveCount(2);

  // The cellar taken out, and put back.
  a.page.once("dialog", (d) => void d.accept());
  await files.getByRole("button", { name: `Take ${cellarPath} out` }).click();
  await expect(files.getByRole("listitem")).toHaveCount(1);
  await files.getByLabel("Add one of your copies").selectOption(cellarPath);
  await files.getByRole("button", { name: "Add", exact: true }).click();
  await expect(files.getByRole("listitem")).toHaveCount(2);

  // The reviewer looks at the cellar, and comments on its chest.
  const r = await userPage(browser, reviewer.token);
  await r.page.goto(ACCOUNTS);
  await r.page.getByRole("button", { name: "Requests" }).click();
  await r.page.getByRole("button", { name: new RegExp(title) }).click();
  await expect(r.page.getByText("and 1 other file").first()).toBeVisible();
  await showPaneTab(r.page, "Files");
  await r.page
    .getByRole("region", { name: "Files" })
    .getByRole("button", { name: cellarPath })
    .click();
  await expect(r.page.getByText("added chest")).toBeVisible();
  await r.page.getByRole("button", { name: "Show tile 1, 1" }).click();
  await r.page.getByLabel("Comment", { exact: true }).fill("Locked?");
  await r.page.getByRole("button", { name: "Comment", exact: true }).click();
  const thread = r.page.locator(".timeline > li", { hasText: "Locked?" });
  await expect(thread).toContainText(`on tile 1, 1 of ${cellarPath}`);

  // Approved: both files go into git.
  await showPaneTab(r.page, "Review");
  await r.page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(r.page.getByText("committed", { exact: true })).toBeVisible();
  await expect(
    r.page.getByText("Committed to git; the copies are gone."),
  ).toBeVisible();
  for (const [p, arch] of [
    [`maps/test/hall-${author.name}`, "chest"],
    [cellarPath, "chest"],
  ]) {
    const inGit = await r.page.request.get(`${ACCOUNTS}/api/v1/content/${p}`);
    expect(await inGit.text()).toContain(`arch ${arch}`);
  }
});

test("a request whose map changed in git shows the three ways", async ({
  browser,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const other = await invite(admin, "builder");
  const reviewer = await invite(admin, "reviewer");
  const grant = await admin.send("POST", "/api/v1/grants", {
    user_id: reviewer.id,
    pattern: "maps/**",
    permissions: ["read", "review"],
  });
  expect(grant.status(), await grant.text()).toBe(201);
  const a = await userPage(browser, author.token);
  const b = await userPage(browser, other.token);
  const r = await userPage(browser, reviewer.token);
  const as = (u: { page: Page; csrf: string }) => ({
    post: async (url: string, data: unknown) => {
      const res = await u.page.request.post(`${ACCOUNTS}/api/v1${url}`, {
        data,
        headers: { "X-CSRF-Token": u.csrf },
      });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json() as Promise<{ id: number }>;
    },
    save: async (copy: number, version: number, content: string) => {
      const res = await u.page.request.post(
        `${ACCOUNTS}/api/v1/copies/${copy}/versions`,
        {
          data: content,
          headers: {
            "X-CSRF-Token": u.csrf,
            "content-type": "text/plain",
            "if-match": `${version}`,
          },
        },
      );
      expect(res.ok(), await res.text()).toBe(true);
    },
  });
  const author_ = as(a),
    other_ = as(b),
    reviewer_ = as(r);
  const path = `maps/test/three-${author.name}`;
  const map = (name: string, x: number, y: number) =>
    `arch map\nname ${name}\nwidth 3\nheight 3\nend\narch chest\nx ${x}\ny ${y}\nend\n`;
  const commit = async (
    who: ReturnType<typeof as>,
    copy: number,
    title: string,
    version: number,
  ) => {
    const { id } = await who.post("/requests", {
      copy_id: copy,
      title,
      description: "",
    });
    await reviewer_.post(`/requests/${id}/review`, {
      action: "approve",
      versions: [version],
    });
  };

  // The map goes into git.
  const first = await author_.post("/copies", {
    path,
    new: true,
    content: map("Hall", 1, 1),
  });
  await commit(author_, first.id, `Hall from ${author.name}`, 1);

  // Two copies of it: the author's moves the chest, and asks for a review;
  // another builder's renames the map and changes the chest's tile too,
  // and is committed.
  const mine = await author_.post("/copies", { path });
  await author_.save(mine.id, 1, map("Hall", 2, 2));
  const theirs = await other_.post("/copies", { path });
  await other_.save(
    theirs.id,
    1,
    map("Great hall", 1, 1).replace("x 1", "x 0"),
  );
  const title = `Chest moved by ${author.name}`;
  const request = await author_.post("/requests", {
    copy_id: mine.id,
    title,
    description: "",
  });
  await commit(other_, theirs.id, `Great hall from ${author.name}`, 2);

  await r.page.goto(`${ACCOUNTS}/#request=${request.id}`);
  await expect(r.page.getByRole("heading", { name: title })).toBeVisible();
  const both = r.page.getByLabel("Changed by both");
  await expect(both).toContainText("Changed both in git and in this request");
  await expect(both.getByRole("button", { name: "(1, 1)" })).toBeVisible();
  await showPaneTab(r.page, "Changes in git");
  await expect(
    r.page.getByRole("heading", { name: "Changes in git since the origin" }),
  ).toBeVisible();
  await r.page.getByRole("button", { name: "Three-way" }).click();
  for (const side of ["Origin", "In git now", "This request"])
    await expect(
      r.page.getByRole("heading", { name: side, exact: true }),
    ).toBeVisible();
});

test("a file where review is optional is committed without review", async ({
  browser,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const path = `maps/test/notes-${author.name}.txt`;

  // An administrator makes review optional there, in Administration.
  const adminPage = await (await newContext(browser)).newPage();
  await signInAsAdmin(adminPage);
  await adminPage.goto(`${ACCOUNTS}/#admin=review`);
  await adminPage.getByLabel("Pattern").fill(path);
  await adminPage.getByRole("button", { name: "Make review optional" }).click();
  await expect(
    adminPage
      .getByRole("table", { name: "Where review is optional" })
      .getByText(path),
  ).toBeVisible();
  const grant = await admin.send("POST", "/api/v1/grants", {
    user_id: author.id,
    pattern: path,
    permissions: ["commit"],
  });
  expect(grant.status(), await grant.text()).toBe(201);

  // The author commits their new file from its page.
  const a = await userPage(browser, author.token);
  const started = await a.page.request.post(`${ACCOUNTS}/api/v1/copies`, {
    data: { path, new: true, content: "Notes\n" },
    headers: { "X-CSRF-Token": a.csrf },
  });
  expect(started.status(), await started.text()).toBe(201);
  const copy = ((await started.json()) as { id: number }).id;
  await openCopy(a.page, copy);
  await showPaneTab(a.page, "Review");
  await a.page.getByRole("button", { name: "Submit for review…" }).click();
  const title = `Notes from ${author.name}`;
  await a.page.getByLabel("Title").fill(title);
  await a.page.getByRole("button", { name: "Commit without review" }).click();
  await expect(a.page.getByRole("heading", { name: title })).toBeVisible();
  await expect(a.page.getByText("Committed without review.")).toBeVisible();
  await expect(
    a.page.getByText("committed", { exact: true }).first(),
  ).toBeVisible();
});

test("a direct commit of an arch file shows what it breaks first", async ({
  browser,
}) => {
  const admin = await adminApi();
  const author = await invite(admin, "author");
  const reviewer = await invite(admin, "reviewer");
  const arc = `arch/test/${author.name}.arc`;
  const vault = `maps/test/vault-${author.name}`;
  const coin = `coin_${author.name.replace(/\W/g, "_")}`;
  const gem = `gem_${author.name.replace(/\W/g, "_")}`;
  for (const [uri, body] of [
    ["/api/v1/review-optional", { pattern: arc }],
    [
      "/api/v1/grants",
      { user_id: author.id, pattern: arc, permissions: ["commit"] },
    ],
    [
      "/api/v1/grants",
      {
        user_id: reviewer.id,
        pattern: "maps/**",
        permissions: ["read", "review"],
      },
    ],
  ] as const) {
    const res = await admin.send("POST", uri, body);
    expect(res.status(), await res.text()).toBe(201);
  }
  const a = await userPage(browser, author.token);
  const r = await userPage(browser, reviewer.token);
  const post = async (
    u: { page: Page; csrf: string },
    url: string,
    data: unknown,
  ) => {
    const res = await u.page.request.post(`${ACCOUNTS}/api/v1${url}`, {
      data,
      headers: { "X-CSRF-Token": u.csrf },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as { id: number };
  };

  // A new arch file, committed directly, and a map that uses its coin,
  // reviewed and committed.
  const arcs = `Object ${gem}\nface chest.111\nend\nObject ${coin}\nface chest.111\nend\n`;
  const first = await post(a, "/copies", {
    path: arc,
    new: true,
    content: arcs,
  });
  await post(a, "/requests", {
    copy_id: first.id,
    direct: true,
    versions: [1],
  });
  const map = await post(a, "/copies", {
    path: vault,
    new: true,
    content: `arch map\nname Vault\nwidth 2\nheight 2\nend\narch ${coin}\nx 1\ny 1\nend\n`,
  });
  const req = await post(a, "/requests", { copy_id: map.id });
  await post(r, `/requests/${req.id}/review`, {
    action: "approve",
    versions: [1],
  });

  // The coin goes: the copy's page shows that the vault breaks, and asks
  // why before committing.
  const copy = await post(a, "/copies", { path: arc });
  const res = await a.page.request.post(
    `${ACCOUNTS}/api/v1/copies/${copy.id}/versions`,
    {
      data: `Object ${gem}\nface chest.111\nend\n`,
      headers: {
        "X-CSRF-Token": a.csrf,
        "content-type": "text/plain",
        "if-match": "1",
      },
    },
  );
  expect(res.ok(), await res.text()).toBe(true);
  await openCopy(a.page, copy.id);
  await showPaneTab(a.page, "Review");
  await a.page.getByRole("button", { name: "Submit for review…" }).click();
  await expect(
    a.page.getByRole("heading", { name: "Arch impact" }),
  ).toBeVisible();
  await expect(a.page.getByText(vault)).toBeVisible();
  const commit = a.page.getByRole("button", { name: "Commit without review" });
  await expect(commit).toBeDisabled();
  await a.page
    .getByLabel("Why commit it although it breaks other files")
    .fill("The vault is next.");
  await a.page.getByLabel("Title").fill(`No coin from ${author.name}`);
  await commit.click();
  await expect(
    a.page.getByRole("heading", { name: `No coin from ${author.name}` }),
  ).toBeVisible();
  await expect(a.page.getByText("The vault is next.").first()).toBeVisible();
});
