// The quest editor: a `.quests` file's quests and their steps as a form,
// with what refers to each step, and edits that change only what they
// touch.

import { expect, test } from "@playwright/test";

test("a quest file is shown and edited as quests and steps", async ({
  page,
}, info) => {
  await page.goto("/#file=maps/test/test.quests");
  const quest = page.getByRole("region", { name: "Quest test/Gate" });
  await expect(quest.getByLabel("Title")).toHaveValue("The gate");
  const step = (n: number) =>
    quest.getByRole("listitem", { name: `Step ${n}` });
  await expect(step(1).getByLabel("Description of step 1")).toHaveValue(
    "Ask the guard.",
  );
  await expect(step(2).getByLabel("Step 2 finishes the quest")).toBeChecked();
  // The dialogue moves the player to step 10, and the gatehouse's lever
  // from 10 to 20.
  const to10 = step(1).getByLabel("What moves the player to step 1");
  await expect(
    to10.getByRole("link", { name: /guard\.msg, rule 2/ }),
  ).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("maps/test/guard.msg")}`,
  );
  const to20 = step(2).getByLabel("What moves the player to step 2");
  await expect(to20.getByText("moves the player on: 10>20")).toBeVisible();
  await expect(
    to20.getByRole("link", { name: /gatehouse, tile 2, 1/ }),
  ).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("maps/test/gatehouse")}&x=2&y=1`,
  );

  // Edit a copy (as a new file, so reruns do not meet an old copy). The
  // copy's quest is defined twice, which the checks say.
  const original = await (
    await page.request.get("/api/v1/content/maps/test/test.quests")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-${info.project.name}-${Date.now()}.quests`,
      new: true,
      content: original,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  await expect(
    quest.getByText(
      "The quest test/Gate is also defined in maps/test/test.quests.",
    ),
  ).toBeVisible();
  await quest.getByLabel("Title").fill("The north gate");
  await quest.getByLabel("Title").press("Tab");
  await quest.getByRole("button", { name: "Add a step after step 1" }).click();
  await expect(step(2).getByLabel("Number of step 2")).toHaveValue("15");
  await expect(step(2).getByLabel("Description of step 2")).toBeFocused();
  await page.keyboard.type("Showed the pass.");
  await page.keyboard.press("Tab");

  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(saved).toBe(
    original
      .replace("title The gate", "title The north gate")
      .replace(
        "end_step\nstep 20",
        "end_step\nstep 15\ndescription\nShowed the pass.\nend_description\nend_step\nstep 20",
      ),
  );
});
