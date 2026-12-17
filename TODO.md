# TODO

What is left to do, from [DESIGN.md](DESIGN.md) and the code reviews.


## Code quality

- [ ] Share the "parse unless this is the text we just produced" logic
      (`lastEmitted`) between the map, arch, face, treasure, dialogue,
      quest, scene and licence editors.
- [ ] Add helpers for the `"x,y"` tile keys, which are built many
      times and parsed in many files (`contentfill.ts`
      already has a `tileKey` for something else).

## Accessibility

- [ ] One input device at a time (DESIGN.md): go through every screen
      and dialog and fix what needs both the mouse and the keyboard, such
      as a command with only a shortcut and no button or menu entry, or a
      task that can't be done without a mouse.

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

- [ ] `cfedit.example.toml` and the docs: document the fork sync
      workflow and its deploy keys (`SYNC_KEY_MAPS`, `SYNC_KEY_ARCH`).
- [ ] Add config files, and instructions, for running cfedit inside
      a podman container with systemd.

## Documentation

- [ ] There is no need for history lessons anywhere outside of git
      commit messages. The project hasn't been released yet so nobody is
      interested in what has changed along the way.

## Users and rights

- [ ] Kinds in grants (`map`, `arch`, `text`, …), as in DESIGN.md.
- [ ] Recommend on the login page to use passkeys. Add a link to [https://whatarepasskeys.info/?ref=passkeys.dev#credential-managers](https://whatarepasskeys.info/?ref=passkeys.dev#credential-managers)
      for users to get a passkeys implementation.
- [ ] Limit failed sign-ins per client address too (needs a trusted-proxy
      setting for `X-Forwarded-For`); the per-name limit lets anyone lock
      a known user out for 15 minutes.
- [ ] Metrics behind an API token.

## Map editor

- [ ] Workflow:
  - [ ] configurable shortcuts, with a Gridarta-like preset (numpad
        cursor, insert and delete);
  - [ ] recently opened maps and bookmarks;
  - [ ] export the map as a PNG, optionally with its neighbours.

## Review and commit

- [ ] The arch impact check's reverse index _arch → (file, tiles)_, if
      it gets slow. On the real repositories (December 2026) checking all
      1,933 files that mention `grass` took 3.5 s, and the first batch
      under a second.

## Sync

- [ ] Sync over a WebSocket, and a zstd-compressed batch, if the long poll
      and plain batches turn out too slow.

