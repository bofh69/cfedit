# cfedit

A web app for viewing and editing Crossfire maps, arches and server text files, with private copies, review and approval, git as the source of truth, and sync to your own Crossfire server.

See [DESIGN.md](DESIGN.md) for the design.

## Status

Milestones 1 to 5 are done, apart from what [TODO.md](TODO.md) lists: formats and the git mirror, private copies and the map editor, editor objects, content-type fill, and users and rights:

- `crates/cf-formats`: lossless parser and serialiser for map and arch files. Every map in crossfire-maps and every `.arc` file in crossfire-arch parses and re-serialises byte for byte (checked in CI).
- `crates/cfedit-server`:
  - a read-only API over git working clones: file list and search, file content at a commit, per-file history, a parsed map view, and an index of arches, faces, animations and smoothing built from crossfire-arch;
  - fetching from upstream with fast-forward of the checked-out branch: on an interval, on a signed push webhook (GitHub, GitLab or SourceForge), or on request;
  - private copies stored in SQLite plus a content-addressed blob store: start a copy from the branch head or any older commit (or a new file), save numbered versions (with a check that stops two tabs overwriting each other), restore an old version, discard, and bring in changes made in git since the copy started. Maps merge object by object (`cf_formats::merge_maps`), so edits to different objects, or objects added on both sides, never clash; other files use git's line merge. On a conflict nothing changes and the conflicting objects are listed.
  - users and rights: local accounts with argon2id passwords or passkeys (WebAuthn, with `webauthn-rs`: register, rename and remove them from the account menu; “Sign in with a passkey”, or pick one from the user name's autofill, with no user name typed; finish an invitation with a passkey instead of a password; drop the password once you have a passkey, but never your last way to sign in; adding or removing passkeys and removing the password need a sign-in or password confirmation in the last 10 minutes; administrators can clear a user's passkeys for a lost device; passkeys need `public_url` with a host name), invitation and password-reset links (one-time, for 7 days), session cookies (`HttpOnly`, `SameSite=Strict`) with a CSRF token for every change, and a limit of 5 failed sign-ins per user name in 15 minutes. Groups (every user is in `everyone`), roles (named sets of rules; Viewer, Builder, Reviewer, Arch maintainer and Server operator to start with, and everyone is a Builder), and grants of `read`, `edit`, `submit`, `review`, `commit` and `grant` on path patterns (`maps/scorn/**`, `lib/config/*`, `lib/config/motd`) to a user or a group, allowed or denied. For each permission the most specific matching pattern wins; at a tie, deny beats allow; with no matching rule there is no access. Administrators may do everything. Users with `grant` on a pattern may change grants inside it. The server checks every request: the file list and file reads show only what the user may read (others get 404), starting or changing a copy needs `edit`, copies are private to their owner (administrators may look), and only the owner or an administrator changes an editor object. An access checker shows a user's permissions on a path and the rule behind each, and an audit log records sign-ins (by password or passkey), failed sign-ins, password and passkey changes, account, group, role and grant changes, and copies started, discarded and brought up to date;
  - metrics in the Prometheus format at `/metrics`: API requests and their durations by route, copy versions saved (start, save, restore, rebase), conflicts when bringing in changes, copies and editor objects in the database, and git fetches per repository with the time of the last good one. Set `metrics = false` to turn it off. They are not behind sign-in (scrapers have no account), so keep `/metrics` away from the public side of the proxy;
