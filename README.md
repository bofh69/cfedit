# cfedit

A web app for viewing and editing Crossfire maps, arches and server text files, with private copies, review and approval, git as the source of truth, and sync to your own Crossfire server.

See [DESIGN.md](DESIGN.md) for the design.

## Status

Early work on milestone 1 (formats and git mirror):

- `crates/cf-formats`: lossless parser and serialiser for map and arch files. Every map in crossfire-maps and every `.arc` file in crossfire-arch parses and re-serialises byte for byte (checked in CI).
- `crates/cfedit-server`: a read-only HTTP API over git working clones: file list and search, file content at a commit, per-file history, a parsed map view, and an index of arches, faces, animations and smoothing built from crossfire-arch.
- `web`: a Svelte 5 + TypeScript + Vite client with a file browser, a map view drawn with the real arch images (multi-tile objects and floor smoothing included), a tile inspector, text and image views, and file history.

There are no users, permissions, private copies, reviews or sync yet. Every file in the configured repositories is readable by anyone who can reach the server, so run it only on a trusted network for now.

## Running it

You need Rust (stable), Node.js 22 and git, plus working clones of [crossfire-maps](https://sourceforge.net/p/crossfire/crossfire-maps/) and [crossfire-arch](https://sourceforge.net/p/crossfire/crossfire-arch/).

```bash
cd web && npm ci && npm run build && cd ..
cp cfedit.example.toml cfedit.toml   # then set the repository paths
cargo run -p cfedit-server -- cfedit.toml
```

Then open http://127.0.0.1:8080/.

For client development, leave `web_dir` out of the config, run the server, and run `npm run dev` in `web/`. Vite proxies `/api` to the server (override with `CFEDIT_API`).

## API (so far)

| Method and path | Returns |
| --- | --- |
| `GET /api/v1/repositories` | Configured repositories and their mount names |
| `GET /api/v1/files?prefix=&q=&limit=` | Files at the branch head, filtered by prefix and substring |
| `GET /api/v1/content/{path}?commit=` | Raw file bytes (default: branch head) |
| `GET /api/v1/history/{path}?limit=` | Commits that changed the file, newest first |
| `GET /api/v1/map/{path}?commit=` | Parsed map: header, size and objects with inventories |
| `GET /api/v1/arches` | Arch index for the arch repository's HEAD: faces, animations, floors, multi-part bounds, smoothing |
| `GET /api/v1/faces/{face}?v=` | A face's PNG (`v` = the index commit, which makes the response cacheable for good) |

These paths differ from the sketch in DESIGN.md (`/files/{path}/content` and so on), because a path parameter that can hold slashes has to come last in the route.

## Tests

```bash
cargo test --workspace
CF_MAPS_DIR=/path/to/crossfire-maps CF_ARCH_DIR=/path/to/crossfire-arch \
  cargo test --release -p cf-formats --test round_trip -- --nocapture
cd web && npm run check && npm test
```

## License

GPL-2.0, see [LICENSE](LICENSE).
