// A map that shrinks from the left offers to fix the exits on other maps
// that lead into it. The fixture maps, one pair per browser, are in
// e2e/server.mjs: maps/test/narrow-<browser> (3×1, grass) and
// maps/test/narrowdoor-<browser>, whose door leads to its tile 2,0.

import { expect, test, type APIRequestContext } from "@playwright/test";
import { showPaneTab } from "./layout";

/** Starts a copy of `path`, throwing away any copy left by an earlier run. */
async function freshCopy(request: APIRequestContext, path: string) {
  const first = await request.post("/api/v1/copies", { data: { path } });
  if (first.status() === 409) {
    const { copy_id } = (await first.json()) as { copy_id: number };
    await request.delete(`/api/v1/copies/${copy_id}`);
    return freshCopy(request, path);
  }
  expect(first.status()).toBe(201);
  return ((await first.json()) as { id: number }).id;
}

test("exits into a map that shrinks are fixed in copies", async ({
  page,
  request,
}, info) => {
  const target = `maps/test/narrow-${info.project.name}`;
  const other = `maps/test/narrowdoor-${info.project.name}`;
  const id = await freshCopy(request, target);
  // No copy of the other map yet: fixing it starts one.
  const left = await request.post("/api/v1/copies", { data: { path: other } });
  if (left.status() === 409)
    await request.delete(
      `/api/v1/copies/${((await left.json()) as { copy_id: number }).copy_id}`,
    );
  else
    await request.delete(
      `/api/v1/copies/${((await left.json()) as { id: number }).id}`,
    );

  await page.goto(`/#copy=${id}`);
  await expect(
    page.getByRole("application", { name: /^Map maps\/test\/narrow-/ }),
  ).toBeVisible();

  // Two columns of grass, so the editor asks which to keep: the last two.
  await showPaneTab(page, "Map properties");
  const width = page.getByRole("textbox", { name: "Map width" });
  await width.fill("2");
  await width.press("Enter");
  const shrink = page.getByRole("dialog", { name: "Make the map narrower" });
  await shrink.getByRole("spinbutton", { name: "First column kept" }).fill("1");
  await shrink.getByRole("button", { name: "Shrink the map" }).click();

  const offer = page.getByRole("dialog", { name: "Fix exits that lead here?" });
  await expect(offer).toContainText(other);
  await expect(offer).toContainText("door at 0, 0: 2, 0 → 1, 0");
  await offer.getByRole("button", { name: "Fix them in my copies" }).click();
  await expect(offer).toBeHidden();
  await expect(
    page.getByRole("status").filter({ hasText: "Fixed 1 exit" }),
  ).toBeVisible();

  const copies = (await (await request.get("/api/v1/copies")).json()) as {
    id: number;
    path: string;
  }[];
  const fixed = copies.find((c) => c.path === other);
  expect(fixed).toBeDefined();
  const text = await (
    await request.get(`/api/v1/copies/${fixed!.id}/content`)
  ).text();
  expect(text).toMatch(/^hp 1$/m);
  expect(text).toMatch(/^sp 0$/m);

  await request.delete(`/api/v1/copies/${fixed!.id}`);
  await request.delete(`/api/v1/copies/${id}`);
});
