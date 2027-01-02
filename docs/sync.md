# Syncing to your own server

`cfsync` (`crates/cfsync`) keeps a Crossfire server's files in step with what you have in Crossfire Creator. Under "Sync" in the account bar, make a sync profile: the files to sync (path patterns, e.g. `maps/**` and `arch/**`, within what you may read), the copies and open requests to lay over git, in order (each puts its files at their paths; a copy committed or a request closed adds nothing more), and, if you like, a commit or tag pinned per repository (the others follow their branch). Without a server to sync, "Download its files" gives the profile's files in a `.tar.gz`, at their paths in Crossfire Creator (`maps/…`, `arch/…`). The dialog shows how the agent stands: in sync or behind, where, when, and the conflicts and errors it reported.

On a copy's page, "Push to your test server" under "Test server" lays the copy over git in one of your sync profiles (or makes one, "Test server", if you have none), and shows how its agent stands; each version you save then goes there by itself, until you take it off.

On an open review request's page, "Try it" does the same with the request, so a reviewer can walk its maps on their own server: its files go there as the request shows them, new versions too, until it is closed or taken off.

On the Crossfire server's host, with an API token for the profile ("Make a token for it" under "Set up cfsync" in the dialog; it may only read that profile's files and report how the server stands, and it goes when the profile does):

```bash
CFSYNC_TOKEN=cfc_… cfsync --config /etc/cfsync/cfsync.toml init --server https://creator.example.org --profile 1 --datadir /usr/share/crossfire --confdir /etc/crossfire --state-dir /var/lib/cfsync
```

```bash
cfsync --config /etc/cfsync/cfsync.toml watch
```

`init` writes the configuration (readable by its owner only): where each tree goes (`maps` to `<datadir>/maps`, `arch` to `<datadir>/arch`, `lib/help` to `<datadir>/help`, `lib/config` to `<confdir>`; files under none are not synced), the state directory, and hooks. `watch` syncs, then waits for the profile to change (a save to a copy shows within a second, new commits within seconds) and syncs again; `once` syncs once, for cron or Task Scheduler.

`cfsync` is one static binary with no other files. A tag `cfsync-v<version>` makes a GitHub release of it for Linux (x86_64 and aarch64, static with musl), FreeBSD, NetBSD and OpenBSD (x86_64), macOS (universal) and Windows (x86_64), with these files to run `watch` as a service, each with how to install it at its top:

- `deploy/cfsync.service`: systemd;
- `deploy/cfsync.rc.freebsd`, `deploy/cfsync.rc.netbsd`, `deploy/cfsync.rc.openbsd`: the BSDs' `rc.d`;
- `deploy/cfsync.plist`: launchd on macOS;
- `deploy/cfsync-task.xml`: a Windows Task Scheduler task, started at boot and restarted if it stops.

To build it yourself: `cargo build --release -p cfsync`.

A sync fetches only the files it does not have (a cache in the state directory keeps each file's content by its git blob id, so switching back to a version is free), checks each against its id, writes it to a temporary file beside its place and renames it over (deletes come last). It touches only files it wrote: someone else's file at a path is left alone and reported, and a file of its own that was changed there is kept as `<file>.local-<time>` before it is replaced. Hooks run after a sync that changed a file they match, with the changed paths in `CFSYNC_CHANGED` and in the file `CFSYNC_CHANGED_FILE`:

```toml
[[hook]]
paths = ["arch/**"]
command = "cd /usr/share/crossfire/arch && ./collect.py && systemctl restart crossfire"
```
