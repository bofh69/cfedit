// Access rights, in a real browser, against the e2e server with accounts:
// an administrator grants and denies a user permissions on paths in the
// Administration screen; the user, in another browser, can use what is
// allowed and is refused the rest (in the page and by the API); removing
// a grant changes what the user can do; a user who may grant on a path can
// grant only there.
//
// Every new user is a Builder (read, edit and submit on maps and arches),
// so a test restricts one with deny rules, which beat the role's wider
// pattern where theirs is more specific. Each test makes its own user.

import { expect, test, type Browser, type Page } from "./test";
import { ACCOUNTS, adminApi, invite, signInAsAdmin } from "./accounts";
import { newContext } from "./layout";

/** A user who has finished their invitation, signed in on a new page. */
async function userPage(browser: Browser) {
  const user = await invite(await adminApi(), "grant");
  const context = await newContext(browser);
  const page = await context.newPage();
  const res = await page.request.post(`${ACCOUNTS}/api/v1/auth/setup`, {
    data: { token: user.token, password: "grant user password" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { csrf } = (await res.json()) as { csrf: string };
  return {
    user,
    page,
    context,
    get: (url: string) => page.request.get(`${ACCOUNTS}${url}`),
    send: (method: string, url: string, data?: unknown) =>
      page.request.fetch(`${ACCOUNTS}${url}`, {
        method,
        data,
        headers: { "X-CSRF-Token": csrf },
      }),
  };
}

/** The paths of the files a user's API session may see. */
async function visibleFiles(
  get: (url: string) => ReturnType<Page["request"]["get"]>,
) {
  const res = await get("/api/v1/files");
  expect(res.status()).toBe(200);
  const list = (await res.json()) as { files: { path: string }[] };
  return list.files.map((f) => f.path);
}

/** Adds a grant to a user in the Administration screen's Grants tab. */
async function grant(
  admin: Page,
  userName: string,
  pattern: string,
  permissions: string[],
  effect: "allow" | "deny" = "allow",
  kinds: string[] = [],
) {
  const form = admin.locator("form.box", { hasText: "Add a grant" });
  const option = form.locator("select option", { hasText: userName });
  await form.getByLabel("To").selectOption(await option.getAttribute("value"));
  await form.getByLabel("Pattern").fill(pattern);
  await form.getByLabel("Allow or deny").selectOption(effect);
  if (kinds.length) {
    await form.getByText(/^Kinds:/).click();
    for (const k of kinds) {
      await form.getByRole("checkbox", { name: k, exact: true }).check();
    }
  }
  for (const p of ["read", "edit", "submit", "review", "commit", "grant"]) {
    const box = form.getByRole("checkbox", { name: p, exact: true });
    await box.setChecked(permissions.includes(p));
  }
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(grantRow(admin, userName, pattern)).toBeVisible();
}

/** The row of the Grants table for a user's grant on a pattern. */
function grantRow(admin: Page, userName: string, pattern: string) {
  return admin
    .getByRole("row")
    .filter({
      has: admin.locator("code", {
        hasText: new RegExp(
          `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        ),
      }),
    })
    .filter({ hasText: userName });
}

async function removeGrant(admin: Page, userName: string, pattern: string) {
  admin.once("dialog", (d) => void d.accept());
  const row = grantRow(admin, userName, pattern);
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
}

const EDIT_BUTTON = "Edit (start a private copy)";

test("a deny grant makes a file read-only, and removing it gives editing back", async ({
  page,
  browser,
}) => {
  const u = await userPage(browser);
  const path = "maps/test/east";

  // As a Builder the user can start a copy of it, and sees the button.
  await u.page.goto(`${ACCOUNTS}/#file=${path}`);
  await expect(u.page.getByRole("button", { name: EDIT_BUTTON })).toBeVisible();

  // The administrator denies editing and submitting there.
  await signInAsAdmin(page);
  await page.goto(`${ACCOUNTS}/#admin=grants`);
  await grant(page, u.user.name, path, ["edit", "submit"], "deny");
  await expect(grantRow(page, u.user.name, path)).toContainText(
    "deny edit, submit",
  );

  // The user can still read it, but not edit: no button, and the server
  // refuses a copy.
  expect((await u.get(`/api/v1/content/${path}`)).status()).toBe(200);
  const refused = await u.send("POST", "/api/v1/copies", { path });
  expect(refused.status()).toBe(403);
  await u.page.goto(`${ACCOUNTS}/#file=${path}`);
  await u.page.reload();
  await expect(u.page.getByText("Loading…")).toHaveCount(0);
  await expect(u.page.locator("p.error")).toHaveCount(0);
  await expect(u.page.getByRole("button", { name: EDIT_BUTTON })).toHaveCount(
    0,
  );
  // Other files are not affected.
  const other = await u.send("POST", "/api/v1/copies", {
    path: "maps/test/west",
  });
  expect(other.status()).toBe(201);

  // Removing the grant gives editing back.
  await removeGrant(page, u.user.name, path);
  const allowed = await u.send("POST", "/api/v1/copies", { path });
  expect(allowed.status()).toBe(201);
  // The page offers the copy it started (the user has one now).
  await u.page.reload();
  await expect(
    u.page.getByRole("button", { name: "Open my copy" }),
  ).toBeVisible();
  await u.context.close();
});

test("a user allowed on one path and denied the rest sees and opens only that", async ({
  page,
  browser,
}) => {
  const u = await userPage(browser);
  expect(await visibleFiles(u.get)).toContain("maps/test/east");

  // Deny everything under maps, and allow read and edit on one map: the
  // more specific pattern wins.
  await signInAsAdmin(page);
  await page.goto(`${ACCOUNTS}/#admin=grants`);
  await grant(page, u.user.name, "maps/**", ["read", "edit", "submit"], "deny");
  await grant(page, u.user.name, "maps/test/west", ["read", "edit"]);

  // The API: the file list holds the allowed map and the arches; the
  // denied maps give 404 (the server does not say they exist) for their content, history and copies.
  const files = await visibleFiles(u.get);
  expect(files).toContain("maps/test/west");
  expect(files.some((p) => p.startsWith("arch/"))).toBe(true);
  expect(files.filter((p) => p.startsWith("maps/"))).toEqual([
    "maps/test/west",
  ]);
  expect((await u.get("/api/v1/content/maps/test/west")).status()).toBe(200);
  for (const url of [
    "/api/v1/content/maps/test/east",
    "/api/v1/history/maps/test/east",
    "/api/v1/map/maps/test/east",
  ])
    expect((await u.get(url)).status(), url).toBe(404);
  const copy = await u.send("POST", "/api/v1/copies", {
    path: "maps/test/east",
  });
  expect(copy.status()).toBe(404);

  // The page opens the allowed map, and can start a copy of it...
  await u.page.goto(`${ACCOUNTS}/#file=maps/test/west`);
  await u.page.getByRole("button", { name: EDIT_BUTTON }).click();
  await expect(u.page).toHaveURL(/#copy=\d+/);
  // ...and shows a refusal for the other, with no way to edit it.
  await u.page.goto(`${ACCOUNTS}/#file=maps/test/east`);
  await u.page.reload();
  await expect(u.page.locator("p.error")).toBeVisible();
  await expect(u.page.getByRole("button", { name: EDIT_BUTTON })).toHaveCount(
    0,
  );

  // Removing the allowing grant takes the last map away too.
  await removeGrant(page, u.user.name, "maps/test/west");
  expect((await u.get("/api/v1/content/maps/test/west")).status()).toBe(404);
  expect(
    (await visibleFiles(u.get)).filter((p) => p.startsWith("maps/")),
  ).toEqual([]);
  await u.context.close();
});

test("a user who may grant on a path can grant there and nowhere else", async ({
  page,
  browser,
}) => {
  const delegate = await userPage(browser);
  const target = await invite(await adminApi(), "grantee");

  // Ordinary users have no Administration screen, nor its API.
  expect((await delegate.get("/api/v1/grants")).status()).toBe(403);
  expect((await delegate.get("/api/v1/users")).status()).toBe(403);
  await delegate.page.goto(ACCOUNTS);
  await delegate.page
    .getByRole("button", { name: /^Account and settings/ })
    .click();
  await expect(
    delegate.page.getByRole("button", { name: "Administration" }),
  ).toHaveCount(0);

  // The administrator lets them grant on maps/test/**.
  await signInAsAdmin(page);
  await page.goto(`${ACCOUNTS}/#admin=grants`);
  await grant(page, delegate.user.name, "maps/test/**", ["grant"]);

  // Now they have the Administration screen, with Grants, and can add a
  await delegate.page.goto(`${ACCOUNTS}/#admin=grants`);
  await delegate.page.reload();
  await delegate.page.goto(`${ACCOUNTS}/#admin=grants`);
  const mine = delegate.page.locator("form.box", { hasText: "Add a grant" });
  await expect(mine).toBeVisible();
  const option = mine.locator("select option", { hasText: target.name });
  await mine.getByLabel("To").selectOption(await option.getAttribute("value"));
  await mine.getByLabel("Pattern").fill("maps/test/west");
  await mine.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    grantRow(delegate.page, target.name, "maps/test/west"),
  ).toBeVisible();

  // ...but not outside it: the server refuses, and says so.
  await mine.getByLabel("Pattern").fill("maps/other/**");
  await mine.getByRole("button", { name: "Add", exact: true }).click();
  await expect(delegate.page.getByRole("alert")).toContainText(
    "you cannot change grants on maps/other/**",
  );
  await expect(
    grantRow(delegate.page, target.name, "maps/other/**"),
  ).toHaveCount(0);
  const wide = await delegate.send("POST", "/api/v1/grants", {
    user_id: target.id,
    pattern: "maps/**",
    permissions: ["read"],
    effect: "allow",
  });
  expect(wide.status()).toBe(403);
  // They still cannot manage users.
  expect((await delegate.get("/api/v1/users")).status()).toBe(403);
  await delegate.context.close();
});

test("a grant for one kind of file leaves the other kinds alone", async ({
  page,
  browser,
}) => {
  const u = await userPage(browser);
  const dialogue = "maps/test/dancer.msg";
  const map = "maps/test/east";

  // Deny editing under maps/test, for dialogues only.
  await signInAsAdmin(page);
  await page.goto(`${ACCOUNTS}/#admin=grants`);
  await grant(page, u.user.name, "maps/test/**", ["edit"], "deny", [
    "dialogue",
  ]);
  const row = grantRow(page, u.user.name, "maps/test/**");
  await expect(row).toContainText("dialogue");
  await expect(row).toContainText("deny edit");

  // The dialogue cannot be edited, the map can.
  const refused = await u.send("POST", "/api/v1/copies", { path: dialogue });
  expect(refused.status()).toBe(403);
  const allowed = await u.send("POST", "/api/v1/copies", { path: map });
  expect(allowed.status()).toBe(201);
  expect((await u.get(`/api/v1/content/${dialogue}`)).status()).toBe(200);

  // The Check screen gives each path's kind and the rule that decided.
  await page.goto(`${ACCOUNTS}/#admin=check`);
  await page.getByLabel("User").fill(u.user.name);
  await page.getByLabel("Path").fill(dialogue);
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText("is of the kind")).toContainText("dialogue");
  await expect(page.getByRole("row", { name: /^edit no/ })).toContainText(
    "(dialogue only)",
  );
  await page.getByLabel("Path").fill(map);
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText("is of the kind")).toContainText("map");
  await expect(page.getByRole("row", { name: /^edit yes/ })).toBeVisible();

  await page.goto(`${ACCOUNTS}/#admin=grants`);
  await removeGrant(page, u.user.name, "maps/test/**");
  await u.context.close();
});
