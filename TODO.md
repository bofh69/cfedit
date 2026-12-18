# TODO

What is left to do, from [DESIGN.md](DESIGN.md) and the code reviews.

## Users and rights

- [ ] Five failed sign-ins lock a user name for 15 minutes, from any
      address, so anyone can lock a known user out. nginx limits attempts
      per address (`deploy/nginx-cfedit-limits.conf`), but fixing the
      lockout needs cfedit to count by name and address together, which
      needs the client address (a trusted-proxy setting for
      `X-Forwarded-For`), or a growing delay instead of a lock.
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
