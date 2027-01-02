# Crossfire Creator

Crossfire Creator (formerly cfedit) is a web app for viewing and editing Crossfire's maps, arches and other server files. Git is the source of truth: you edit a private copy, send it for review, and an approved change is committed and pushed.

[A short tour](https://bofh69.github.io/crossfire-creator/) shows each editor, the map editor's tabs and the review process, with screenshots.

## Features

- **Map editor**: maps drawn with the real arch images; paint, fill, select, move, mirror and rotate; random and shape groups, prefabs and palettes; content generated from examples; and checks that find broken exits, unreachable areas and other problems as you edit.
- **Editors for the other files**: arches, faces, treasure lists, NPC dialogues (with a tester), quests, CFAnim scenes and image licences as forms, and a text editor with completion for any file.
- **Private copies**: kept as you work, with numbered versions, undo history and changes from git brought in.
- **Review**: review requests with comments on tiles, maps side by side, a check of what a changed arch affects, and a commit when a request is approved.
- **Accounts and rights**: passkeys, passwords, OpenID Connect and GitHub sign-in, groups, roles, per-path grants and API tokens; or single-user mode on your own machine.
- **Sync to your own server**: `cfsync` keeps a Crossfire server's files in step with git plus the copies and requests you choose, so you can try changes in the game.
- **Diffs and merges in git**: `cfdiff` makes plain `git diff` say what changed in maps and arch files, object by object, and `git merge` merge maps tile by tile, without Crossfire Creator running.
- **Keyboard**: shortcuts throughout, and a command palette (Ctrl+K).

## Quick start

You need Rust, Node.js 22, git, and clones of crossfire-maps and crossfire-arch next to this repository. Then:

```bash
scripts/run-local.sh
```

and open http://127.0.0.1:8080/. See [Running Crossfire Creator](docs/running.md) for the options.

## Documentation

- [Features](docs/features.md): everything Crossfire Creator does, in detail.
- [Running Crossfire Creator](docs/running.md): running it locally, signing in with OpenID Connect or GitHub, API tokens.
- [Syncing to your own server](docs/sync.md): sync profiles, `cfsync`, test servers.
- [Map and arch diffs and merges in git](docs/cfdiff.md): `cfdiff`, a diff and merge driver for git.
- [Installing on a server](docs/install.md): a service behind nginx, and updates.
- [Running in a podman container](docs/podman.md): the image, a Quadlet unit for systemd, and updates.
- [Moving a cfedit install](docs/migrating.md): cfedit was renamed Crossfire Creator; what an existing install needs.
- [Keeping the GitHub forks in step](docs/forks.md): the workflow that copies SourceForge to the forks, and its deploy keys.
- [API](docs/api.md): the HTTP API.
- [Development](docs/development.md): the object type schema, tests, dependencies and SBOMs.
- [DESIGN.md](DESIGN.md): the design.

## License

GPL-2.0, see [LICENSE](LICENSE).
