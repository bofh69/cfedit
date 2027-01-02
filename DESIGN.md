# Crossfire Map Editor — Design Document

Sebastian Andersson · started 2026-11-23

## Overview

Crossfire Map Editor (working name **Crossfire Creator**) is a browser-based workbench where builders edit private copies of Crossfire maps, archetypes and server text files taken from the git repositories, get them approved, and have Crossfire Creator commit the approved files back to git. It also pushes their work in progress to their own test servers. The web client is TypeScript built with Vite; the backend and the sync agent are Rust.

### Goals

- **Git is the source of truth.** Official content is read from `crossfire-maps`, `crossfire-arch` and `crossfire-server` (`lib/`). Approved files are committed to the checked-out branch, and optionally pushed. The repositories may also change from elsewhere, and Crossfire Creator follows them.
- View and edit maps (`arch map` files) visually and as text, with round-trip fidelity to the on-disk format.
- View and edit archetypes (`.arc` files with `Object … end` blocks), their images (`.png`) and image licences (`.LICENSE`), face/animation files (`.face`) and treasure lists (`.trs`).
- View and edit what goes with maps: NPC dialogues (`.msg`), quests (`.quests`) and scenes (`.animation`, `.anim`).
- Give controlled access to server text files: `lib/config` (`settings`, `motd`, `news`, `rules`, `dm_file`, `ban_file`, `exp_table`, …), `lib/help`, `lib/wizhelp`, `regions.reg`, `*.quests`, `*.msg`, `artifacts`, `formulae`, `messages`, `attackmess`.
- Multiple users, groups, roles, and per-path access rights, including which text files each user may read or change.
- **Private copies.** All editing happens in the user's own copy of a file, started from a git version the user picks, or from scratch. The copy remembers where it came from (path and commit), and reviewers see it.
- **Simple versioning.** A file's official history is its git history. Each private copy has its own short version list, and any older version of the copy can be made current again.
- **Review.** One approval from someone other than the author is enough to commit a file to git. After the commit, the author's private copy and its versions are removed.
- Automatic, incremental sync of a user's view of the content to their own Crossfire server on Linux, the BSDs, macOS or Windows.
- **Everything works from the keyboard, efficiently.** Every action in the web client can be done without a pointer, in about as few steps as with one.
- **One input device at a time.** As far as possible, the interface works with only the mouse (apart from typing text) or only the keyboard; a task should not normally need both.

### Non-goals (first release)

- Hosting git or rewriting its history: Crossfire Creator is a client of the existing repositories and only adds commits on top.
- Real-time multi-cursor co-editing of the same file.
- Running or hosting game servers; Crossfire Creator only delivers files to them.
- Editing player files, unique-item files or other runtime state under `localdir`.

### Glossary

| Term             | Meaning                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository       | A configured git repository and branch, cloned by the server and mounted at a path prefix: `crossfire-maps` → `maps/`, `crossfire-arch` → `arch/`, `crossfire-server/lib` → `lib/` |
| Path             | A file's location under those prefixes, e.g. `maps/scorn/kar/basement` or `arch/light/lantern2.arc`                                                                                |
| Kind             | The file type: `map`, `arch`, `face`, `treasure`, `dialogue`, `quest`, `scene`, `licence`, `image`, `text`                                                                         |
| Official version | A commit on the configured branch that changed the file, shown as short hash, date, author and message                                                                             |
| Private copy     | A user's working copy of one file, started from an official version or empty                                                                                                       |
| Copy version     | A saved state of a private copy, numbered 1, 2, 3 …; one of them is the copy's current version                                                                                     |
| Origin           | The (path, commit) a private copy was started from                                                                                                                                 |
| Review request   | A proposal to commit the current versions of one or more private copies to their paths, together                                                                                   |
| Sync profile     | The set of files one sync agent mirrors: a branch head, overlaid with chosen private copies                                                                                        |

## Architecture

Crossfire Creator is three deliverables sharing one Rust format library: a single-page web app, an HTTP server, and a sync agent that runs next to each user's Crossfire server.

| Component            | Language / stack                                                              | Responsibility                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cf-formats` (crate) | Rust                                                                          | Lossless parse/serialise of maps, `.arc`, `.face`, `.trs`, `.quests`, scenes and `.LICENSE` files (dialogues are JSON); structural diff; validation |
| `crossfire-creator-web`         | TypeScript, Svelte 5, Vite, CodeMirror 6, Canvas2D/WebGL map renderer         | All UI: browse git content, map/arch/text editors, private copies, reviews, admin                                                                   |
| `crossfire-creator-server`      | Rust, `axum` + `tokio`, `gix`/`git2`, `sqlx`, `argon2`, `webauthn-rs`, `zstd` | Auth, access control, git mirror and commits, private copies, reviews, sync API, notifications                                                      |
| `cfsync` (agent)     | Rust, single static binary                                                    | Mirrors a sync profile into a server's `datadir`/`mapdir`, runs post-sync hooks                                                                     |

### Key decisions

- **Git holds official content; Crossfire Creator holds work in progress.** The server keeps a local clone of each configured repository and reads all official files and history from it. Private copies, users, rights and reviews live in Crossfire Creator's database. Nothing becomes official except by a git commit.
- **Two lossless models, checked against the same files.** `cf-formats` (Rust) reads files on the server: indexes, merges and validation of saves. The editors in the browser have their own TypeScript models of each format. Both keep every line they do not change, so unknown attributes and comments survive a round trip, and both are tested by round-tripping every file in crossfire-maps and crossfire-arch.
- **Database + content-addressed blobs for copies.** Metadata lives in SQLite by default, PostgreSQL for larger installs (`sqlx` supports both). Copy file bytes are stored once by SHA-256 in a blob store (a directory by default, S3-compatible optional). Official files are served straight from git objects.
- **Typed API contract.** The server publishes an OpenAPI document generated with `utoipa`; the TypeScript client and types are generated from it at build time, so the web app and server cannot drift.
- **Push, then pull.** Clients and sync agents keep a WebSocket (or Server-Sent Events fallback) open for change notifications, then fetch only what changed over plain HTTPS.
- **Single binary deploy.** `crossfire-creator-server` embeds the built web assets, so an install is one binary, one config file and one data directory (database, blobs, git clones), typically behind nginx (see `doc/websocket-nginx.rst` in crossfire-server for a matching proxy setup).

The diagram below shows the components and what calls what.

```mermaid
flowchart LR
    web["crossfire-creator-web<br/>TypeScript, Svelte, Vite<br/>Map, arch, text editors<br/>Review, sync, admin UI<br/>TypeScript models of each format"]
    server["crossfire-creator-server<br/>Rust, axum, tokio<br/>Auth and access rules<br/>Git mirror and commits<br/>Private copies, reviews<br/>uses cf-formats (native)"]
    subgraph storage["Copy storage"]
        db[("Metadata DB<br/>SQLite or PostgreSQL")]
        blobs[("Blob store<br/>SHA-256 addressed")]
    end
    subgraph host["Test server host"]
        agent["cfsync agent<br/>Rust, static binary"]
        cf["Crossfire server<br/>datadir, confdir"]
    end
    git[("Upstream git repos<br/>Source of truth")]

    web <-->|HTTPS + WS| server
    server <--> storage
    server <-->|"fetch, commit,<br/>optional push"| git
    server -->|notify + pull| agent
    agent -->|writes files| cf
```

Only `cfsync` runs outside the Crossfire Creator host, and it always connects outward, so test servers behind NAT or firewalls need no inbound ports.

### Repository layout

Crossfire Creator lives in its own git repository, separate from the Crossfire repositories it edits:

```
crossfire-creator/
  crates/cf-formats/      # parser, serializer, diff, validation
  crates/crossfire-creator-server/   # axum app, storage, auth, review, sync API
  crates/cfsync/          # sync agent
  crates/cfdiff/          # structural diffs and map merges on the command line and in git
  web/                    # Svelte 5 + TypeScript + Vite app, with its own format models
  api/openapi.json        # generated; source of the TS client