- `web`: a sign-in screen with passkeys (and one for choosing a password, or registering a passkey, from an invitation link), a Passkeys dialog in the account menu, an Administration screen for users, groups, roles, grants, checking access and the audit log, and a Svelte 5 + TypeScript + Vite client with a file tree (folders start collapsed; search shows matching files with their folders open), a resizable file panel, a map view drawn with the real arch images (multi-tile objects and floor smoothing included; a View menu holds the zoom, floor smoothing, exits and neighbouring maps; Ctrl+wheel zooms the map, whose view keeps its size at any zoom, hatched beyond the map's edge; only the tiles in view are drawn, so the biggest maps scroll and zoom smoothly), a tile inspector that shows where exits and teleporters lead (arrows on the same map; links to follow them to other maps, or double-click the exit; red rings for exits to maps that do not exist), the edges of the maps a tiled map joins onto (`tile_path_1`..`4`, as on the world maps) drawn dimmed around it, where double-clicking moves to that map in the viewer or to your copy of it in the editor, History and Source tabs under each file (read-only views of old versions from the history), arch files (`.arc`) as a form: each arch with its face and its animation playing frame by frame, the parts of multi-part arches, and its attributes laid out by object type with their descriptions (as tooltips; attributes the type does not list get fields too, described from the server's source; keys match whatever their case, as in the server; faces and animations are chosen from those in the same folder, or typed with suggestions, and names that do not exist are marked), `.face` files as a form (below), and a copy editor (the window title names the map or arch being edited) with:
  - a visual map editor: select a tile or drag out an area (Shift adds, Ctrl takes away), or double-click an exit with the Select tool to open your copy of the map it leads to (offering to save first), or use the magic wand to select the objects with the same arch, group or object type as the top one (on an empty tile, the empty tiles around it; connected or across the whole map, stopping at walls like a fill; a wall piece selects the whole wall, round corners and through its doors and windows; only the picked objects are deleted, copied or moved); inspect tiles and edit object attributes in a form built from the object type schema (labels, descriptions, the arch's own values, checkboxes for flags, movement types, attack types and spell paths) or as raw attributes; edit an object's message and lore, and the map's notes and lore; edit inventories: pick an item to edit it like any object, add the brush to it, reorder items, and drag items into other items, into objects on the tile, or out onto the map; mirror and rotate the selection or a prefab before stamping it (wall pieces and directions turn with it); move what is selected with the Move tool (drag, or the arrow keys, which carry the objects over others without overwriting them until they stop; with other tools the arrow keys move the selection itself), copy, cut, paste (at the selection, or under the pointer when nothing is selected) and delete it; undo and redo put the selection back too; in the tile list, which also shows big objects on every tile they cover, Ctrl+click and Shift+click choose several objects (or Choose all), and only the chosen objects are copied, moved or deleted; drag the bar between the map and the panel to resize the panel (kept in the browser); paint (drag paints every tile; a floor replaces the tile's floor), lines and rectangles (Shift fills), erase (or right-click), flood fill on the floor layer or the top-object layer (inside a selection of several tiles it fills every area in it; Shift+F fills from the selection; floors fill the floor layer and other arches the top one; floor fills go under the black `blocked` squares but stop at walls, unless Stop at walls is off), pick an arch from the map (or Alt+click), an arch palette with search and recently used arches, map properties (name, size, region, difficulty; making the map smaller takes away empty columns or rows at the right or bottom, then the left or top, and only asks which part to keep when that is not enough, moving what stays and the entry point with it), and undo/redo;
  - editor objects, stored in the database (not in git), private or shared, in a Groups and a Prefabs tab next to the arches (their dialogs have undo and redo, and a deletion can be undone from the panel):
    - random groups: arches with weights (shown as percentages); Paint and Fill pick one per tile;
    - shape groups: 16 pieces, one per way of joining the four neighbours, so drawing gives corners, T pieces and crossings; erasing re-joins the neighbours; Fill re-tiles the walls in the selection (joining a rough wall, or swapping one wall style for another). The wall families in crossfire-arch (`bwall`, `dwall`, `stwall`, … 37 of them) are built in, and can be copied to change;
    - prefabs: “Save as prefab” on a selection, then stamp it with Paint;
    - palettes: collections of arches, presets (an object with its own attributes), groups and prefabs. The 20 pickmaps in crossfire-maps (`editor/pickmaps`) are built in, and can be copied to change;
    - Re-roll draws the last random fill, line or rectangle again with new picks;
    - content types (a Types tab): paint what kind of content tiles should hold (“wood floor”, or just “floor” and let the editor choose a sub-type), save labelled areas as examples, and Generate fills the painted tiles (or those in the selection) with arches whose neighbours agree with the examples (wave function collapse in a Web Worker), as one undo step, with Re-roll for another seed. A tile that cannot be filled is marked, with the rule that blocked it. Types fill only the floor or every layer. Lock tiles to keep them as they are; painting types, clearing them and locking are undone like any edit. A shape group can have an inside (an arch, a random group or a content type), so a filled rectangle drawn with it gets walls round the edge and that inside; a house drawn with an inside of “floor” is ready to Generate. Each type's dialog shows what its examples teach: the tiles it uses, how often, and what was seen next to them on each side. The painted types belong to the copy and never go into the map file;
  - a form editor for arch files (`.arc`), as in the viewer, with Form and Raw attribute views and the message and lore; changes in the arch and face forms can be undone and redone (Ctrl+Z, Ctrl+Y);
  - a face editor for `.face` files: each face with its image, magic map colour, visibility, floor flag and smoothing face (chosen from the smoothing sheets), and each animation with its frames (shown and played; add, reorder and remove them) and facings; add and remove faces and animations;
  - a text editor for any file;
  - versions with view and restore, and a “Bring in changes from git” button when the file has changed in git since the copy started.

  The editor changes only the lines it touches: unchanged objects keep their exact text, and new objects are added at the end of the file. The browser has its own map model (`web/src/lib/mapdoc.ts`) instead of the WASM build of `cf-formats` that DESIGN.md plans; CI checks that it also round-trips every map in crossfire-maps.

