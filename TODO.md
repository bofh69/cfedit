# TODO

What is left to do, from [DESIGN.md](DESIGN.md) and the code reviews.

## Review and commit

- [ ] The arch impact check's reverse index _arch → (file, tiles)_, if
      it gets slow. On the real repositories (December 2026) checking all
      1,933 files that mention `grass` took 3.5 s, and the first batch
      under a second.
- [ ] The impact check sends everything found so far with every batch,
      uncompressed: 1.2 MB for the 1,419 maps that use `grass`. Send only
      what is new, or compress the API's responses.
- [ ] Requests with several files (a new map with the `.arc` and `.png`
      files it needs, even across repositories), committed together.
- [ ] Notifications of new requests, reviews and comments: in the app,
      and by e-mail.
- [ ] A three-way diff on a request whose file changed in git since the
      copy's origin (approval is blocked until the author brings the
      changes in, but the reviewer cannot see them side by side).
- [ ] Comments on an object, not just a tile or a line.
- [ ] Review required or optional per path pattern for arch, treasure,
      image and text files, with a direct commit for users with `commit`.

## Files

- [ ] Files that are not UTF-8 cannot be opened, and exits, quest and
      animation references in them are not found. The only one in
      crossfire-maps and crossfire-arch, `maps/darcap/darcap/circus/fz_lobby`
      (Latin-1), has a patch upstream to make it UTF-8; this matters again
      only if such a file turns up, so say so clearly instead of "not a
      text file".

## Sync

- [ ] Sync profiles, the manifest/delta API, `cfsync` for all platforms,
      hooks and status reporting.
- [ ] API tokens scoped to sync profiles.
- [ ] Export.
- [ ] Push a copy to a test server.
- [ ] "Try it" on a request: add it to the reviewer's own sync profile.

## Users and rights

These should be done last:

- [ ] Kinds in grants (`map`, `arch`, `text`, …), as in DESIGN.md.
- [ ] Limit failed sign-ins per client address too (needs a trusted-proxy
      setting for `X-Forwarded-For`); the per-name limit lets anyone lock
      a known user out for 15 minutes.
- [ ] Show administrators a user's sessions, not just "sign out
      everywhere".
- [ ] Metrics behind an API token.
- [ ] TOTP as a second sign-in step.
- [ ] A passkey sign-in should skip TOTP.

## Editors

- [ ] Dialogues: list the maps that use a dialogue (their `event_say`
      objects).
- [ ] Renaming and moving files, with exits into a moved map fixed as for
      a shrink.

## Map editor

