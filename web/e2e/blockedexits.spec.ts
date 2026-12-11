// The blocked-exits check: a big exit with walls on every part that can be
// stepped on, and exits into tiles of other maps that are walls or off
// the map. maps/test/start (e2e/server.mjs) has walls along y 4, and
// maps/test/dest is 4×4.

import { expect, test } from "@playwright/test";

const MAP = `arch map
name Blocked
width 4
height 4
end
${[0, 1, 2, 3]
  .flatMap((y) => [0, 1, 2, 3].map((x) => `arch grass\nx ${x}\ny ${y}\nend\n`))
  .join("")}arch tower
x 1
y 1
end
${[
  [1, 1],
  [2, 1],
  [1, 2],
  [2, 2],
]
  .map(([x, y]) => `arch wall\nx ${x}\ny ${y}\nend\n`)
  .join("")}arch door
slaying /test/start
hp 1
sp 4
end
arch door
x 3
slaying /test/dest
hp 9
sp 9
end
arch door
x 3
y 3
slaying /test/dest
hp 2
sp 2
end
`;

test("big exits and exits into other maps are checked", async ({
  page,
}, info) => {
  const res = await page.request.post("/api/v1/copies", {
    data: {
      path: `maps/test/e2e-blocked-${info.project.name}-${Date.now()}`,
      new: true,
      content: MAP,
    },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: number }).id;
  await page.goto(`/#copy=${id}`);

  const list = page.locator("section.problems");
  await expect(list).toContainText(
    "tower: walls or the map's edge cover every part of the exit that can be stepped on.",
  );
  await expect(list).toContainText(
    "door: it leads to (1, 4) on maps/test/start, which wall blocks there.",
  );
  await expect(list).toContainText(
    "door: it leads to (9, 9) on maps/test/dest, which is off that map (4×4).",
  );
  // The door to a free tile of maps/test/dest is fine.
  await expect(list).not.toContainText("(2, 2) on maps/test/dest");
});
