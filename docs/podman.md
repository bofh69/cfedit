# Running in a podman container

cfedit can run as a container under systemd instead of the host install in [Installing on a server](install.md). The image holds the server and the built client; the config, secrets, data and git clones stay on the host in volumes. The files are [`deploy/Containerfile`](../deploy/Containerfile), the Podman Quadlet unit [`deploy/cfedit.container`](../deploy/cfedit.container) and the config [`deploy/cfedit-container.toml`](../deploy/cfedit-container.toml). nginx, GitHub sign-in and the secrets are as in install.md (steps 5 and 6); only the service differs. `cfsync` does not run here: it runs beside the Crossfire server (see [Syncing to your own server](sync.md)).

The container runs as `cfedit` (uid 10001) with a read-only root file system and no capabilities, and listens on `127.0.0.1:8095` of the host.

What goes where, in the home of the service user (`~`):

| Path                      | What                                                                   |
| ------------------------- | ---------------------------------------------------------------------- |
| `~/cfedit/config`         | the config, `cfedit.toml`, mounted read-only at `/etc/cfedit`          |
| `~/cfedit/cfedit.env`     | the secrets, 0600; read by systemd, passed as environment variables    |
| `~/cfedit/data`           | the data, mounted at `/srv/cfedit/data`                                |
| `~/cfedit/repos`          | the git clones, mounted at `/srv/cfedit/repos`                         |

1. A user for the service, with lingering so its services start at boot and keep running without a login. Rootless podman needs subordinate uid and gid ranges (`useradd` makes them on most systems; see `/etc/subuid`).

   ```bash
   sudo useradd --create-home --shell /bin/bash cfedit
   sudo loginctl enable-linger cfedit
   sudo machinectl shell cfedit@   # a login with a systemd user session; the rest runs in it
   ```

2. Build the image from a clone of this repository (any user with podman; to build as `cfedit`, clone it there). It builds the client in a Node.js 22 stage and the server in a Rust stage, so the host needs neither.

   ```bash
   git clone https://github.com/bofh69/cfedit && cd cfedit
   podman build -f deploy/Containerfile -t cfedit .
   ```

3. The directories, the config and the secrets. The clones are the service's own, as in install.md step 1: clone or copy them into `~/cfedit/repos`, and have them track `origin/master`.

   ```bash
   mkdir -p -m 0750 ~/cfedit/config ~/cfedit/data ~/cfedit/repos
   cp deploy/cfedit-container.toml ~/cfedit/config/cfedit.toml
   install -m 0600 deploy/cfedit.env.example ~/cfedit/cfedit.env
   $EDITOR ~/cfedit/config/cfedit.toml   # public_url, client_id
   $EDITOR ~/cfedit/cfedit.env           # the client secret
   for r in crossfire-maps crossfire-arch crossfire-server; do
       git clone https://github.com/bofh69/$r ~/cfedit/repos/$r
   done
   ```

   Keep `listen` at `0.0.0.0:8095` in the container config; the unit publishes it on the host's `127.0.0.1` only. Keep `secure_cookies = true` and `public_url` at the HTTPS address with its path.

4. The unit, started:

   ```bash
   mkdir -p ~/.config/containers/systemd
   cp deploy/cfedit.container ~/.config/containers/systemd/
   systemctl --user daemon-reload
   systemctl --user start cfedit
   journalctl --user -u cfedit   # the first start logs the link for the first administrator's password
   curl http://127.0.0.1:8095/api/v1/health
   ```

   Quadlet makes `cfedit.service` from the file, which starts at boot through the lingering. The unit uses `UserNS=keep-id:uid=10001,gid=10001`, so that the service user's files are the container user's.

   For rootful podman, put the unit in `/etc/containers/systemd/`, remove the `UserNS=` and `%h` paths (use absolute ones, such as `/srv/cfedit`), `chown -R 10001:10001` the data and repos directories, and use `systemctl` and `journalctl` without `--user`.

Updating: pull, rebuild the image and restart.

```bash
cd cfedit && git pull --ff-only
podman build -f deploy/Containerfile -t cfedit .
systemctl --user restart cfedit
```

`podman image prune` removes the old images. After editing the unit, run `systemctl --user daemon-reload` again; after editing `cfedit.toml` or `cfedit.env`, restart.