- [ ] Checking:
  - [ ] a diff overlay on the map against the copy's starting commit;
  - [ ] blocked exits whose destination is on another map, and big exits
        (the arch index does not say which parts block);
  - [ ] value ranges (the type schema has none; they would have to come
        from the server's documentation).
- [ ] Workflow:
  - [ ] a history panel for undo;
  - [ ] autosave to IndexedDB;
  - [ ] configurable shortcuts, with a Gridarta-like preset (numpad
        cursor, insert and delete);
  - [ ] a second view of one map;
  - [ ] recently opened maps and bookmarks;
  - [ ] export the map as a PNG, optionally with its neighbours.

The items below come from a survey of Gridarta's Crossfire editor
(`net.sf.gridarta`), in order of value. Split `MapEditor.svelte` before
the object editor and map properties.

- [ ] **Placement:**
  - [ ] auto insertion for Paint: walls replace the top wall, below-floor
        objects go to the bottom, other objects go above the system
        objects (floors already replace the floor);
  - [ ] an insert mode next to Paint: auto, top, above floor, below
        floor, bottom;
  - [ ] more eraser modes: the bottom object; ignore walls, floors or
        monsters;
  - [ ] random fill with a density (1–100 %) and "skip if a neighbour
        is filled";
  - [ ] Paste tiled: repeat the clipboard over the selection;
  - [ ] shift what is in the selection one tile in 8 directions;
  - [ ] grow, shrink and invert the selection.
- [ ] **View filters that also limit editing:** filters by kind (monster,
      wall, floor, exit, treasure, doors and keys, connected, blocked,
      hidden, …; Gridarta's `GameObjectMatchers.xml` as presets), and
      hidden layers and kinds left out of copy, delete and fill; a
      lit-tiles overlay; a grid toggle.
- [ ] **Object editor:**
  - [ ] tabs from the type schema's sections (General, Special,
        resistance, stats, …), and a tab for each text attribute;
  - [ ] a type picker that rebuilds the form;
  - [ ] a summary of the values that differ from the arch;
  - [ ] show inherited and own values, and errors, in both the form and
        the raw view;
  - [ ] pickers: treasure lists (with the `.trs` editor), faces and
        animations as trees, map paths with "go there";
  - [ ] an Events tab for Python event scripts: add, edit, remove, open
        the `.py` file;
  - [ ] a help popup per type;
  - [ ] a dialog for the random map settings of exits to random maps
        (`slaying /!`: layout, style, size, monsters, treasure,
        `final_map`, …), instead of editing their `msg` by hand.
- [ ] **Map properties and tiling:**
  - [ ] the whole header: unique, outdoor, fixed reset, nosmooth, enter
        x and y, darkness, swap and reset times, reset group, music, the
        shop fields (type, greed, price limits, race) and the weather
        fields;
  - [ ] a Tiles section for `tile_path_1`..`4` with pickers, relative or
        absolute paths, and "Attach map" to fill in the paths it can
        find;
  - [ ] create a tiled neighbour map; Ctrl+arrows go to a neighbour.

Left out on purpose: Gridarta's MDI windows and movable docks, a tool per
mouse button, BeanShell plugins, and running a server or client from the
editor.

## Seeing maps and NPCs in action

In this order, cheapest first:

- [ ] Animated faces on the map: redraw the visible tiles on a timer,
      each object at its own `anim_speed` (or `speed`), with frames picked
      by direction for `facings`. A View menu setting, off by default.
      The frames are already in the arch index; `FacePreview.svelte`
      already plays them.
- [ ] A dialogue tester for `.msg` files: say a line to the NPC and see
      the answer and the replies offered. A pretend player in a side
      panel (quest steps, tokens, items carried, level) that `pre`
      checks read and `post` effects change. The standard
      `python/dialog/pre` and `post` scripts rewritten in TypeScript;
      custom Python checks shown as "unknown", with true or false picked
      by hand. Old-style `@match` messages too.
- [ ] Play a CFAnim scene on the map it runs on: the steps (`moveto`,
      `say`, waits, …) shown as they happen, with a timeline to scrub.
- [ ] Show how monsters will move, without simulating the server's AI:
      waypoint paths as lines, stand-still monsters marked, wander
      areas, and the range of each spawn generator.
- [ ] In the CFAnim scene editor, pick a `moveto` or `teleport`
      destination by pointing at a tile on the map instead of typing
      x and y (for `teleport`, after choosing the map; for `moveto`, on
      the map that calls the scene, from the `/anim-refs` index).
- [ ] Maybe later: run the edited map on a real Crossfire server in a
      sandbox, to watch monsters exactly as the game moves them. Only if
      the overlays above are not enough.

## Code quality

- [ ] Split `MapEditor.svelte` further (about 3,200 lines; the content-type
      bar, inventory box and shrink dialog are already components of their
      own).
- [ ] Use `UndoHistory` (`history.svelte.ts`, so far only in the map
      editor) for the copy editor's form undo and the group dialog, which
      each keep their own undo and redo lists, and share their
      Ctrl+Z/Ctrl+Y handling.
- [ ] Share the "parse unless this is the text we just produced" logic
      (`lastEmitted`) between the map, arch, face, treasure, dialogue,
      quest, scene and licence editors.
- [ ] Use `Splitter.svelte` for the file panel in `App.svelte` too (it
      already shares `resize.ts` with it).
- [ ] Add helpers for the `"x,y"` tile keys, which are built about 25
      times and parsed about 9 times across 9 files (`contentfill.ts`
      already has a `tileKey` for something else).

## Accessibility

- [ ] One input device at a time (DESIGN.md): go through every screen
      and dialog and fix what needs both the mouse and the keyboard, such
      as a command with only a shortcut and no button or menu entry, or a
      task that needs a key held while clicking.

## Tests

- [ ] More end-to-end tests with Playwright (`web/e2e/`): start a copy,
      edit, save, undo, fill, generate; sign in with a password, grant
      and check access.
- [ ] Server tests:
  - [ ] rebase when the file was deleted in git;
  - [ ] the `/files` truncation limit;
  - [ ] two creates of the same copy at once.
- [ ] Timing tests for moving or pasting about 20,000 objects, to keep
      the editor fast on big maps.

## Operations

- [ ] `cfedit.example.toml` and the README: document the fork sync
      workflow and its deploy keys (`SYNC_KEY_MAPS`, `SYNC_KEY_ARCH`).
- [ ] Add config files, and instructions, for running cfedit inside
      a podman container with systemd.

## GUI

- [ ] An About dialog with credits and links to the components used.
- [ ] Make the `AccountMenu` a menu that opens from a button.
- [ ] A way to hide every arch that is not visible in the game, such as
      `dungeon_magic`.
- [ ] Styling to make the web app pretty.
- [ ] A balloon-style introduction to the UI the first time a user
      starts the app.
- [ ] A button in the "My copies" list to discard every copy that is
      unchanged (its text the same as the file in git it started from),
      such as those started by following exits, after a list of them and a
      question first.