Not there yet: OIDC, TOTP, API tokens and export; reviews and commits, and sync ([TODO.md](TODO.md) lists everything left).

## Running it

You need Rust (stable), Node.js 22 and git, plus git clones of crossfire-maps and crossfire-arch: from SourceForge ([crossfire-maps](https://sourceforge.net/p/crossfire/crossfire-maps/), [crossfire-arch](https://sourceforge.net/p/crossfire/crossfire-arch/)), or the GitHub forks [bofh69/crossfire-maps](https://github.com/bofh69/crossfire-maps) and [bofh69/crossfire-arch](https://github.com/bofh69/crossfire-arch), which CI and `--clone` use. By default they are expected next to this repository (`../crossfire-maps`, `../crossfire-arch`).

```bash
scripts/run-local.sh
```

This installs the web client's dependencies, builds the client and the server, writes a config to `target/run-local.toml`, and serves everything on http://127.0.0.1:8080/. It runs in single-user mode (no sign-in; you are the administrator); `MULTI_USER=1` runs it with accounts instead, at http://localhost:8080/ (passkeys need a host name, not an IP address).

```bash
scripts/run-local.sh --dev
```

Runs the server plus Vite's dev server on http://127.0.0.1:5173/, which reloads the client on every change. Ctrl-C stops both.

Other options: `--clone` clones missing map/arch repositories, `CF_MAPS_DIR` and `CF_ARCH_DIR` point at clones elsewhere, `PORT` changes the server port, and `RELEASE=1` builds the server in release mode. See `scripts/run-local.sh --help`.

To run it by hand instead, copy `cfedit.example.toml` to `cfedit.toml`, set the repository paths, build the client with `npm ci && npm run build` in `web/`, and run `cargo run -p cfedit-server -- cfedit.toml`.

With accounts (the default), the first start prints a link in the log for the first administrator to choose a password:

```
WARN cfedit_server::auth: no administrator can sign in yet; set a password for user `local` within 7 days at http://127.0.0.1:8080/#setup=…
```

Open it, choose a password, and sign in as `local` (rename the account under Administration → Users if you like). The link is printed again at every start until an administrator has a password. Set `public_url` so the link has the address people use, and `secure_cookies = true` when cfedit is served over HTTPS.

## API (so far)

| Method and path | Returns |
| --- | --- |
| `POST /api/v1/auth/login`, `POST /api/v1/auth/logout` | Sign in (`{"name", "password"}`; sets the session cookie and returns the user with its `csrf` token) and out |
| `GET /api/v1/auth/me` | The signed-in user, with `csrf`, `is_admin`, `can_grant` and `single_user`; 401 when signed out |
| `POST /api/v1/auth/setup` | `{"token", "password"}`: follow an invitation or reset link, and sign in |
| `POST /api/v1/auth/password` | `{"current", "new"}`: change your password (ends your other sessions); without a password, `{"new"}` sets one after a recent sign-in |
| `DELETE /api/v1/auth/password` | Remove your password once you have a passkey (needs a recent sign-in) |
| `POST /api/v1/auth/confirm` | `{"password"}`: confirm it is you, so for 10 minutes the session may add or remove passkeys and remove the password |
| `POST /api/v1/auth/passkey/options`, `POST /api/v1/auth/passkey/login` | Passkey sign-in: a challenge (`{"challenge_id", "options"}`), then `{"challenge_id", "credential"}` with the browser's answer; signs in like a password. 404 when passkeys are off |
| `POST /api/v1/auth/setup/passkey/options`, `POST /api/v1/auth/setup/passkey` | `{"token"}`, then `{"token", "challenge_id", "credential", "name"}`: finish an invitation or reset link with a passkey, and sign in |
| `GET /api/v1/me/passkeys` | Your passkeys, whether passkeys are on, whether you have a password, and whether the session is recent enough to change them |
| `POST /api/v1/me/passkeys/options`, `POST /api/v1/me/passkeys` | Register a passkey: a challenge, then `{"challenge_id", "credential", "name"}` (needs a recent sign-in) |
| `PATCH`, `DELETE /api/v1/me/passkeys/{id}` | Rename (`{"name"}`) or remove a passkey (removing needs a recent sign-in, and is refused for your last way to sign in) |
| `GET /api/v1/auth/permissions?path=` | Your permissions on a path |
| `GET`, `POST /api/v1/users`; `PUT`, `DELETE /api/v1/users/{id}` | Administrators: list, add (returns a `setup_token` for the invitation link), change (name, display name, git name and e-mail, administrator, disabled, groups) and delete users. Deleting is refused for users who own copies or editor objects (disable them instead), for yourself and for the last administrator |
| `POST /api/v1/users/{id}/setup-link`, `POST /api/v1/users/{id}/sign-out`, `DELETE /api/v1/users/{id}/passkeys` | Administrators: a new invitation or password-reset link; end all of a user's sessions; remove all of a user's passkeys |
| `GET`, `POST /api/v1/groups`; `PUT`, `DELETE /api/v1/groups/{id}` | Administrators: groups and their members |
| `GET`, `POST /api/v1/roles`; `PUT`, `DELETE /api/v1/roles/{id}` | Administrators: roles with their rules and the users and groups they are assigned to |
| `GET`, `POST /api/v1/grants`; `DELETE /api/v1/grants/{id}` | Grants (`{"user_id" or "group_id", "pattern", "permissions", "effect"}`), for administrators, and for users with `grant` on patterns inside theirs |
| `GET /api/v1/principals` | Users and groups to grant to |
| `GET /api/v1/permissions/effective?user=&path=` | Each permission a user has on a path, and the grant or role rule that decided it |
| `GET /api/v1/events?path=&actor=&since=&before=&limit=` | Administrators: the audit log, newest first (`path` ending in `/` for everything under it) |
| `GET /api/v1/repositories` | Configured repositories and their mount names |
| `GET /api/v1/files?prefix=&q=&limit=` | Files at the branch head that you may read, filtered by prefix and substring |
| `GET /api/v1/content/{path}?commit=` | Raw file bytes (default: branch head) |
| `GET /api/v1/history/{path}?limit=` | Commits that changed the file, newest first |
| `GET /api/v1/map/{path}?commit=` | Parsed map: header, size and objects with inventories |
| `GET /api/v1/arches` | Arch index for the arch repository's HEAD: faces, animations, floors, multi-part bounds, smoothing |
| `GET /api/v1/arches/{name}` | One arch's own attributes (what map objects inherit), message and `.arc` file |
| `GET /api/v1/faces/{face}?v=` | A face's PNG (`v` = the index commit, which makes the response cacheable for good) |
| `GET /api/v1/face-index` | Every face with its image's path, and every animation's frames, facings and file, for the arch and face editors |
| `POST /api/v1/repositories/{name}/fetch` | Fetch and fast-forward now (at most every 10 seconds) |
| `POST /api/v1/hooks/git/{name}` | Push webhook; needs `webhook_secret` in the config |
| `POST /api/v1/copies` | Start a copy: `{"path", "commit"?}` or `{"path", "new": true, "content"?}` |
| `GET /api/v1/copies`, `GET /api/v1/copies/{id}`, `DELETE /api/v1/copies/{id}` | List, show (with versions and whether git changed), discard |
| `GET /api/v1/copies/{id}/content`, `GET /api/v1/copies/{id}/versions/{n}/content` | Current or older version's bytes |
| `POST /api/v1/copies/{id}/versions?message=` | Save a version; `If-Match: "<current version>"` is required |
| `POST /api/v1/copies/{id}/rebase` | Merge the changes made in git since the copy started; 409 with `details` on conflicts |
| `POST /api/v1/copies/{id}/restore` | `{"version": n}`: save an old version's content as the new current version |
| `GET /api/v1/copies/{id}/map?version=`, `POST /api/v1/parse/map` | Map view of a copy version, or of map text sent in the body |
| `GET /api/v1/editor-objects?kind=`, `POST /api/v1/editor-objects` | Your own and shared editor objects (`random`, `shape`, `prefab`, `palette`); create one: `{"kind", "name", "shared", "data"}` |
| `GET`, `PUT`, `DELETE /api/v1/editor-objects/{id}` | Show, change (`{"name", "shared", "data", "version"}`; 409 if changed elsewhere) or delete one; only the owner may change or delete |
| `POST /api/v1/editor-objects/{id}/restore` | Undo a deletion: the object comes back with its id (deleted objects are purged after a day) |

Every request except `/health`, sign-in and webhooks needs a session (or single-user mode), and every request that changes something needs the `X-CSRF-Token` header. These paths differ from the sketch in DESIGN.md (`/files/{path}/content` and so on), because a path parameter that can hold slashes has to come last in the route.

## The object type schema

`web/src/lib/typeschema.json` lists the attributes of each Crossfire object type, with labels and descriptions, for the attribute form. It is generated from a crossfire-server checkout (its `doc/Developers/types` pages, `common/loader.l` and headers):

```bash
scripts/gen-type-schema.py ../crossfire-server > web/src/lib/typeschema.json
```

## Tests

```bash
cargo test --workspace
CF_MAPS_DIR=/path/to/crossfire-maps CF_ARCH_DIR=/path/to/crossfire-arch \
  cargo test --release -p cf-formats --test round_trip -- --nocapture
cd web && npm run check && npm test
```

End-to-end tests run the real server and client in Chromium and Firefox with Playwright (`web/e2e/`). They build both, make small fixture repositories of maps and arches, and start two servers on them: one in single-user mode on port 8790 (`E2E_PORT` changes it), and one with accounts on the next port, at `localhost` (passkeys need a host name):

```bash
cd web
npx playwright install chromium firefox   # once
npm run e2e
```

They cover the map viewer (the tile list, pinning and dragging the pin, big objects, following exits by double-click, the View menu, scrolling with the middle button) and, in the map editor, scrolling and following exits; and passkeys, in Chromium with a virtual authenticator (finishing an invitation with a passkey, managing passkeys, signing in with the button and through autofill, dropping the password, and a passkey an administrator cleared).

## License

GPL-2.0, see [LICENSE](LICENSE).
