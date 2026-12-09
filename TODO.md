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

- [x] OIDC sign-in.
- [x] GitHub sign-in through plain OAuth 2.0 (GitHub has no ID tokens), as a
      provider kind next to OIDC.
- [ ] Export. This needs sync profiles (milestone 7).

## Left over from milestone 5 (users and rights)

- [x] API tokens for sync agents and scripts: scoped to some of the user's
      permissions, shown once, stored hashed, revocable one by one. Sync
      (milestone 7) needs them. (Scoping to sync profiles comes with
      milestone 7.)
- [x] Show a copy read-only in the copy editor and copy list when the
      user has lost `edit` on its path (the server already refuses the
      change).

These should be done last:
- [ ] Kinds in grants (`map`, `arch`, `text`, …), as in DESIGN.md.
- [ ] Limit failed sign-ins per client address too (needs a trusted-proxy
      setting for `X-Forwarded-For`); the per-name limit lets anyone lock
      a known user out for 15 minutes.
- [ ] Show administrators a user's sessions, not just "sign out
      everywhere".
- [ ] Metrics behind a token, once API tokens exist.
- [ ] TOTP as a second sign-in step.
- [ ] A passkey sign-in should skip TOTP, once TOTP exists.

## New editors (DESIGN.md, content model)

- [x] Treasure lists (`.trs`, 246 files): a tree of entries with the arch
      picker and chances shown as shares; check that arches and lists
      exist. (The model is in TypeScript, `treasurefile.ts`, round-tripped
      over crossfire-arch; the server's arch index only reads list names.)
- [x] NPC dialogues (`.msg`, 103): rules as cards, with links to quests;
      check the JSON shape and the quests it refers to (`dialogue.ts`;
      the server's `/quests` index). Not done: which maps use a dialogue
      (their `event_say` objects).
- [x] Quests (`.quests`, 21): steps in order, and what refers to each
      step (`questfile.ts`; the server's `/quest-refs` index of dialogues,
      maps, quests and Python scripts). Not found: steps set by Python
      code with computed quest names or steps.
- [x] CFAnim scenes (`.animation`, `.anim`, 7, and 2 named otherwise):
      the settings form, what starts each scene, and a timeline per scene
      (`animfile.ts`; the server's `/anim-refs` index of map events and
      dialogue `animate` effects). Not found: the scene a Python script
      names when it fires an `event_user`.
- [x] Image licences (`.LICENSE`, 466): a form beside the images it
      covers, with licences picked from a list, and each image's licence
      beside it (`licensefile.ts`). Images without one are under the
      default licence, and need none.
- [x] Parsers for these in `cf-formats`, with round-trip tests over both
      repositories (`treasure`, `quests`, `anim`, `licence`, and
      `dialogue` as a JSON reader); the server's indexes use them. The
      editors use their own TypeScript models.

## Creating files

- [x] Create new files of every kind (maps, arches, faces and images,
      treasure lists, dialogues, quests, scenes, licences, Python and
      plain text): pick a folder and a name, start from a sensible
      template for the kind, and open it in its editor (`newfile.ts`,
      `NewFileDialog.svelte`).

## Text editing and checks

- [x] Replace the plain textarea with CodeMirror 6: syntax for maps and
      arches, attribute completion from the arch index, and validation
      markers (`codetext.ts`, `codemirror.ts`, `CodeEditor.svelte`).
- [x] Validation on save, per kind, as in the DESIGN.md table
      (`cf-formats` `check`, the server's `validate`, shown under the
      save bar with links to the lines): every arch exists; exits lead
      to maps that exist (a warning); `Object` names are unique; faces
      and images exist; Python files compile. Errors do not stop a save:
      review (milestone 6) is where they should block.
- [x] History: a diff between any two commits (`cf-formats` `diff`, the
      server's `/diff`, `DiffView.svelte`): pick a From and a To version
      in the History tab, or “Changes” on a commit. Maps show their header
      and objects tile by tile, arch files their arches, images side by
      side, and every text file its text diff. Not done: a visual overlay
      on the map (the "diff overlay" item below).

## Map editor features from DESIGN.md not built yet

- [x] Viewing:
  - [x] show or hide each layer (floor, items, monsters, walls, …), in
        the View menu (`layerOf` in `faces.ts`). Hidden objects are only
        not drawn: limiting edits to what is shown is phase 5 below;
  - [x] a minimap: the whole map (and its neighbours) in the corner of
        the view when it does not fit, the part in view outlined; a click
        or a drag moves the view, a right-button drag moves the minimap.
        Off in the View menu, with Shift+M or from Ctrl+K;
  - [x] several maps open in tabs: a preview tab for files looked at,
        a tab of its own for each copy, which keeps its edits behind
        another tab and asks before it closes; Alt+. and Alt+, step,
        Alt+W closes.
- [x] Drawing: brush size; eraser modes (top object, one layer, the
      whole tile).
- [x] Editing: replace arch A with B in the selection or the whole map;
      change one attribute on every selected object at once (Find).
- [x] Exits and wiring:
  - [x] create two-way exit pairs: Link both ways (Shift+L) makes the
        exit on the tile and the one at the destination lead to each
        other, making exits (stairs the other way) where there are none.
        On another map, the way back is copied, to set there;
  - [x] show `connected` numbers and what shares them (the overview);
  - [x] warn about dangling connections (the checks);
  - [x] copy a tile as a "destination" (map path and x, y), in the editor
        or the viewer (Shift+D), then set it on an exit in the same map or
        another one (Shift+W) to set its `slaying`, `hp` and `sp`
        (`exitlink.ts`).
  - [x] When a map shrinks or its tiles move, offer to fix exits on other
        maps that lead into it, in the user's copies of them (the server's
        `/exits-into`, `exitfix.ts`, `ExitFixDialog.svelte`); exits on the
        map itself follow at once. Not done: renaming or moving a map file,
        which cfedit cannot do yet.
- [x] Map properties: shift the map, and extend it at the left or top
      ("Shift or grow the map", `MapShape.svelte`; what goes past an edge
      is removed, and exits into the map are offered a fix as for a
      shrink); suggest a difficulty from the monsters on the map, worked
      out as the server does when a map has none (`difficulty.ts`; the
      arch index now has `monster`, `generator`, `exp` and `other_arch`).
- [x] Palettes: arch categories, multi-part footprints, favourites. The
      Arches tab browses the arches by folder (the folder of the `.arc`
      file, or its `editor_folder`; the arch index now has `folder`), with
      a trail of folders, Backspace to go up; multi-part arches show their
      size and footprint there, and on the map while painting; a star (or
      F) marks favourites, listed above the recently used arches
      (`archbrowser.ts`).
- [ ] Checking:
  - [x] unreachable areas: walked to in eight directions from the entry
        point, the tiles exits on other maps lead to (`/exits-into`), the
        edges the map is tiled on, the exits within the map and the
        transports on it (ships sail where boats are not blocked, and can
        be left on any tile; ships from other maps are not counted); doors,
        gates, inventory checkers, boulders and living things (weak
        walls) do not wall anything in (`reach.ts`). Only areas holding a
        monster, an item, an exit or a chest are named, and not those
        with machinery in them (connected objects, creators,
        teleporters), which are walled off on purpose;
  - [x] blocked exits: an exit that blocks walking or shares its tile
        with a wall, and exits and teleporters that lead to a tile of the
        same map that is off it or walled. Not done: destinations on other
        maps, and big exits (the arch index does not say which parts
        block);
  - [x] monsters far above the map's difficulty (more than twice it and
        five levels more), and generators that make them; not those no
        one can reach, nor friendly or unaggressive ones (the arch index
        now has `level`, `peaceful` and `rolls`);
  - [x] each kind of check can be turned off in the View menu, kept for
        the user on the server (`/me/settings`, `usersettings.svelte.ts`);
  - [ ] a diff overlay against the copy's starting commit.
- [ ] Workflow:
  - [ ] a history panel for undo;
  - [ ] autosave to IndexedDB;
  - [ ] configurable shortcuts;
  - [ ] push a copy to a test server (needs sync).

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

## Map editor: what Gridarta does that cfedit does not yet

From a survey of Gridarta's Crossfire editor
(`net.sf.gridarta`). Many items here also close items in the lists above;
they are noted. The phases are in order of value: correctness first,
convenience later. Split `MapEditor.svelte` before phases 6 and 7.

- [x] **1. Checking.** Validators in a shared module (`checks.ts`), run
      a moment after every edit in the map editor, and in the viewer:
  - [x] connections without sources or without sinks (also "dangling
        connections" above);
  - [x] exits with no target or to a map that does not exist; exit paths
        that are not absolute;
  - [x] arches, faces and animations that do not exist;
  - [x] `slaying` not set (or left as `set_individual_value`) on special
        keys, locked doors and altars;
  - [x] map difficulty out of range; an entry point off the map or
        blocked (the arch index now has `blocks`, `alive`, `no_pick` and
        `weight`); tile paths that do not exist;
  - [x] more than one monster on a tile; `carrying` on an object that has
        an inventory;
  - [x] `connected` on items that can be picked up, or inside other
        objects;
  - [x] objects where they do nothing: spells, events and diseases on the
        map, exits, gates, buttons, floors and the like inside objects
        (anything goes inside a creator); values of the wrong kind for
        the type schema (whole numbers, numbers, flags, bits, movement);
  - [x] NPC `@match` dialogue syntax in `msg`;
  - [x] exits to random maps (`slaying /!`): their settings in `msg`
        instead (known settings, numbers, styles in `maps/styles`,
        `final_map` and `final_exit_archetype`); checked against the
        343 such exits in the maps, which only flags five exits, all
        with `exitstyle darkforest`;
  - [x] a Problems panel: choosing one selects its tile and object (or
        inventory item), F8 and Shift+F8 go to the next and previous;
        marks on the map tiles with problems, the problems in the tile's
        tooltip, and read out with the tile to screen readers; the save
        status names them; the viewer lists them too.
  - [ ] value ranges: the type schema has none yet (it would need them
        from the server's documentation).
- [x] **2. Map overviews**, as tabs below the tile list (and under the
      map in the viewer; `MapOverview.svelte`, `overview.ts`):
  - [x] Connections: each `connected` number and the objects that share
        it, those that set it off first, marked when nothing sets it off
        or it works nothing (the "show `connected` numbers" item);
  - [x] Exits: the map's exits and where they lead, Enter goes to one,
        "go" opens the map; X and Shift+X go to the next and previous;
  - [x] Monsters (with level and inventory), and Locks and keys (locked
        doors, keys, altars, markers, inventory checkers, containers
        with a key string, keys inside other objects), sorted by key
        string so a door and its key come together.
- [x] **3. Find, replace and mass change** (`find.ts`, Ctrl+F in the
      map editor):
  - [x] Find in the map by name, arch, `msg`, face, `slaying`, one
        attribute or anything, inventories included, with next and
        previous (F3, Shift+F3, Enter in the search box);
  - [x] Replace in the selection or the whole map: match with `*` and
        `?` (or text found anywhere), replace with the brush (an arch, a
        random group, a preset or a prefab), the clipboard or nothing,
        with a density (the "replace arch A with B" item);
  - [x] Mass change: set or take away one attribute on every matching
        object; `*` in the selection matches every selected object (the
        "change one attribute" item).
- [ ] **4. Placement:**
  - [ ] auto insertion for Paint: walls replace the top wall, below-floor
        objects go to the bottom, other objects go above the system
        objects (floors already replace the floor);
  - [ ] an insert mode next to Paint: auto, top, above floor, below
        floor, bottom;
  - [ ] eraser modes: top, all or bottom object; scope tile, wall or
        floor; ignore walls, floors or monsters (the "eraser modes"
        item);
  - [ ] random fill with a density (1–100 %) and "skip if a neighbour
        is filled";
  - [ ] Paste tiled: repeat the clipboard over the selection;
  - [ ] shift what is in the selection one tile in 8 directions;
  - [ ] grow, shrink and invert the selection.
- [ ] **5. View filters that also limit editing:** show or hide each
      kind (monster, wall, floor, exit, treasure, doors and keys,
      connected, blocked, hidden, …; Gridarta's `GameObjectMatchers.xml`
      as presets), and leave hidden kinds out of copy, delete and fill
      (the "show or hide each layer" item); a lit-tiles overlay; a grid
      toggle.
- [ ] **6. Object editor:**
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
  - [ ] a help popup per type.
  - [ ] exits to random maps (`slaying /!`) get a dialog of their own
        for the random map settings in their `msg` (layout, style,
        size, monsters, treasure, `final_map`, …), instead of editing the
        text by hand.
- [ ] **7. Map properties and tiling:**
  - [ ] the whole header: unique, outdoor, fixed reset, nosmooth, enter
        x and y, darkness, swap and reset times, reset group, music, the
        shop fields (type, greed, price limits, race) and the weather
        fields;
  - [ ] a Tiles section for `tile_path_1`..`4` with pickers, relative or
        absolute paths, and "Attach map" to fill in the paths it can
        find;
  - [ ] create a tiled neighbour map; Ctrl+arrows go to a neighbour;
  - [x] exit connector: copy a location, paste it onto an exit, link two
        locations both ways, optionally creating the exit object (the
        "two-way exit pairs" and "destination" items).
- [ ] **8. Navigation and workflow:**
  - [x] Goto map (incremental search over all map names) and Goto
        location (x, y), as the first commands of the Ctrl+K palette;
  - [ ] several maps in tabs (above), and a second view of one map;
  - [ ] recently opened maps and bookmarks;
  - [ ] export the map as a PNG, optionally with its neighbours;
  - [ ] configurable shortcuts (above) with a Gridarta-like preset
        (numpad cursor, insert and delete).

Left out on purpose: Gridarta's MDI windows and movable docks, a tool per
mouse button, BeanShell plugins, and running a server or client from the
editor.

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

- [x] Everything from the keyboard, efficiently (DESIGN.md, Accessibility
      and performance). Go through every screen and dialog and fix what
      needs the pointer or takes many more steps without it:
  - [x] a tile cursor on the map, moved with the arrow keys, where every
        tool works (Space is the mouse button, Enter a click and follows
        an exit with Select; Ctrl+arrows go to the edge);
  - [x] Page Up and Page Down move the cursor by a screen (with Alt,
        left and right);
  - [x] the tile list and inspector follow the cursor with every tool but
        Move (a one-tile selection goes with it), and a screen reader
        hears what is on the tile;
  - [x] shortcuts for the tools and common commands, and a `?` overview
        that lists only the keys of the view on screen;
  - [x] shortcuts for the remaining modes and commands: Ctrl+E for the
        copy editor's Map/Form and Text, Shift+letters for mirror,
        rotate, Save as prefab or example, Generate, Re-roll, Clear types
        and Show types;
  - [x] a command palette (Ctrl+K) for commands, files, arches, groups
        and prefabs, and `x, y` for a tile (views add their commands
        with `useCommands`);
  - [x] jumps: `/` to the file search, `G` to the map, and in the map
        editor A, T, O and P to the brushes, tile list, object fields and
        map fields;
  - [x] the file tree: arrows, Home/End, Page Up/Down, type-to-find,
        Enter, `*`; arrow keys in the tile list, inventory, arch palette,
        brush lists and palette grid, copy list, arch list and the tab
        groups;
  - [x] arrow keys in the tables (versions, history, the admin tables,
        attributes), and Delete to press a row's Remove or Delete button
        in tables and lists;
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
  - [x] tests for the tile list's multi-choice (Ctrl+Enter, Shift+Enter)
        and the admin screens' tabs, tables, Delete and forms.
- [x] Choice fields: arrowing through a closed dropdown commits each
      value it passes. Commit only on blur or Enter (`settle` in
      `keys.ts`, on the dropdowns that edit).
- [ ] One input device at a time (DESIGN.md): go through every screen
      and dialog and fix what needs both the mouse and the keyboard, such
      as a command with only a shortcut and no button or menu entry, or a
      task that needs a key held while clicking.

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
- [ ] Add config files, and instructions, for running cfedit inside
      a podman container with systemd.

## GUI

- [ ] Add an about menu that opens a dialog with credits and links to
      used components.
- [ ] Make the `AccountMenu` into a menu that is behind a button
     to click for opening it.
- [ ] Make it possible to hide all arcs, like `dungeon_magic`, that are
      not visible in the game.
- [ ] Add styling to make the web app pretty.
- [ ] Add a balloon style introduction to the UI when the user first
      start using the app.
- [ ] A button in the "My copies" list to discard every copy that is
      unchanged (its text the same as the file in git it started from),
      such as those started by following exits, after a list of them and a
      question first.
