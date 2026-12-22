# Development

## The object type schema

`web/src/lib/typeschema.json` lists the attributes of each Crossfire object type, with labels and descriptions, for the attribute form, and the range of each whole number whose field in the server is smaller than the number it reads, for the checks. It is generated from a crossfire-server checkout (its `doc/Developers/types` pages, `common/loader.l` and headers):

```bash
scripts/gen-type-schema.py ../crossfire-server > web/src/lib/typeschema.json
```

## Tests

```bash
cargo test --workspace
CF_MAPS_DIR=/path/to/crossfire-maps CF_ARCH_DIR=/path/to/crossfire-arch \
  cargo test --release -p cf-formats --test round_trip -- --nocapture
cd web && npm run check && npm test
CF_MAPS_DIR=/path/to/crossfire-maps CF_ARCH_DIR=/path/to/crossfire-arch npm test  # also round-trips every map, .trs, .msg and .quests file, scene and image licence, and runs the text editor's checks over both repositories
```

End-to-end tests run the real server and client in Chromium and Firefox with Playwright (`web/e2e/`). They build both, make small fixture repositories of maps and arches, and start two servers on them: one in single-user mode on port 8790 (`E2E_PORT` changes it), and one with accounts on the next port, at `localhost` (passkeys need a host name), with a fake OpenID Connect provider on the port after that (`web/e2e/fake-oidc.mjs`):

```bash
cd web
npx playwright install chromium firefox   # once
npm run e2e
```

The whole run takes a few minutes. While working, run only the specs your
changes can break, and leave the rest to CI, which always runs every spec:

```bash
npm run e2e:changed                     # the specs affected by your changes
npm run e2e:changed -- --list           # only say which, and why
npm run e2e:changed -- --project=chromium   # Playwright's own options too
```

It compares what differs from `origin/main` (unpushed commits and
uncommitted changes, new files included; `--base <ref>` picks another
starting point) with `web/e2e/affected.json`, which says what client
source files each spec runs. A spec runs when it changed itself or a
source file it runs changed. Everything runs when the change is one the
map cannot tell about: the server, the test set-up or the build, a client
file the map has not seen (a new one), or one no spec was seen running
(modules of data only, such as `icons.ts`). Documents and unit tests run
nothing.

The map is made by running every spec in Chromium with code coverage
(`web/e2e/test.ts`, which every spec imports `test` from), mapped back to
the source files through the build's source maps. Make it again now and
then, and after adding specs or moving code between files, and commit it:

```bash
npm run e2e:map
```

They cover tabs (the preview tab, keeping and closing tabs, a copy keeping its edits behind another tab and asking before it closes, an exit from a copy opening in a new tab, a tab brought to the front at a tile showing it, also after a reload), brushes bigger than one tile and the eraser's modes, with the mouse and with the keyboard, the map's keys after using the toolbar with the mouse, the map viewer (the tile list, pinning and dragging the pin, big objects, following exits by double-click, the View menu, the minimap, scrolling with the middle button) and, in the map editor, scrolling, following exits and a whole edit with the keyboard only; the file tree, the viewer's tile and Ctrl+S from the keyboard, the tile list following the cursor, Page Down, Shift commands, Ctrl+E, tables and dropdowns from the keyboard; the Ctrl+K palette; the tile list's Ctrl+Enter and Shift+Enter; turning a selection twice; the Problems tab and F8; the changes since the copy started; the History tab; unsaved edits kept in the browser and brought back; Find, F3, Replace and setting an attribute; focus on the map reached through an exit or a neighbour; and the admin screens' tabs, tables and forms from the keyboard; and passkeys, in Chromium with a virtual authenticator (finishing an invitation with a passkey, managing passkeys, signing in with the button and through autofill, dropping the password, and a passkey an administrator cleared); OpenID Connect sign-in with the fake provider (finishing an invitation with it, signing in with the button, linking and unlinking an account, and the errors for an account that is not linked and a cancelled sign-in); and review requests (one submitted from the copy's page, found by a reviewer, a comment on a changed tile that the author is notified of and opens the request from, with a reply, approval and the commit it makes, and the copy's tab showing the file in git after it), one of two files, built from the copy's page, with a file taken out and added back, and a comment on a tile of the second file before both are committed, the maps side by side, and the arch impact check of a renamed arch.

## Dependencies and SBOMs

CI makes CycloneDX SBOMs of every Rust crate (`cargo cyclonedx`) and of the web app (`npm sbom`, its dev dependencies included, as Svelte's runtime is built into it), kept as the `sbom` artifact of each run. It also compares the direct dependencies and their licences (not their versions) with `web/src/lib/credits-deps.txt`, and fails when one is added, removed or changes its licence, as a reminder to check the credits in the About dialog (`web/src/lib/credits.ts`). Then update the list:

```bash
node scripts/direct-deps.mjs --check   # what changed
node scripts/direct-deps.mjs --write   # after checking the credits
```

## Security scanning

CodeQL scans the code on every push to `main`, on pull requests and weekly (`.github/workflows/codeql.yml`), and puts what it finds in the repository's Security tab. Test code is left out: the test directories by `paths-ignore`, and the `#[cfg(test)]` modules in the Rust sources by turning that setting off. A new test directory elsewhere has to be added to `paths-ignore`.
