// Helpers for the parts of the window round the editor: the menu of the
// account and settings in the menu bar, and the tabs of the right and
// bottom panes.

import type { Locator, Page } from "@playwright/test";

/** Opens the menu of the account and settings, if it is not open. */
export async function openMenu(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: /^Account and settings/ });
  if ((await button.getAttribute("aria-expanded")) !== "true")
    await button.click();
}

/** A tab of the right or bottom pane, by its name. */
export function paneTab(page: Page, name: string): Locator {
  return page
    .getByRole("group", { name: /^(Side|Bottom) pane$/ })
    .getByRole("button", { name, exact: true });
}

/** Shows a tab of the right or bottom pane. */
export async function showPaneTab(page: Page, name: string): Promise<void> {
  await paneTab(page, name).click();
}

/** The tab in front, whose tooltip starts with the full path of its file. */
export function frontTab(page: Page): Locator {
  return page
    .getByRole("tablist", { name: "Open files" })
    .getByRole("tab", { selected: true });
}

/** A tooltip of a tab of `path`: the path, then what it is in brackets. */
export function tabTip(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(`);
}

/** The map of `path` in the tab in front, in the viewer or the editor. */
export function mapOf(page: Page, path: string): Locator {
  const name = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page
    .locator(".page:not([hidden])")
    .getByRole("application", { name: new RegExp(`^Map ${name},`) });
}