```

## Content model

Every file has a path and a kind; history, rights and sync all work on paths, while the kind only decides which editor and validator are used.

| Kind       | Files                                                                                                                                                   | Editor                                                                                                                                                                                                                                                                                                                                                                                                           | Validation on save                                                                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `map`      | Files starting with `arch map` under `maps/`                                                                                                            | Visual map editor + text                                                                                                                                                                                                                                                                                                                                                                                         | Parses; `width`/`height` bounds; every `arch` name exists; exits point to existing maps (warning)                                                                                                                                                                                                               |
| `arch`     | `*.arc` under `arch/`                                                                                                                                   | Object form editor + text                                                                                                                                                                                                                                                                                                                                                                                        | Parses; unique `Object` names across the branch head plus the user's copies; `face`/`other_arch` references resolve                                                                                                                                                                                             |
| `face`     | `*.face` under `arch/`                                                                                                                                  | Face form (faces with image and magic map settings; animations with their frames) + text                                                                                                                                                                                                                                                                                                                         | Referenced images exist                                                                                                                                                                                                                                                                                         |
| `treasure` | `*.trs` (246 in crossfire-arch), `treasures.trs`                                                                                                        | Treasure list editor: each `treasure` or `treasureone` list with its entries in order (an arch or another list, `chance` also shown as a share of the list, `magic`, `nrof`, and the `yes`/`no` branches as nested entries), arches chosen with the arch picker and shown with their faces; lists that use or are used by this one linked + text                                                                 | Parses; referenced arches and lists exist                                                                                                                                                                                                                                                                       |
| `dialogue` | `*.msg` under `maps/` (103): NPC dialogue in JSON                                                                                                       | Dialogue editor: the `location` and the rules in order, each with its match words, conditions (`pre`: quest steps, items, tokens), effects (`post`), replies and the answers offered to the player; quests and steps it reads or sets linked to their quest files + text                                                                                                                                         | Valid JSON of the dialogue shape; conditions and effects exist and get the arguments their scripts take; quests and steps it names exist (warning). (`location` is not a map: it names where the player's tokens are kept.)                                                                                     |
| `quest`    | `*.quests` under `maps/` (21)                                                                                                                           | Quest editor: each quest with title, face (with preview), parent, restart, hidden (`is_system`), description, comment and its steps in order (number, description, `finishes_quest`, `setwhen` conditions); the dialogues, maps (objects running the `python/quests` scripts, `drop_if_quest`), other quests and Python scripts that move the player to each step or check it listed + text                      | Parses; step numbers unique within a quest; faces and parent quests exist (a parent in the same file defined first); `setwhen` conditions readable and naming quests and steps that exist; quests not defined in another file                                                                                   |
| `scene`    | `*.animation`, `*.anim` under `maps/` (7), and files there whose first section is `[Config]` (2 more): scenes for the CFAnim plugin                     | Scene editor: the `[Config]` settings as a form (actor and its kind, default scene, time unit, flags), what starts it (map objects with an `Animator` event, dialogue rules with an `animate` effect, and the scene each plays), and each scene block as a timeline with its timed commands in order (`say`, `moveto`, `north`…`west`, `message`, `stop`, `trigger`, …, with fields for their parameters) + text | `[Config]` first; settings and values the plugin knows; the actor; the default scene and the scenes callers name exist (by the start of the name, as the plugin finds them); known commands with the parameters they need; lines that are a delay and a command; errors or warnings as `errors_allowed` decides |
| `licence`  | `name.faceset.LICENSE` next to images (466 in crossfire-arch), as CRE (`utils/cre`, `LicenseManager`) reads them: `key value` lines, a field may repeat | Licence form shown beside the images it covers (`name.faceset.*.png`, and `name_0` … `name_F` for walls): its fields in file order (comment, attribution, licence chosen from the ones in use, e.g. `cc-by-3.0`, `cc0`, `cc-by-sa-4.0`, `GPL`, licence URL kept in step, author, source); each image shows its licence + text                                                                                    | Lines CRE reads; the file name names a face; a licence is given; known keys; the licence is a known one, written as usual, its URL the licence's, an author for CC BY (warnings); the licence covers an image                                                                                                   |
| `image`    | `*.png`                                                                                                                                                 | Upload/preview, no in-app painting                                                                                                                                                                                                                                                                                                                                                                               | PNG, size a multiple of 32 px, naming `name.NNN.png`                                                                                                                                                                                                                                                            |
| `text`     | Everything else: `lib/config/*`, `lib/help/*`, `regions.reg`, `artifacts`, `formulae`, Python (`*.py`) and Perl map scripts, `*.sql`, `*.txt` notes     | Text (CodeMirror)                                                                                                                                                                                                                                                                                                                                                                                                | UTF-8; optional per-file syntax check (e.g. Python compiles, `regions.reg` parses)                                                                                                                                                                                                                              |

Most kinds come from the file name, but map files go by their `arch map` first line whatever their name (`*.tpl` templates, `*.shoppe`, and the many maps named like `*.1` or `*.B3`), so they open in the map editor. Image sources (`*.xcf`, `*.pxo` in crossfire-arch) are kept as they are, with no editor.

### Parsing and round-tripping

- `cf-formats` parses into a lossless tree: each object keeps its attribute lines in original order, including unknown keys, multi-line blocks (`msg` … `endmsg`, `lore` … `endlore`) and comments. Serialising an unmodified tree yields identical bytes.
- Edits through the visual editor change only the touched lines, so text diffs stay small and reviewable.
- Maps hold a header object plus objects with `x`/`y` and nested inventories (`arch` inside `arch`). The editor indexes them into a `width × height` grid of tile stacks in draw order.
- Archetypes are copied and committed per `.arc` file, not per `Object`. The server keeps a derived index _arch name → (file, version)_ for each branch head and for each user's set of copies, used for rendering, validation and references.
- Multi-part arches (`More` sections) and animations are resolved from the index so the renderer draws them correctly.

### Git integration

- **Repositories.** An admin configures each repository with its location, path prefix, and whether to push: `crossfire-maps` → `maps/`, `crossfire-arch` → `arch/`, and the `lib/` directory of `crossfire-server` → `lib/`. Files outside the configured directories are ignored.
- **Working clones.** The server keeps a working clone of each repository with a branch checked out. Crossfire Creator commits to whatever branch is checked out; choosing or switching the branch is an admin task outside Crossfire Creator.
- **Following upstream.** If the clone has a remote, the server fetches on a push webhook (GitHub, GitLab) or every few minutes, and fast-forwards the checked-out branch. It indexes per-file history (commit, author, date, message, blob id) so history views and diffs are fast. Commits made outside Crossfire Creator show up like any other.
- **Committing.** When a review request is approved, the server writes the file(s) into the working tree and creates one commit per repository. The author and committer are Crossfire Creator's configured git identity. The message names the changed files and links the review, and ends with a `Co-authored-by: Name <email>` trailer for the requester and a `Reviewed-by:` trailer for the approver. Each user sets the git name and email used in these trailers in their profile. An address users set themselves is not used to link a first sign-in with an OIDC provider; only one an admin set (or a provider verified) is.
- **Optional push.** With _push after commit_ enabled for a repository, the server pushes the branch after each commit. If the push is rejected because the remote moved, it fetches, rebases its commit and retries. With push disabled, commits stay local until someone pushes the clone.
- **Only its own files.** A commit stages exactly the paths in the approved request (`git add -- <paths>`, `git commit -- <paths>`). Other uncommitted or untracked changes in the working clone are left untouched and never included. If a path in the request itself has uncommitted local changes made outside Crossfire Creator, the commit is refused and admins are notified, so nobody's local work is overwritten.
- **Conflicts.** If the same file changed in git since the copy's origin commit, nothing is committed and the request goes back to the author to update their copy. If a fetch cannot fast-forward because of unpushed Crossfire Creator commits (by Crossfire Creator's git identity), those are rebased; anyone else's local commits, or a conflict, stop the update and are reported to admins. A commit that fails for another reason leaves the request approved, with the reason in its thread, for a reviewer or an admin to try again.
- **Export.** Any sync profile can be downloaded as a `.tar.zst` with the repositories' directory layout.

## Versioning and private copies

Official versions are git commits; everything a user does before approval happens in a short-lived private copy with its own simple version list, which is removed once its content is committed.

### Official versions

- A file's official versions are the commits on the configured branch that changed it, newest first, read from the server's clone.
- Users can view any official version, diff any two, and render maps as they were at that commit.
- Crossfire Creator never rewrites git history. Making an older official version live again is done like any other change: start a copy from that version, submit it, and the reviewer sees “restores content of `abc1234`”.

### Starting a private copy

1. The user opens a file and clicks **Edit**. Crossfire Creator asks which git version to start from, defaulting to the branch head; any older commit of the file can be picked from its history.
2. Crossfire Creator creates the private copy with `origin = (path, commit)` and opens the editor. Only official versions from git can be a starting point, never another private copy or an older version of the user's own copy.
3. A user has at most one open copy per path. Clicking **Edit** on a file that already has one reopens it, with the option to discard it and start again from a chosen git version.
4. **New file:** the user picks a path and kind (e.g. a new map with its size and header) and gets a copy with no origin.

### Versions of a copy

- Each save of the copy creates copy version _n+1_, with author, time and an optional message. Bytes go to the blob store.
- The copy has a _current_ pointer. The user can make any older copy version current; their next save then becomes _latest+1_ based on it. Nothing in the list is deleted while the copy lives.
- Copies are private to their owner. Reviewers see them through review requests; admins can see all copies.

### Keeping up with git

- If the file changes in git after the copy's origin commit (through Crossfire Creator or from elsewhere), the editor shows “3 newer commits” and offers to merge them in: line merge for text, per-tile merge for maps. The merge is saved as a new copy version and records `rebased_onto = commit`; the original origin is kept for the review.
- If the file is deleted or renamed upstream, the copy is flagged and the user decides to keep it as a new file or discard it.
- A copy can be moved (renamed) within its repository. It keeps the path it started from (`moved_from`): its origin, diff and "bring in changes" use the file there, and its commit adds the file at the new path and deletes the old one in one commit. Reviewing or committing it needs the rights on both paths. Moving a map rewrites the paths to it on other maps (exits, teleporters, `tile_path_N`, found by `/links-into`) in the user's copies of those maps, as for a shrink, and its own relative paths from its new folder.

### After the commit

As soon as Crossfire Creator's commit for a copy is made, the copy and all its versions are deleted. The review request keeps the provenance (origin, commit created, author, approver) as a permanent record, and unreferenced blobs are garbage-collected. A copy whose request is rejected or withdrawn stays until its owner discards it.

### Data model (core tables)

| Table            | Key columns                                                                                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `repository`     | id, name, url, branch, path\_prefix, credentials ref, last\_fetched\_commit                                                                                                                                                          |
| `file_history`   | repository\_id, path, commit, parent\_commit, author, date, message, git\_blob\_id (derived index, rebuildable from git)                                                                                                             |
| `copy`           | id, owner\_id, path, kind, origin\_commit (null for new files), rebased\_onto\_commit, current\_version\_id, state (`open` / `in_review` / `committed`)                                                                              |
| `copy_version`   | id, copy\_id, number, parent\_version\_id, blob\_sha256, size, created\_at, message                                                                                                                                                  |
| `review_request` | id, author\_id, path (its first file's), title, description, state, reviewer\_id, breaks\_reason                                                                                                                                     |
| `request_file`   | request\_id, position, copy\_id (null once the copy is gone), path, origin\_commit, version and blob\_sha256 (as of the request's last change; what an approval commits), commit\_hash, open (a copy is in one open request at most) |
| `review_comment` | id, request\_id, parent\_id (a reply), author\_id, kind (`comment`, or what happened: `submit`, `approve`, `request_changes`, …), body, path with x and y or line, version, resolved                                                 |
| `event`          | id, at, actor\_id, type, path, payload (JSON) — audit log and notification feed                                                                                                                                                      |
| `arch_usage`     | arch\_name, path, commit or copy\_id, count, tiles (derived index for the impact check)                                                                                                                                              |
| `editor_object`  | id, owner\_id, kind (shape\_group / random\_group / prefab / palette / content\_type / example), name, shared, copied\_from\_id, definition (JSON), updated\_at                                                                      |

## Users and access rights

Access is granted as permissions on path patterns to users or groups; roles are just named bundles of grants, and the server checks every request against the resulting rule set.

### Permissions

| Permission | Allows                                                                            |
| ---------- | --------------------------------------------------------------------------------- |
| `read`     | See the file, its git history and diffs                                           |
| `edit`     | Start a private copy of the file (or create a new file at the path)               |
| `submit`   | Open a review request for a copy at the path                                      |
| `review`   | Comment, request changes, approve or reject; an approval commits the file to git  |
| `commit`   | Commit directly to git without review, where review is not required for that path |
| `grant`    | Change grants on paths at or below this pattern (delegated admin)                 |

Private copies are not covered by grants: only the owner sees and edits their copies, reviewers see them through review requests, and admins can see all.

### Grants

A grant is _(principal, path pattern, kinds, permissions, allow/deny)_. Patterns are globs over paths (`maps/scorn/**`, `lib/config/motd`, `lib/config/*`). The kinds are a set of the kinds in the content model above; a grant with no kinds covers every kind, and one with kinds covers only files of those kinds (`maps/**` for `dialogue` only). Resolution: the most specific matching pattern wins; at equal pattern specificity a grant with kinds beats one without; then deny beats allow; no match means no access.

This gives per-text-file control directly, e.g.:

| Principal                | Pattern                                                  | Permissions             |
| ------------------------ | -------------------------------------------------------- | ----------------------- |
| group `everyone`         | `maps/**`, `arch/**`                                     | read, edit, submit      |
| group `map-reviewers`    | `maps/**`                                                | review                  |
| group `arch-maintainers` | `arch/**`                                                | review, commit          |
| group `ops`              | `lib/config/motd`, `lib/config/news`, `lib/config/rules` | read, edit, commit      |
| group `ops`              | `lib/config/settings`                                    | read                    |
| —                        | `lib/config/dm_file`, `lib/config/ban_file`              | deny all except `admin` |

### Default roles

| Role            | Grants                                                      |
| --------------- | ----------------------------------------------------------- |
| Viewer          | read on `maps/**`, `arch/**`, `lib/help/**`                 |
| Builder         | Viewer + edit, submit on maps and arches                    |
| Reviewer        | Builder + review on maps (scope can be narrowed to regions) |
| Arch maintainer | Builder + review, commit on `arch/**`                       |
| Server operator | read, edit, commit on chosen `lib/**` text files            |
| Admin           | everything, plus user, group and repository management      |

### User management

- Admins create, disable and delete users; invite by one-time link; reset passwords; assign groups and roles; view a user's effective permissions for any path (“why can Bob edit this?” shows the winning grant).
- Login: local accounts (`argon2id` hashed passwords) with optional TOTP; passkeys (WebAuthn); optional OIDC (e.g. Keycloak, GitLab) for sites that prefer it, and GitHub through plain OAuth 2.0 (see below).
- Passkeys: a signed-in user registers one or more passkeys (Touch ID, Windows Hello, a phone, a security key) in their profile, names them, and can remove them. The sign-in screen offers “Sign in with a passkey” beside the password form, using discoverable credentials so no user name is needed, and conditional UI (autofill) where the browser supports it. A passkey that requires user verification counts as two factors, so it skips TOTP. A user may remove their password once they have a passkey, but never their last way to sign in. An invite link can be completed by registering a passkey instead of choosing a password; an admin's password reset can also clear the user's passkeys (for a lost device). Disabling a user blocks all their sign-in methods.
- API tokens for sync agents and scripts are scoped: a token carries a subset of the user's permissions (typically read on one sync profile) and can be revoked individually.
- Every grant change, login and permission-relevant action is written to the `event` audit log.

### As built (milestone 5)

- Kinds: a grant or role rule has an optional set of kinds, stored space-separated in canonical order (empty: every kind) and given as a `kinds` list in the API; an unknown kind is refused. For rights a file's kind comes from its path alone, never its content, so an edit cannot change which grants apply and a check needs no git read (`access::rights_kind`). It goes by the name: `.arc` is `arch`, `.face` `face`, `.trs` `treasure`, `.msg` `dialogue`, `.quests` `quest`, `.animation` `scene`, `.anim` `scene` (under `arch/`, where animations are kept with faces, `face`), `.LICENSE` `licence`, `.png` `image`. A file under `maps/` with none of these, whose extension is not a known text one (`.py`, `.pl`, `.txt`, `.sql`, `.reg`, `.md`, `.xcf`, `.pxo`, `.lua`, `.sh`, `.html`, …) and whose name is not one like `README`, is a `map`, so `maps/scorn/town`, `maps/foo.1` and `maps/foo.tpl` are maps. Everything else is `text`. This can differ from what the editor opens (a map whose name looks like text, or a text file named like a map): the rare file like that is covered by a grant on a pattern for its path. The file list's `kind` is a coarser guess for display and plays no part in rights.
- Specificity: a pattern without wildcards beats any with them; then the one with more literal characters wins, then the one with more segments. At an equal pattern a rule with kinds beats one without, and then a deny beats an allow. It is decided per permission, so `lib/config/*` can allow `edit` while `lib/**` allows only `read`, and `maps/scorn/**` allowing `edit` beats `maps/**` denying it for `map` (the pattern comes first).
- Delegation and kinds: a grant with kinds may be added or removed by a user whose allowing `grant` rule has no kinds, or whose rule has kinds that include all of the grant's (and the grant then names at least one kind); a grant for every kind needs a rule without kinds. API tokens' scopes stay path-only.
- Roles hold their own rules and are assigned to users and groups; direct grants sit beside them. Admin is a flag on the user, not a role.
- A user with `grant` may add or remove grants on patterns provably inside theirs (the same pattern, or inside `prefix/**`), and not where `grant` is denied to them on the pattern's fixed part.
- The arch index, faces and arch details are readable by every signed-in user, since every map is drawn with them.
- `single_user = true` keeps the old behaviour for one person on a trusted machine: requests without a session act as the first administrator.
- OIDC: providers are `[[oidc]]` entries in the config; the authorization-code flow with PKCE, `state` (also in a `SameSite=Lax` cookie, so the callback only works in the browser that started it) and `nonce`. An account at a provider is its issuer and subject in `oidc_identity`, linked to one user: from the account menu, by finishing an invitation with the provider, or on the first sign-in by verified e-mail or by creating a user when the provider's `first_sign_in` says so. The callback redirects to the client with the result in the fragment.
- GitHub: GitHub's sign-in for apps is plain OAuth 2.0. It issues no ID token and has no discovery document (its OIDC is only for GitHub Actions' job tokens), so it is a provider kind of its own: `kind = "github"` on an `[[oidc]]` entry, with `url` for GitHub Enterprise Server instead of `issuer` (its API is then at `<url>/api/v3`). It differs from OIDC only in how the callback learns who signed in:
  1. The browser goes to `<url>/login/oauth/authorize` with `client_id`, `redirect_uri`, `state`, PKCE, `allow_signup=false` and the scopes `read:user user:email`; the state cookie and callback are as for OIDC.
  2. The code is traded at `<url>/login/oauth/access_token` (the client secret in the form, `Accept: application/json`; GitHub answers errors with 200 OK and an `error` field) for an access token.
  3. `GET /user` gives the numeric `id` (stable; the subject), `login` (for `preferred_username`) and `name`; `GET /user/emails` the addresses and whether each is verified: the primary one if verified, else any verified one, counts for `first_sign_in = "email"`. Without that permission only the public address is known, unverified.

  Instead of a signed ID token, the proof is that Crossfire Creator asked GitHub's API itself, over HTTPS, with a token only it holds. Accounts are stored in `oidc_identity` with the issuer `https://github.com` (or the Enterprise URL) and the user id as the subject, so linking, invitations, `first_sign_in`, never losing the last way to sign in, the admin screens and the audit log work as for OIDC. Tests: a fake GitHub Enterprise Server in the server tests and under `/gh` in `web/e2e/fake-oidc.mjs`.

- API tokens: `cfc_` and 32 random bytes in hex, sent as `Authorization: Bearer`; only the SHA-256 is stored, in `api_token`, with a name, an optional expiry, the last use (written at most once a minute) and the scope: a list of path patterns, each with the permissions the token may use there (not `grant`). A request with a token acts for its user, with `Access` limited to what the scope also allows, so a token never outlives its user's rights; an administrator's token is limited by its scope the same way. Token requests have no session: they are refused on administration (`is_admin` is false for them), on account changes (passkeys, passwords, linked accounts, which need a session or a recent sign-in) and on token management, and they need no CSRF token since no cookie is involved. A wrong `Authorization` header is refused even when a session cookie comes with it. Making a token needs a recent sign-in, since it outlives the session; revoking needs only the session. Users make and revoke their own in the account menu; administrators see how many each user has and can revoke them all. Disabled users' tokens stop working. Profiles do not exist yet (milestone 7); a sync token is a token with `read` on the profile's paths.
- Not yet: TOTP, admin-visible session lists, and trusting `X-Forwarded-For` for per-address sign-in limits (the limit is per user name for now).

## Review and approval

A map reaches git only through a review request; one approval from someone other than the author makes Crossfire Creator commit the copy to the repository and remove the copy. A request may hold several copies (a new map with the `.arc` and `.png` files it needs, even across repositories): they are reviewed together, file by file, and committed together, one commit per repository. Until it is approved, the author can add copies to it and take files out. When a later repository's commit fails, the earlier ones stay, and “Commit again” commits the rest.

### Request lifecycle

- **Draft** → the author is still working in their private copy.
- **Submitted** → reviewers for the path are notified (those whose grants let them review all its files). The request shows the copy's current version; if the author saves again, the request follows and any pending review starts over.
- **Changes requested** → back to the author, who revises and resubmits.
- **Approved** → one reviewer with `review` on the path approves the version they looked at (a save in between makes the approval fail). The author can never approve their own request. The copy is locked from then on. Crossfire Creator immediately commits to the checked-out branch, and pushes if that is enabled.
- **Committed** → the commit is made; the request records the commit hash, and the private copy is deleted (see After the commit).
- **Rejected / Withdrawn** → closed without a commit; the private copy stays until its owner discards it.

The drawing below shows these states and transitions. A request can carry several files (e.g. a new map plus the `.arc` and `.png` files it needs, even across repositories), committed together: one commit per repository.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Draft
    Draft --> Submitted: submit
    Submitted --> Approved: 1 approval
    Approved --> Committed: commit
    Submitted --> ChangesRequested: request changes
    ChangesRequested --> Submitted: resubmit
    Submitted --> Closed: reject or withdraw
    ChangesRequested --> Closed: reject or withdraw
    ChangesRequested: Changes requested
    Closed: Rejected or withdrawn
    Committed: Committed
    note right of Committed
        new commit in git,
        private copy removed
    end note
    Committed --> [*]
    Closed --> [*]
```

A request can also be rejected or withdrawn while Submitted. If the commit cannot be applied because the file changed in git since the copy's origin, the request returns to Changes requested with an “update your copy” note.

### What the reviewer sees

- **Provenance header:** “Alice's copy → `maps/scorn/kar/basement`. Started from commit **`abc1234`** (2026-10-02, “fix exits”); the branch now has **3 newer commits** to this file.” Every link opens that exact commit. New files say “new file, no origin”.
- **Stale-origin warning:** if the file changed in git since the origin, the diff is three-way (origin → copy vs origin → branch head), and approval is blocked until the author merges the newer commits into the copy (one click in the editor).
- **Visual diff:** origin and copy rendered side by side or as an overlay, changed tiles highlighted (added, removed, changed objects), with a list of changes grouped by tile; clicking one jumps both views.
- **Header diff:** changed map attributes (`name`, `difficulty`, `region`, `reset_timeout`, exits) in a table.
- **Text diff:** the raw file diff, always available.
- **Validation report:** errors block approval (parse failure, unknown arch); warnings are shown (exit to a missing map, unreachable area, monster level far above `difficulty`).
- **Threaded comments** anchored to a tile (x, y), an object, or a text line; resolved/unresolved state; in-app notifications, and e-mail (through `[mail]`'s SMTP server) of those still unread after a couple of minutes, one e-mail per user, only to an address an admin set or a provider verified. Announcements from admins (e-mailed only if they ask for it) and news of changes to Crossfire Creator (never e-mailed) are notifications to every user.
- **Try it:** one click adds the request to the reviewer's own sync profile so they can walk the map on their test server.

### Arch impact check

Whenever a request changes an `.arc`, `.face` or `.trs` file, the review page lists everything that uses the affected archetypes, so the reviewer can judge the blast radius before approving.

- **What counts as affected:** `Object`s that are removed or renamed, and `Object`s whose attributes changed (each with the list of changed attributes, e.g. `face`, `type`, `move_block`, `level`). Multi-part arches count as changed when any `More` part changes.
- **Where uses are found:** every map the game server uses, not only the files Crossfire Creator edits. That is the maps at the branch head, plus any extra map sources an admin registers as read-only scan sources (for example a server's overlay maps under `localdir/maps`, or another map repository). Also every open private copy (counted, not named, for copies the reviewer cannot see), treasure lists, `other_arch` references in other arches, `artifacts` and `formulae`.
- **The list:** one row per using file with the affected arch names, the number of uses, and for maps the tiles (x, y). Rows are grouped as **breaks** (uses a removed or renamed arch) or **changes behaviour** (uses a changed arch), sortable and filterable by region. Each map row opens a render with the affected tiles highlighted.
- **Gate:** a request with _breaks_ rows cannot be approved unless the same request also contains updated versions of those files, or the reviewer explicitly confirms with a reason, which goes into the commit message.
- **Incremental scan:** the scan runs in batches and the reviewer sees results as they arrive. It stops after the first batch of impacted files (e.g. 50) or a few seconds of scanning, whichever comes first, and shows “50 impacted files so far, 1,240 of 4,930 maps scanned — Show more”. It continues from where it stopped only when the reviewer clicks **Show more** (or **Scan all**). The scan position is saved with the request, so it resumes after a reload, and starts over if the request's arch files change. Each scan has an id: a page that already has the first rows of a scan names it and how many rows it has, and gets only the new ones. API responses are gzip or brotli compressed when the client asks (1.2 MB of impact rows for `grass` on the real maps become 150–190 kB).
- **Speed where possible:** for the configured repositories and copies the server keeps a reverse index _arch name → (file, tiles)_, rebuilt from each new commit and copy save, so those parts answer almost at once. Extra scan sources are read file by file, which is where the incremental scan matters most.
- The same check is shown before a direct commit by users with `commit` on `arch/**`.
- **Done so far:** everything above but the reverse index: `git grep` finds the files that mention an affected name, so only those are read and parsed.

### Other kinds

Review is mandatory for `map` files. For `arch`, `treasure`, `image` and `text` files it is configurable per path pattern: required, or optional for users with `commit` on the path, who can then commit their copy directly. A direct commit also removes the copy. The optional patterns are a list administrators keep; a file is a map (so review stays required) when its copy or its version in git parses as one. A direct commit is a request its author approves at once, after the same checks as an approval, so it is listed and linked like any other, and its commit message says it was not reviewed.

## Sync to a user's own server

A small agent, `cfsync`, runs beside the user's Crossfire server, keeps an outbound connection to Crossfire Creator, and on every relevant change downloads only the changed files and swaps them in atomically.

### Sync profiles

A user defines one or more profiles in the web app. A profile is:

- **Base:** the configured branch heads (following git as it moves), or a pinned commit or tag per repository.
- **Overlays:** an ordered list of the user's private copies and/or open review requests. Each overlay is placed at its path, replacing the file from git there; new maps appear at their own path.
- **Filter:** which trees to include (`maps/**`, `arch/**`, selected `lib/**` files) — limited to what the user can `read`.
- **Destinations:** where each tree lands on the server host, defaulting to Crossfire's layout: `maps/` → `<datadir>/maps`, `arch/` → `<datadir>` as unpacked `.arc`/`.face`/`.trs`/`.png` files, `lib/config/*` → `<confdir>`, `lib/help` → `<datadir>/help`.

The server materialises each profile as a _manifest_ — a list of (path, SHA-256, size) — with a generation number that increases whenever any input changes (a save to an overlay copy, new commits fetched from git, a copy removed after its commit).

### Protocol

1. The agent authenticates with a profile-scoped, read-only API token and opens a WebSocket to `/api/v1/sync/{profile}/watch` (falling back to long-poll).
2. On connect, and whenever the server pushes `generation N`, the agent asks for `GET /api/v1/sync/{profile}/delta?since=<last generation>`. The reply lists added, changed (new hash), moved and deleted paths. If the server no longer has that delta, it returns the full manifest and the agent diffs locally.
3. The agent requests only hashes it does not already have in its local content-addressed cache, using `POST /api/v1/blobs/batch` (one zstd-compressed stream) or parallel `GET /api/v1/blobs/{sha256}` (immutable, cacheable by any proxy).
4. It verifies each hash, writes files to a staging directory on the same filesystem, then renames them into place (`rename(2)` on Unix, `MoveFileExW` with replace on Windows). Deletes happen last.
5. It records the new generation and per-file hashes in a local state file, runs post-sync hooks, and reports status (generation, time, errors) back so the web app shows “your server is in sync”.

### As built

- Files are named by their git blob id (SHA-1, or SHA-256 in a SHA-256 repository), not a separate SHA-256: git's files need no hashing, and a copy's bytes get the id git would give them, so the same content has the same id wherever it comes from. The agent checks each file by hashing it as git does.
- There is no delta: the agent compares the whole manifest with its state file, which is quick for the thousands of files in the maps. The watch is a long poll (`/watch?since=N`, up to a minute), woken at once by a save to a copy and by git within seconds; batches are gzip-compressed (by the server's compression, which `cfsync` asks for), not zstd.
- Export is a `.tar.gz`, not `.tar.zst`: every `tar` opens it, Windows' own included, and it needs no C library on the server. The whole of the maps and arches (about 20,000 files) is about 37 MB and takes seconds.
- The arches are synced as files to `<datadir>/arch`; collecting them into Crossfire's `archetypes` is a hook's job.

### Efficiency

- A typical edit moves one map file of a few kilobytes; nothing else is transferred.
- Identical content is never downloaded twice: switching between a copy and official, or reverting, is served from the local cache with zero network transfer.
- Map and arch text compresses well with zstd, so even a first full sync of all maps and arches is a single compressed stream.
- Notifications are pushed, so changes typically land within a second or two of saving, with no polling load on the server.

### Safety

- The agent only ever touches files it manages (listed in its state file). An unmanaged file at a target path is left alone and reported as a conflict.
- If a managed file was edited locally since the last sync (hash mismatch), the agent keeps it as `<file>.local-<timestamp>` before overwriting and reports it.
- Paths are validated: no `..`, no absolute paths, nothing outside the configured destination roots.

### Hooks and server integration

- Configurable commands run after a sync, with the changed paths in an environment variable and a file, e.g. rebuild collected archetype files and restart the server when `arch/**` changed, or nothing when only maps changed. Crossfire loads a map from disk when it is next entered; resetting a map that is already loaded is up to the user testing, e.g. with the DM reset command.
- Hooks are filtered by path pattern, so an operator can restart only when needed.

### Platforms and packaging

- One static binary per target, built in CI with `rustls` (no OpenSSL dependency): Linux x86\_64/aarch64 (musl), FreeBSD, OpenBSD, NetBSD, macOS (universal), Windows x86\_64.
- Runs as `cfsync watch` (service) or `cfsync once` (cron / Task Scheduler). Ships unit/service files for systemd, BSD `rc.d`, launchd, and a Windows service mode.
- Setup is one command: `cfsync init --server https://creator.example.org --token … --datadir /usr/share/crossfire --confdir /etc/crossfire`.

## Web client

The client is a Vite-built TypeScript single-page app whose editors work on lossless TypeScript models of each format in the browser and save whole-file versions to the server.

### Stack

- **Build:** Vite with `@sveltejs/vite-plugin-svelte`, TypeScript in strict mode. This matches crossfire-web-client's toolchain, so the two projects share conventions (Svelte 5 runes, `svelte-check`, Prettier with `prettier-plugin-svelte`).
- **UI:** Svelte 5 components, with shared state in rune-based stores (`*.svelte.ts`). A small typed router on the History API picks the screen. A thin caching layer wraps the generated API client and applies live updates from the WebSocket.
- **Text editing:** CodeMirror 6 with Lezer grammars for map/arch syntax, attribute autocompletion from the arch index, inline validation markers, and its merge view for diffs.
- **Map rendering:** a Canvas2D tile renderer drawn at device-pixel resolution, based on crossfire-web-client's map view (see below). Face images load from the server per commit and are decoded once into `ImageBitmap`s.
- **Tests:** Vitest for units, `svelte-check` for types, Playwright for end-to-end flows.

### Screens

| Screen          | Purpose                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser         | Tree of files from git and the user's private copies, search by path, map name, region or arch name; badges for open reviews                                              |
| Map editor      | Visual editing (below) with a synced text pane                                                                                                                            |
| Arch editor     | List of `Object`s in a `.arc` file; form view of attributes with types and help; image/animation preview; text view                                                       |
| Face editor     | Faces of a `.face` file with their images and magic map settings; animations with their frames                                                                            |
| Treasure editor | Lists of a `.trs` file as trees of entries, with arch picker, face previews and chances as shares                                                                         |
| Dialogue editor | Rules of an NPC's `.msg` dialogue as cards (match, conditions, replies, effects), linked to the quests they use                                                           |
| Quest editor    | Quests of a `.quests` file with their steps in order, and what refers to each step                                                                                        |
| Scene editor    | A CFAnim scene's settings and a timeline per actor                                                                                                                        |
| Licence form    | An image's `.LICENSE` next to the image, with the licence chosen from a list                                                                                              |
| Text editor     | CodeMirror for `lib/**`, `regions.reg`, Python and Perl scripts, and the text view of every other kind                                                                    |
| History         | Git history per file (commit, author, date, message); diff any two commits; “start a copy from this version”. For a private copy: its versions, origin and “make current” |
| Reviews         | Inbox (mine / to review), request page as described in Review and approval                                                                                                |
| Sync            | Profiles, overlays, connected agents and their status                                                                                                                     |
| Admin           | Users, groups, roles, grants, effective-permission checker, audit log                                                                                                     |

### Map editor

The map editor's tools, and the editor-only objects it adds (tile groups and prefabs), are described in the next section, Map editor.

### Reusing crossfire-web-client's map view

crossfire-web-client (`../crossfire-web-client`) is already a Svelte 5 + Vite + TypeScript app that draws Crossfire maps on a canvas, so the editor's map view starts from a copy of its drawing code rather than a new renderer.

| From crossfire-web-client                                                                                                                  | Reuse in Crossfire Creator                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GameMap.svelte` drawing loop: per-layer tile drawing, multi-tile (big) faces, device-pixel-ratio canvas, `requestAnimationFrame` batching | Copy and adapt as the editor's `MapCanvas.svelte`                                                                                            |
| `drawsmooth()` (port of the GTK client's smoothing)                                                                                        | Copy as is, so edge smoothing looks like in game                                                                                             |
| `image.ts` face cache, PNG decoding to `ImageBitmap`, smooth-face lookup                                                                   | Copy the cache and decoding; replace the protocol-fed loading with HTTP fetches by face name                                                 |
| `mapdata.ts` map cells and layers                                                                                                          | Not reused directly: it is fed by the server's `map2` protocol. Crossfire Creator builds the same cell/layer structure from the parsed map file instead |
| Fog of war, darkness, magic map, player position                                                                                           | Left out at first; darkness could later become an optional “preview lighting” overlay                                                        |

The adapter's main job is what the game server does before sending a map: turning each object on a tile into a face and a layer (from the arch's `map_layer` and visibility rules) and resolving multi-part arches. That logic lives in the client, next to the drawing code.

Once both projects use the drawing code, it can move into a small shared package (e.g. `crossfire-map-render`) that both depend on. crossfire-web-client is GPL-2.0, so Crossfire Creator needs a GPL-compatible licence to copy its code.

### Accessibility and performance

- Everything can be done from the keyboard, and efficiently, not just possibly: a pointer is never required, and the keyboard path is not much longer than the pointer one. In practice:
  - every tool, mode and common command has a shortcut (configurable, with no clashes with the browser's own), shown in its tooltip and menu entry, and listed in a shortcut overview opened with `?`;
  - a command palette (Ctrl+K) finds any command, file, arch, group or prefab by typing;
  - the map has a tile cursor moved with the arrow keys (Shift extends the selection, a modifier moves by a screen or to the edge), and every pointer action on tiles (paint, erase, fill, pick, select, move, open an exit, inspect) works at the cursor;
  - Tab and Shift+Tab move between the file panel, the map, the tool panel and the inspector in a predictable order, and each panel has a shortcut to jump to it; focus is always visible;
  - lists, trees and tables (files, tile objects, inventories, arches, palettes, versions, users) move with the arrow keys, Home/End and type-to-find, and act with Enter, Delete and the context-menu key;
  - dialogs open with focus on their first field, Enter does the main action, Escape cancels and focus goes back where it was;
  - drag and drop always has a keyboard equivalent (cut and paste, move up and down, or a "move to" command);
  - screen-reader labels for panels, the map and the tile cursor's contents.
- The mouse alone is enough too, apart from typing text: every command that has a shortcut can also be reached with the pointer (a button, a menu entry, a context menu or the Commands palette), and no common task needs a key held while clicking or a switch between mouse and keyboard halfway through. Modifier clicks (Shift to add, Ctrl to take away, Alt to pick) are quicker ways to do what a button or menu also does. Shortcuts still work after a click on a button, for those who do mix the two.
- Large maps (e.g. 100 × 100 world tiles with tens of thousands of objects) render with viewport culling: the canvas covers only the view and draws only the tiles in it. Parsing the largest map in crossfire-maps (150 × 140 tiles, 32,000 objects) takes about 0.1 s, so it stays on the main thread; a Web Worker can take it over if that grows.

## Map editor

The map editor works on the parsed map in the browser and adds its own editor objects — shape groups, random groups, prefabs, content types and examples — that exist only in Crossfire Creator and never appear in the map files they help produce.

### Editor objects

Editor objects are definitions stored in Crossfire Creator's database, not in git. Each has an owner and is either **private** (only the owner sees it) or **shared** (everyone with access to the map editor can use it). The owner and admins can change a shared object; anyone else can make their own copy and change that. Changing a group never changes maps already drawn with it.

**Shape groups (auto-join)** know which piece to use depending on which neighbours belong to the same group, so drawing a big square gives straight pieces on the sides and the right corner pieces, and crossing lines give T pieces and four-way crossings.

- A shape group has 16 slots, one for every combination of joined sides (north, east, south, west): single, four ends, horizontal, vertical, four corners, four T pieces and the crossing. The drawing below shows them. An optional _interior_ slot is used for the inside of filled shapes. It holds either an arch or a content type, which is then filled by content-type fill (below).
- Each slot holds one arch, or a random group (below) for variation, e.g. three cracked versions of the same wall piece.
- When a tile of the group is drawn or erased, the editor recomputes that tile and its four neighbours, so pieces always join up. Tiles of other groups are left alone.
- A tile counts as “joined” if its neighbour holds any arch from the group's slots. A group can also list extra arches that count as joined, e.g. doors in a wall.
- Missing slots fall back to the nearest available piece, and the editor warns about which slots are empty.
- Crossfire Creator can seed shared shape groups from Crossfire's existing wall families (e.g. `wall_*`, `awall_*`, `dwall_*`, `swall_*`, whose names already encode the join shape) and lets users fix any that are wrong.

Lines show the sides that join a neighbour from the same group (north is up).

| single | end N | end E | end S | end W | vertical | horizontal | crossing |
| :----: | :---: | :---: | :---: | :---: | :------: | :--------: | :------: |
|   ■    |   ╹   |   ╺   |   ╻   |   ╸   |    ┃     |     ━      |    ╋     |

| corner NE | corner SE | corner SW | corner NW | T, no W | T, no N | T, no E | T, no S |
| :-------: | :-------: | :-------: | :-------: | :-----: | :-----: | :-----: | :-----: |
|     ┗     |     ┏     |     ┓     |     ┛     |    ┣    |    ┳    |    ┫    |    ┻    |

A rectangle drawn with a shape group uses the four corners and the two straight pieces; crossing lines add the T pieces and the crossing.

**Random groups (weighted)** pick an arch at random each time a tile is placed.

- Entries are arches with a weight. Adding the same arch twice doubles its chance; alternatively, the user types a percentage per entry. The editor always shows the resulting percentages, which sum to 100.
- Used by the brush, flood fill and rectangle fill, and inside shape-group slots.
- Results are reproducible within a stroke (a seeded generator), and **Re-roll** redraws the last fill with a new seed.

**Prefabs** are multi-tile stamps saved from a selection (e.g. a shop counter, a fountain, a guard post), with all layers and inventories. They are placed like a single object and can be rotated or mirrored if their arches allow it.

**Palettes** are named collections of arches, groups and prefabs. The pickmaps in `crossfire-maps/editor/pickmaps` (walls, floors, monsters, treasure, …) are imported as shared palettes.

### Group-aware fills

- **Flood fill with a random group:** clicking fills the contiguous area of the same floor arch (or of any arch from one group) with arches picked from a random group.
- **Select a group region:** a magic-wand mode selects a contiguous area of tiles that all hold arches from the same group, whichever piece each tile currently has.
- **Fill a region with a shape group:** the selected region is re-tiled with a shape group. Each tile gets the piece that matches which of its neighbours are inside the region. This turns a roughly drawn wall into a correctly joined one, or swaps one wall style for another (stone to brick) in one step.

### Content-type fill (HSWFC)

Instead of choosing arches, the user paints _what kind of content_ an area should hold, and the editor fills it using [Hierarchical Semantic Wave Function Collapse](https://dl.acm.org/doi/10.1145/3582437.3587209) (HSWFC). The rules for which arches may sit next to each other are learned from example content that users have labelled with content types.

**Content types** are editor objects, private or shared like the others, and form a hierarchy.

- A type can have sub-types, e.g. `floor` → `wood floor`, `stone floor`, `marble floor`. Painting `floor` lets the solver pick a sub-type; painting `stone floor` fixes it.
- Each type says which map layers it fills, e.g. only the floor layer, or floor plus floor decorations. Other layers are left alone.
- A shape group's interior slot can hold a content type instead of an arch, so the inside of a drawn shape is painted with that type and generated. The interior is used when a filled rectangle is drawn with the group: tiles whose four neighbours are all in the rectangle get the interior, the rest get wall pieces.

**Examples** teach the rules.

- An example is a small region of tiles where each tile is labelled with a content type on an overlay. It can be cut from any map the user can read (in git or in their own copy) or drawn in a scratch map. It is stored as a snapshot in the database, so later changes to the source map do not change it.
- From all examples of a type, Crossfire Creator learns which tile may sit next to which in each of the four directions, and how often, which gives the weights. A tile here is the stack of arches on the type's layers.
- Neighbours outside the labelled area count too, so an example can say that wood floor may border walls.
- A shape group or random group can stand for a tile in an example, so “a wall” means any piece of that group and the rule does not have to be repeated for every wall piece.

**Painting and generating**

1. The user paints content types on a semantic overlay with the usual tools: brush, rectangle, flood fill, or the interior slot of a shape group.
2. **Generate** runs HSWFC over the painted cells. Each cell starts with every tile its type and sub-types allow. The cell with the fewest options is collapsed first, picking by weight. A cell painted with a higher-level type is first collapsed to a sub-type and then to a tile. Each choice is propagated to the neighbours through the learned rules.
3. Tiles already on the map around and inside the area are fixed constraints, and tiles the user has locked are never changed.
4. If the solver reaches a contradiction it backtracks a limited number of steps, then restarts with a new seed. If it still fails, it stops and marks the cells it could not fill, together with the rule that blocked them.
5. The result is one undo step. **Re-roll** runs again with a new seed. The overlay stays until cleared, so the user can adjust examples and generate again.

**Example: a house.**

- The user draws the house with a wall shape group whose interior slot holds the content type `floor`. Inner walls split the house into rooms.
- Two shared examples exist: a patch of wood floor surrounded by walls, and a patch of stone floor surrounded by walls. From them Crossfire Creator learns that wood floor may only border walls or wood floor, and the same for stone floor.
- On Generate, the first floor tile chosen in a room decides its kind, and propagation forces the rest of that room to match, since no other floor may border it. Rooms are separated by walls, so one room can become wood and the next stone.
- A random group only picks each tile on its own; HSWFC also keeps neighbouring tiles consistent, which is what keeps one room to one kind of floor.

**Implementation**

- The solver is TypeScript (`web/src/lib/wfc.ts`), run in a Web Worker so the editor stays responsive. Like the editor's format models, it lives in the browser. Domains are bitsets, propagation is arc consistency, and a failed run backs up at most 64 choices before it restarts with a new seed (five seeds in all).
- A tile is written as a key: the floor arches for types that fill the floor, floor and objects for types that fill every layer, and for cells outside the painted area the objects on them (so a wall is the same wall whatever floor is under it), or the floor when there is nothing on it. Arches in a random or shape group are written as the group.
- A tile with no observation in some direction, and a neighbour never seen in an example, constrain nothing, so a few examples go a long way; rules come from what the examples did show.
- Rules are learned from all examples when Generate is pressed; that takes milliseconds, so they are not cached.
- Results are reproducible: the same rules, painted area and seed give the same tiles.
- The overlay is editor data kept with the copy. It is never written to the map file and goes away with the copy after the commit.
- Multi-part arches (bigger than one tile) are left out of generation in the first version; they can be placed by hand and then act as fixed constraints.

### Feature list

| Area             | Features                                                                                                                                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Viewing          | Zoom and pan; grid toggle; per-layer visibility (floor, floor objects, items, monsters, walls, effects); show tiled neighbour maps at the edges; minimap; tile coordinates and tile contents in a status bar; several maps open in tabs                         |
| Selection        | Rectangle select; magic wand by same arch, same group, or same object type, contiguous or whole map; add/subtract with modifier keys; select all of an arch or type; select objects inside inventories                                                          |
| Drawing          | Pencil and brush with size; line; rectangle and filled rectangle; flood fill; all of these with a single arch, a random group or a shape group; eraser for top object, one layer, or everything on a tile; eyedropper                                           |
| Editing          | Cut, copy and paste within and between maps; move and duplicate selections; mirror and rotate selections, with shape groups re-joined after the change; replace arch A with B in the selection or the whole map; bulk-edit an attribute on all selected objects |
| Objects          | Inspector with attribute form from the type schema; raw attribute view; inventory editing by drag and drop into containers and monsters; saved object presets (an arch with changed attributes) in palettes                                                     |
| Exits and wiring | Create two-way exit pairs across maps; follow an exit into the target map; show `connected` numbers and the buttons, gates and levers that share them; warn on dangling connections and missing exit targets                                                    |
| Map properties   | Header attributes; resize and shift the map with crop or extend; tiling neighbours; region; difficulty with a hint from the monsters on the map                                                                                                                 |
| Palettes         | Arch browser by category with search, previews and multi-part footprints; recently used; favourites; shared and private palettes, groups and prefabs                                                                                                            |
| Generation       | Paint content types on a semantic overlay; label example regions; Generate with HSWFC; lock tiles; re-roll with a new seed; show the learned rules for a type and the cells a failed run could not fill                                                         |
| Checking         | Inline validation markers; unreachable areas; blocked exits; monsters far above the map's difficulty; diff overlay against the copy's origin commit                                                                                                             |
| Workflow         | Unlimited undo and redo with a history panel; autosave to IndexedDB; configurable keyboard shortcuts; “Save version” with a message; one click to push the copy to your test server via sync                                                                    |
| Read-only        | Files the user can only read open read-only, with a prominent “Edit (start a private copy)” button                                                                                                                                                              |

## HTTP API

The API is JSON over HTTPS under `/api/v1`, described by a generated OpenAPI document; file bodies travel as raw bytes, and every write checks permissions and the parent version.

| Area           | Method and path                                                                                                                                        | Notes                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Auth           | `POST /auth/login`, `POST /auth/logout`, `POST /auth/oidc/{provider}`, `GET /auth/oidc/{provider}/callback`                                            | Session cookie (`HttpOnly`, `SameSite=Strict`) + CSRF token                                                                                      |
|                | `GET/POST /me/identities`, `DELETE /me/identities/{id}`                                                                                                | Accounts at OIDC providers linked to the user; linking and unlinking need a recent sign-in                                                       |
|                | `POST /auth/passkey/options`, `POST /auth/passkey/login`                                                                                               | WebAuthn challenge, then the signed assertion; same session cookie as a password sign-in                                                         |
|                | `GET /me/passkeys`, `POST /me/passkeys/options`, `POST /me/passkeys`, `PATCH/DELETE /me/passkeys/{id}`                                                 | List, register (challenge then attestation), rename, remove; registering and removing need a recent sign-in                                      |
|                | `POST /auth/setup/passkey/options`, `POST /auth/setup/passkey`, `POST /auth/confirm`                                                                   | Finish an invitation with a passkey; confirm the password to make a session recent again                                                         |
| Files (git)    | `GET /files?prefix=&kind=&q=`                                                                                                                          | List/search files at the branch head, filtered by `read`                                                                                         |
|                | `GET /files/{path}`                                                                                                                                    | Metadata, latest commit, open copies and reviews for the path                                                                                    |
|                | `GET /files/{path}/history`                                                                                                                            | Commits that changed the file                                                                                                                    |
|                | `GET /files/{path}/content?commit=`                                                                                                                    | Raw bytes at a commit (default: branch head); `ETag` = git blob id                                                                               |
|                | `GET /files/{path}/diff?from=&to=`                                                                                                                     | Text diff and, for maps/arches, structural diff between commits                                                                                  |
| Copies         | `POST /copies`                                                                                                                                         | Body: `path`, `commit` (a git commit of that file) or `new: true`; needs `edit`                                                                  |
|                | `GET /copies?mine=true`, `GET /copies/{id}`, `DELETE /copies/{id}`                                                                                     | List, inspect, discard                                                                                                                           |
|                | `GET /copies/{id}/versions`, `GET /copies/{id}/versions/{n}/content`                                                                                   | Copy history and bytes                                                                                                                           |
|                | `POST /copies/{id}/versions`                                                                                                                           | Save; header `If-Match: <current version>`; `409` if stale                                                                                       |
|                | `PUT /copies/{id}/current`                                                                                                                             | Body: `version`; make an older copy version current                                                                                              |
|                | `POST /copies/{id}/rebase`                                                                                                                             | Merge newer git commits into the copy                                                                                                            |
|                | `POST /requests` with `direct: true`                                                                                                                   | Direct commit without review, where allowed and the caller has `commit`; kept as a committed request                                             |
| Reviews        | `POST /reviews`, `GET /reviews?state=&mine=`                                                                                                           | Create from one or more copies / list                                                                                                            |
|                | `GET/PATCH /reviews/{id}`                                                                                                                              | Submit, withdraw, request changes, reject, approve (approve commits, and pushes if enabled)                                                      |
|                | `POST /reviews/{id}/comments`                                                                                                                          | Anchored to tile, object or line                                                                                                                 |
| Admin          | `/users`, `/groups`, `/grants`, `/tokens`, `/repositories`                                                                                             | CRUD; `GET /permissions/effective?user=&path=`; `POST /repositories/{id}/fetch`                                                                  |
| Webhooks       | `POST /hooks/git/{repository}`                                                                                                                         | Push notification from GitHub/GitLab, verified by shared secret; triggers a fetch                                                                |
| Audit          | `GET /events?path=&actor=&since=`                                                                                                                      | Audit log and activity feed                                                                                                                      |
| Sync           | `/sync/profiles` (CRUD), `GET /sync/{profile}/manifest`, `GET /sync/{profile}/delta?since=`, `WS /sync/{profile}/watch`, `POST /sync/{profile}/status` | Used by `cfsync` and the Sync screen                                                                                                             |
| Blobs          | `GET /blobs/{sha256}`, `POST /blobs/batch`                                                                                                             | Only content reachable from something the caller may read                                                                                        |
| Render         | `GET /render/atlas/{commit}`, `GET /render/map/{path}.png?commit=`                                                                                     | Sprite atlas and server-side map thumbnails                                                                                                      |
| Live           | `WS /events/watch`                                                                                                                                     | Pushes file, copy, review and sync events to the web client                                                                                      |
| Impact         | `GET /reviews/{id}/impact`?cursor=, `GET /arches/{name}/usage`                                                                                         | Next batch of the arch impact list (breaks / changes behaviour) plus scan progress and a cursor to continue; uses of one arch                    |
| Editor objects | `GET /editor-objects?kind=&mine=&shared=`, `POST /editor-objects`, `PUT/DELETE /editor-objects/{id}`, `POST /editor-objects/{id}/copy`                 | Shape groups, random groups, prefabs, palettes, content types and examples; share or unshare via the shared flag; only owner or admin may change |

## Security, operations and testing

The server treats every uploaded file as untrusted text, enforces permissions server-side on every request, and is operated as one binary with a SQLite file and a blob directory to back up.

### Security

- Authorisation is checked in the server for every read and write, including blob downloads and sync deltas; the client only hides what it cannot do.
- Passwords hashed with `argon2id`; login rate limiting; optional TOTP; sessions expire and can be revoked by admins.
- Passkeys via WebAuthn (`webauthn-rs`): the relying party ID and origin come from configuration (`public_url`), so passkeys only work over HTTPS (or `localhost`) and break if the site's domain changes. Challenges are single-use and expire after a few minutes; the server stores only the public key, credential id, sign count and a user-chosen name, and rejects a sign count that goes backwards (for authenticators that keep one). Passkey sign-ins and failures share the login rate limit and go to the audit log.
- API tokens are random 256-bit values stored hashed, scoped to permissions and profiles, shown once.
- Paths are normalised and validated on input (no `..`, no absolute paths, allowed characters only) both in the server and in `cfsync`.
- Map Python scripts and `lib` files are stored and synced but never executed by Crossfire Creator.
- Upload limits per kind (e.g. 2 MB for text, 1 MB per PNG) and per-user storage quotas for workspaces.
- Behind a reverse proxy, the client address is taken from `X-Forwarded-For` only when the proxy is trusted by configuration.
- Git push credentials (deploy keys or tokens) are stored encrypted, needed only for repositories with push enabled, used only by the push step, and scoped to the configured repositories. Webhooks are verified with a shared secret.

### Operations

- Configuration in one TOML file: listen address, database URL, blob store, OIDC providers, review rules per path, quotas.
- Backups: SQLite online backup + copy of the blob directory (blobs are immutable, so incremental copies are safe).
- Migrations with `sqlx migrate`, run on start-up.
- Metrics in Prometheus format at `/metrics` (requests, saves, git fetches; later reviews, connected agents and sync lag) and structured logs via `tracing`. `/metrics` needs an API token for metrics (an administrator makes one; it may only `GET /metrics`, and works only while its user is an enabled administrator; a session does not open it), except without accounts (`single_user`), where it is open; `metrics = false` turns them off.
- Garbage collection removes blobs no longer referenced by any version, only after a grace period.

### Testing

- `cf-formats`: round-trip tests over the whole `crossfire-maps` and `crossfire-arch` trees (parse → serialise must be byte-identical), plus property tests for diff/merge.
- Server: integration tests against SQLite and PostgreSQL for versioning, conflicts, permission resolution and review merges.
- `cfsync`: tests for atomic replace, interrupted downloads, local-modification conflicts, path-traversal attempts, run on Linux, macOS and Windows in CI.
- Web: Vitest component tests and Playwright flows (copy from git → edit → submit → approve → committed → copy removed → synced).
- Git: commits against local test repositories with push on and off, including a remote that moves between commit and push, a conflicting upstream edit, a rejected push, and the commit trailers (Co-authored-by, Reviewed-by).

## Milestones

The work is ordered so each milestone is usable on its own, starting with a read-only browser over imported content. The editor comes first; users, review and sync come last.

1. **Formats and git mirror** — `cf-formats` parser/serialiser with byte-identical round-trip over both upstream trees; repository clones, fetch and per-file history; read-only browser with map rendering.
2. **Private copies** — start a copy from any git version, text editor, map editor (paint, inspect, undo), copy versions with “make current”, rebase onto newer commits.
3. **Polish** — editor objects (shape groups, random groups, prefabs, palettes) with sharing and group-aware fills, arch form editor with type schema, OIDC, export, metrics, performance work on large maps.
4. **Content-type fill** — content types, labelled examples, rule learning, the `cf-wfc` solver in a Web Worker, and shape-group interiors that hold a content type.
5. **Users and rights** — accounts, groups, roles, grants, effective-permission checker, audit log, per-file text access.
6. **Review and commit** — requests, visual/structural diff, comments, single approval, arch impact check, commit to the checked-out branch with optional push, copy clean-up.
7. **Sync** — profiles, manifest/delta API, `cfsync` for all platforms, hooks, status reporting.
