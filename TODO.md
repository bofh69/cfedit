# TODO

What is left to do, from [DESIGN.md](DESIGN.md) and the code reviews.
Milestones 1 to 5 (formats and git, private copies, polish, content-type
fill, users and rights) are done apart from what is listed here.

## Milestones still to come

- [ ] **6. Review and commit:**
  - [ ] requests, with a visual and structural diff, comments and a
        single approval;
  - [ ] the arch impact check;
  - [ ] commit to the checked-out branch, with optional push;
  - [ ] clean up copies after the commit.
- [ ] **7. Sync:** sync profiles, the manifest/delta API, `cfsync` for all
      platforms, hooks and status reporting.

## Left over from milestone 3 (polish)

- [ ] OIDC sign-in.
- [ ] Export. This needs sync profiles (milestone 7).

## Left over from milestone 5 (users and rights)

- [ ] TOTP as a second sign-in step.
- [ ] A passkey sign-in should skip TOTP, once TOTP exists.
- [ ] API tokens for sync agents and scripts: scoped to some of the user's
      permissions, shown once, stored hashed, revocable one by one. Sync
      (milestone 7) needs them.
- [ ] Kinds in grants (`map`, `arch`, `text`, …), as in DESIGN.md.
- [ ] Limit failed sign-ins per client address too (needs a trusted-proxy
      setting for `X-Forwarded-For`); the per-name limit lets anyone lock
      a known user out for 15 minutes.
- [ ] Show administrators a user's sessions, not just "sign out
      everywhere".
- [ ] Metrics behind a token, once API tokens exist.
- [ ] Hide the Edit buttons in the copy editor and copy list when the user
      has lost `edit` on a path (the server already refuses the change).

## New editors (DESIGN.md, content model)

- [ ] Treasure lists (`.trs`, 246 files): a tree of entries with the arch
      picker and chances shown as shares; check that arches and lists
      exist.
- [ ] NPC dialogues (`.msg`, 103): rules as cards, with links to quests;
      check the JSON shape and the quests and map it refers to.
- [ ] Quests (`.quests`, 21): steps in order, and what refers to each
      step.
- [ ] CFAnim scenes (`.animation`, `.anim`, 7): the settings form and a
      timeline per actor.
- [ ] Image licences (`.LICENSE`, 466): a form beside the image, with
      licences picked from a list.
- [ ] Parsers for these in `cf-formats`, with round-trip tests over both
      repositories.

## Creating files

- [ ] Create new files of every kind (maps, arches, faces and images,
      treasure lists, dialogues, quests, scenes, licences, Python and
      plain text): pick a folder and a name, start from a sensible
      template for the kind, and open it in its editor.

## Text editing and checks

- [ ] Replace the plain textarea with CodeMirror 6: syntax for maps and
      arches, attribute completion from the arch index, and validation
      markers.
- [ ] Validation on save, per kind, as in the DESIGN.md table:
  - [ ] every arch exists;
  - [ ] exits lead to maps that exist (a warning);
  - [ ] `Object` names are unique;
  - [ ] faces and images exist;
  - [ ] Python files compile.
- [ ] History: a diff between any two commits.

## Map editor features from DESIGN.md not built yet

- [ ] Viewing:
  - [ ] show or hide each layer (floor, items, monsters, walls, …);
  - [ ] a minimap;
  - [ ] several maps open in tabs.
- [ ] Drawing: brush size; eraser modes (top object, one layer, the
      whole tile).
- [ ] Editing: replace arch A with B in the selection or the whole map;
      change one attribute on every selected object at once.
- [ ] Exits and wiring:
  - [ ] create two-way exit pairs;
  - [ ] show `connected` numbers and what shares them;
  - [ ] warn about dangling connections;
  - [ ] copy a tile as a "destination" (map path and x, y), then paste
        it onto an exit in the same map or another one to set its
        `slaying`, `hp` and `sp`.
  - [ ] When a map shrinks or moves, offer to fix exits on other maps
        that lead into it.
- [ ] Map properties: shift the map, and extend it at the left or top;
      suggest a difficulty from the monsters on the map.
