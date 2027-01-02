# Installing on a server

Crossfire Creator runs as a service user of its own, on localhost, behind nginx with TLS. The files for this are in [`deploy/`](../deploy/) and [`bin/crossfire-creator-update`](../bin/crossfire-creator-update); the steps below put Crossfire Creator at `https://crossfire.example.org/crossfire-creator/` (any path works: the client uses relative URLs, and Crossfire Creator takes the path from `public_url`).

To run Crossfire Creator in a podman container under systemd instead, see [Running in a podman container](podman.md).

What goes where, and who may write it:

| Path                                 | Owner, mode           | What                                                                  |
| ------------------------------------ | --------------------- | --------------------------------------------------------------------- |
| `~builder/src/crossfire-creator`                | the builder, as usual | this repository, where `bin/crossfire-creator-update` builds                     |
| `/opt/crossfire-creator/bin`, `/opt/crossfire-creator/web` | root, 0755            | the installed server and client; the service cannot change them       |
| `/etc/crossfire-creator/crossfire-creator.toml`            | root:crossfire-creator, 0640     | the config, without secrets                                           |
| `/etc/crossfire-creator/crossfire-creator.env`             | root:crossfire-creator, 0640     | the secrets, as environment variables                                 |
| `/srv/crossfire-creator`                        | crossfire-creator, 0750          | the service user's home: its git clones (`repos/`) and data (`data/`) |

1. A system user with no login shell, whose home holds its own clones of the map, arch and server repositories and its data (of crossfire-server, Crossfire Creator shows only `lib/` and `doc/`). The clones are the service's own: it fetches into them.

   ```bash
   sudo useradd --system --home-dir /srv/crossfire-creator --create-home --shell /usr/sbin/nologin crossfire-creator
   sudo chmod 0750 /srv/crossfire-creator
   sudo -u crossfire-creator mkdir -m 0750 /srv/crossfire-creator/repos /srv/crossfire-creator/data
   # Copy existing clones, then track master of the GitHub forks.
   for r in crossfire-maps crossfire-arch crossfire-server; do
       # From a clone of yours (the crossfire-creator user must be able to read it), or clone the URL instead.
       safe="-c safe.directory=$HOME/src/$r/.git -c safe.directory=$HOME/src/$r"   # it is not crossfire-creator's
       sudo -u crossfire-creator git $safe clone --no-hardlinks --upload-pack "git $safe upload-pack" "$HOME/src/$r" /srv/crossfire-creator/repos/$r
       sudo -u crossfire-creator git -C /srv/crossfire-creator/repos/$r remote set-url origin https://github.com/bofh69/$r
       sudo -u crossfire-creator git -C /srv/crossfire-creator/repos/$r fetch origin
       sudo -u crossfire-creator git -C /srv/crossfire-creator/repos/$r checkout -B master --track origin/master
   done
   ```

2. Build and install as an ordinary user who has Rust, git and either rootless podman or Node.js 22 (never as `crossfire-creator` or root): clone this repository and run `bin/crossfire-creator-update --no-pull --no-restart` once. It builds the client and the server and installs them into `/opt/crossfire-creator` with sudo. When podman works, the client is built in a `node:22` container with only `web/` mounted, so npm packages and their install scripts never run on the host; `--no-podman` uses the host's npm instead. Later, `bin/crossfire-creator-update` pulls, builds, installs and restarts.

3. The config and the secrets, readable by the service and by nobody else but root:

   ```bash
   sudo install -d -o root -g crossfire-creator -m 0750 /etc/crossfire-creator
   sudo install -o root -g crossfire-creator -m 0640 deploy/crossfire-creator.toml /etc/crossfire-creator/crossfire-creator.toml
   sudo install -o root -g crossfire-creator -m 0640 deploy/crossfire-creator.env.example /etc/crossfire-creator/crossfire-creator.env
   sudoedit /etc/crossfire-creator/crossfire-creator.toml   # public_url, client_id
   sudoedit /etc/crossfire-creator/crossfire-creator.env    # the client secret
   ```

   Secrets go in `crossfire-creator.env` only, never in `crossfire-creator.toml` or in git; the config names them with `client_secret_env` and `webhook_secret_env`. Keep `listen` on `127.0.0.1`, `secure_cookies = true`, and `public_url` at the HTTPS address with its path.

4. The service: install [`deploy/crossfire-creator.service`](../deploy/crossfire-creator.service) as `/etc/systemd/system/crossfire-creator.service` and start it. It runs as `crossfire-creator` with systemd's hardening: no capabilities or new privileges, the whole file system read-only except `/srv/crossfire-creator`, no access to `/home`, private `/tmp` and devices, only IP and Unix sockets, and a system call filter.

   ```bash
   sudo install -m 0644 deploy/crossfire-creator.service /etc/systemd/system/crossfire-creator.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now crossfire-creator
   journalctl -u crossfire-creator   # the first start logs the link for the first administrator's password
   ```

5. nginx: install [`deploy/nginx-crossfire-creator.conf`](../deploy/nginx-crossfire-creator.conf) as `/etc/nginx/snippets/crossfire-creator.conf`, add `include snippets/crossfire-creator.conf;` to the host's TLS `server` block, install [`deploy/nginx-crossfire-creator-limits.conf`](../deploy/nginx-crossfire-creator-limits.conf) as `/etc/nginx/conf.d/crossfire-creator-limits.conf`, and check before reloading. It strips `/crossfire-creator` on the way in, so `/crossfire-creator/metrics` reaches `/metrics`, which needs an API token for metrics. The limits file allows each client address 10 sign-in attempts a minute (password, passkey, invitation and password confirmation), after a burst of 5; more get a 429, which the sign-in screen explains. It has to be in `conf.d` because it belongs in nginx's `http` block, where the snippet is not. Crossfire Creator itself holds back the answer to each wrong password for a user name longer than the one before.

   ```bash
   sudo install -m 0644 deploy/nginx-crossfire-creator.conf /etc/nginx/snippets/crossfire-creator.conf
   sudo install -m 0644 deploy/nginx-crossfire-creator-limits.conf /etc/nginx/conf.d/crossfire-creator-limits.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```

6. GitHub sign-in: make an OAuth app (GitHub → Settings → Developer settings → OAuth Apps → New OAuth App) with the homepage `https://crossfire.example.org/crossfire-creator/` and the callback URL `https://crossfire.example.org/crossfire-creator/api/v1/auth/oidc/github/callback`. Put its client id in `crossfire-creator.toml`, generate a client secret and paste it straight into `crossfire-creator.env` (with `sudoedit`, not on a command line, where it would land in the shell history), and restart. With `first_sign_in = "create"`, anyone with a GitHub account can make a Crossfire Creator account, with the rights of `everyone`.
