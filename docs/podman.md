# Running in a podman container

Crossfire Creator can run as a container under systemd instead of the host install in [Installing on a server](install.md). The image holds the server and the built client; the config, secrets, data and git clones stay on the host in volumes. The files are [`deploy/Containerfile`](../deploy/Containerfile), the Podman Quadlet unit [`deploy/crossfire-creator.container`](../deploy/crossfire-creator.container) and the config [`deploy/crossfire-creator-container.toml`](../deploy/crossfire-creator-container.toml). nginx, GitHub sign-in and the secrets are as in install.md (steps 5 and 6); only the service differs. `cfsync` does not run here: it runs beside the Crossfire server (see [Syncing to your own server](sync.md)).

The container runs as `crossfire-creator` (uid 10001) with a read-only root file system and no capabilities, and listens on `127.0.0.1:8095` of the host.

What goes where, in the home of the service user (`~`):

| Path                      | What                                                                   |
| ------------------------- | ---------------------------------------------------------------------- |
| `~/crossfire-creator/config`         | the config, `crossfire-creator.toml`, mounted read-only at `/etc/crossfire-creator`          |
| `~/crossfire-creator/crossfire-creator.env`     | the secrets, 0600; read by systemd, passed as environment variables    |
| `~/crossfire-creator/data`           | the data, mounted at `/srv/crossfire-creator/data`                                |
| `~/crossfire-creator/repos`          | the git clones, mounted at `/srv/crossfire-creator/repos`                         |

1. A user for the service, with lingering so its services start at boot and keep running without a login. Rootless podman needs subordinate uid and gid ranges (`useradd` makes them on most systems; see `/etc/subuid`).

   ```bash
   sudo useradd --create-home --shell /bin/bash crossfire-creator
   sudo loginctl enable-linger crossfire-creator
   sudo machinectl shell crossfire-creator@   # a login with a systemd user session; the rest runs in it
   ```

2. Build the image from a clone of this repository (any user with podman; to build as `crossfire-creator`, clone it there). It builds the client in a Node.js 22 stage and the server in a Rust stage, so the host needs neither.

   ```bash
   git clone https://github.com/bofh69/crossfire-creator && cd crossfire-creator
   podman build -f deploy/Containerfile -t crossfire-creator .
   ```

3. The directories, the config and the secrets. The clones are the service's own, as in install.md step 1: clone or copy them into `~/crossfire-creator/repos`, and have them track `origin/master`.

   ```bash
   mkdir -p -m 0750 ~/crossfire-creator/config ~/crossfire-creator/data ~/crossfire-creator/repos
   cp deploy/crossfire-creator-container.toml ~/crossfire-creator/config/crossfire-creator.toml
   install -m 0600 deploy/crossfire-creator.env.example ~/crossfire-creator/crossfire-creator.env
   $EDITOR ~/crossfire-creator/config/crossfire-creator.toml   # public_url, client_id
   $EDITOR ~/crossfire-creator/crossfire-creator.env           # the client secret
   for r in crossfire-maps crossfire-arch crossfire-server; do
       git clone https://github.com/bofh69/$r ~/crossfire-creator/repos/$r
   done
   ```

   Keep `listen` at `0.0.0.0:8095` in the container config; the unit publishes it on the host's `127.0.0.1` only. Keep `secure_cookies = true` and `public_url` at the HTTPS address with its path.

4. The unit, started:

   ```bash
   mkdir -p ~/.config/containers/systemd
   cp deploy/crossfire-creator.container ~/.config/containers/systemd/
   systemctl --user daemon-reload
   systemctl --user start crossfire-creator
   journalctl --user -u crossfire-creator   # the first start logs the link for the first administrator's password
   curl http://127.0.0.1:8095/api/v1/health
   ```

   Quadlet makes `crossfire-creator.service` from the file, which starts at boot through the lingering. The unit uses `UserNS=keep-id:uid=10001,gid=10001`, so that the service user's files are the container user's.

   For rootful podman, put the unit in `/etc/containers/systemd/`, remove the `UserNS=` and `%h` paths (use absolute ones, such as `/srv/crossfire-creator`), `chown -R 10001:10001` the data and repos directories, and use `systemctl` and `journalctl` without `--user`.

Updating: pull, rebuild the image and restart.

```bash
cd crossfire-creator && git pull --ff-only
podman build -f deploy/Containerfile -t crossfire-creator .
systemctl --user restart crossfire-creator
```

`podman image prune` removes the old images. After editing the unit, run `systemctl --user daemon-reload` again; after editing `crossfire-creator.toml` or `crossfire-creator.env`, restart.
