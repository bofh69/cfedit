// The dialogue editor: an NPC's `.msg` rules as cards, with quests linked
// and checked, and edits that change only what they touch.

import { expect, test } from "@playwright/test";
import { showPaneTab } from "./layout";

test("a dialogue is shown and edited as rules", async ({ page }, info) => {
  await page.goto("/#file=maps/test/guard.msg");
  const rule = (n: number) => page.getByRole("listitem", { name: `Rule ${n}` });
  await expect(rule(1)).toBeVisible();
  await expect(rule(1).getByLabel("Words of rule 1")).toHaveValue("hello | hi");
  await expect(rule(1).getByLabel("Message 1 of rule 1")).toHaveValue(
    "Halt! Who goes there?",
  );
  // Quests link to their file by title; a step that does not exist is
  // flagged.
  await expect(rule(2).getByRole("link", { name: "The gate" })).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("maps/test/test.quests")}`,
  );
  await expect(
    rule(3).getByText("The quest test/Gate has no step 15."),
  ).toBeVisible();
  // Which rule answers what the player says.
  await page.getByLabel("Player says").fill("Open the gate!");
  await expect(page.getByText("Answered by rule 2")).toBeVisible();

  // Edit a copy (as a new file, so reruns do not meet an old copy).
  const original = await (
    await page.request.get("/api/v1/content/maps/test/guard.msg")
  ).text();
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-${info.project.name}-${Date.now()}.msg`,
      new: true,
      content: original,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);
  const step = rule(3).getByLabel("step of condition 1 of rule 3");
  await step.fill("20");
  await step.press("Tab");
  await expect(rule(3).getByText("has no step")).toHaveCount(0);
  await rule(2).getByLabel("Message 1 of rule 2").fill("Show me your pass.");
  await rule(2).getByLabel("Message 1 of rule 2").press("Tab");

  await page.keyboard.press("Control+s");
  await expect(page.getByText("All changes saved")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/v1/copies/${id}/content`)
  ).text();
  expect(saved).toBe(
    original
      .replace('"test/Gate", "15"', '"test/Gate", "20"')
      .replace("Only with a pass.", "Show me your pass."),
  );
});

test("a dialogue lists the maps and dialogues that use it", async ({
  page,
}) => {
  await page.goto("/#file=maps/test/guard.msg");
  const users = page.getByRole("list", { name: "What uses this dialogue" });
  await expect(users.getByRole("listitem")).toHaveCount(2);
  await expect(
    users.getByRole("link", { name: "test/gatehouse, tile 0, 2" }),
  ).toHaveAttribute(
    "href",
    `#file=${encodeURIComponent("maps/test/gatehouse")}&x=0&y=2`,
  );
  await expect(users.getByText("Gate guard (chest) speaks it")).toBeVisible();
  await users.getByRole("link", { name: "test/captain.msg, rule 1" }).click();
  await expect(page.getByRole("listitem", { name: "Rule 1" })).toBeVisible();
  await expect(
    page.getByText("No map or dialogue in git uses it"),
  ).toBeVisible();
});

test("a dialogue can be tried with a pretend player", async ({ page }) => {
  await page.goto("/#file=maps/test/guard.msg");
  await showPaneTab(page, "Talk");
  const talk = page.getByRole("region", { name: "Talk to the NPC" });
  const log = talk.getByRole("list", { name: "Conversation" });
  const say = async (text: string) => {
    await talk.getByLabel("Say to the NPC").fill(text);
    await talk.getByLabel("Say to the NPC").press("Enter");
  };
  await say("hello");
  await expect(log).toContainText("Halt! Who goes there?");
  // The reply offered is said as its text, and the rule's effects run.
  await talk.getByRole("button", { name: "Can I pass the gate?" }).click();
  await expect(log).toContainText("You ask: Can I pass the gate?");
  await expect(log).toContainText("Only with a pass.");
  await expect(log).toContainText("Starts quest test/Gate at step 10.");
  // Rule 3 needs step 15 or later.
  await say("pass");
  await expect(log).toContainText("does not answer");
  await talk.getByText("Pretend player", { exact: true }).click();
  const step = talk.getByLabel("Quest steps: test/Gate");
  await expect(step).toHaveValue("10");
  await step.fill("20");
  await step.press("Tab");
  await say("pass");
  await expect(log).toContainText("Go on, then.");
  // The rule that answered is shown in the editor.
  await log.getByRole("button", { name: "rule 3" }).click();
  await expect(page.getByRole("listitem", { name: "Rule 3" })).toBeFocused();
  // The guard said hello once; the token keeps him from saying it again.
  await say("hello");
  await expect(log.getByText("Halt! Who goes there?")).toHaveCount(1);
});