- [ ] Palettes: arch categories, multi-part footprints, favourites.
- [ ] Checking:
  - [ ] unreachable areas;
  - [ ] blocked exits;
  - [ ] monsters far above the map's difficulty;
  - [ ] a diff overlay against the copy's starting commit.
- [ ] Workflow:
  - [ ] a history panel for undo;
  - [ ] autosave to IndexedDB;
  - [ ] configurable shortcuts;
  - [ ] push a copy to a test server (needs sync).

## Code quality (from the review)

- [ ] Split `MapEditor.svelte` (about 2,900 lines). Good candidates are
      the content-type overlay and Generate, the inventory panel, and the
      shrink dialog.
- [ ] Share the undo stack and its Ctrl+Z/Ctrl+Y handling (a `History`
      class) between the map editor, the copy editor's forms and the
      group dialog.
- [ ] Share the "parse unless this is the text we just produced" logic
      between the map, arch and face editors.
- [ ] Use `Splitter.svelte` for the file panel in `App.svelte` too.
- [ ] Add `parseKey`/`tileKey` helpers for the `"x,y"` tile keys that are
      repeated about 11 times.

## Accessibility

- [ ] Everything from the keyboard, efficiently (DESIGN.md, Accessibility
      and performance). Go through every screen and dialog and fix what
      needs the pointer or takes many more steps without it:
  - [x] a tile cursor on the map, moved with the arrow keys, where every
        tool works (Space is the mouse button, Enter a click and follows
        an exit with Select; Ctrl+arrows go to the edge);
  - [ ] a modifier that moves the cursor by a screen;
  - [ ] the tile list and inspector should follow the cursor with every
        tool, not just Select, and a screen reader should hear what is on
        the tile;
  - [x] shortcuts for the tools and common commands, and a `?` overview
        that lists only the keys of the view on screen;
  - [ ] shortcuts for the remaining modes and commands (the copy
        editor's Map/Form/Text modes, Save as prefab, Generate, …);
  - [ ] a command palette (Ctrl+K) for commands, files, arches, groups
        and prefabs;
  - [x] jumps: `/` to the file search, `G` to the map, and in the map
        editor A, T, O and P to the brushes, tile list, object fields and
        map fields;
  - [x] the file tree: arrows, Home/End, Page Up/Down, type-to-find,
        Enter, `*`; arrow keys in the tile list, inventory, arch palette,
        brush lists and palette grid, copy list, arch list and the tab
        groups;
  - [ ] arrow keys in the tables (versions, history, the admin tables),
        and Delete to remove in lists;
  - [x] keyboard equivalents for drag and drop: Pick up / Put inside for
        inventories and tile objects, Space-drag on the map, arrow keys on
        the splitters;
  - [x] dialogs and forms in place give focus to their first field and
        back when they close; removing a row keeps focus in the list;
  - [x] a Playwright test that edits a map (erase, pick, paint, drag,
        select, move, save) with the keyboard only;
  - [x] tests that open a map from the file tree, move the viewer's
        tile, follow an exit, start a copy with Ctrl+S and put an object
        inside another, from the keyboard;
  - [ ] the tile list's multi-choice (Ctrl+Enter, Shift+Enter) and the
        admin screens are not covered by tests.
- [ ] Choice fields: arrowing through a closed dropdown commits each
      value it passes. Commit only on blur or Enter.

## Tests

- [ ] More end-to-end tests with Playwright (`web/e2e/`; the map viewer,
      keyboard use and passkeys are covered): start a copy, edit, save,
      undo, fill,
      generate; sign in with a password, grant and check access.
- [ ] Server tests:
  - [ ] rebase when the file was deleted in git;
  - [ ] the `/files` truncation limit;
  - [ ] two creates of the same copy at once.
- [ ] Timing tests for moving or pasting about 20,000 objects, to keep
      the editor fast on big maps.

## Operations

- [ ] `cfedit.example.toml` and the README: document the fork sync
      workflow and its deploy keys (`SYNC_KEY_MAPS`, `SYNC_KEY_ARCH`).
