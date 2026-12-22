# Installing on a server

cfedit runs as a service user of its own, on localhost, behind nginx with TLS. The files for this are in [`deploy/`](../deploy/) and [`bin/cfedit-update`](../bin/cfedit-update); the steps below put cfedit at `https://crossfire.example.org/cfedit/` (any path works: the client uses relative URLs, and cfedit takes the path from `public_url`).

To run cfedit in a podman container under systemd instead, see [Running in a podman container](podman.md).

What goes where, and who may write it:

| Path                                 | Owner, mode           | What                                                                  |
| ------------------------------------ | --------------------- | --------------------------------------------------------------------- |
| `~builder/src/cfedit`                | the builder, as usual | this repository, where `bin/cfedit-update` builds                     |
| `/opt/cfedit/bin`, `/opt/cfedit/web` | root, 0755            | the installed server and client; the service cannot change them       |
| `/etc/cfedit/cfedit.toml`            | root:cfedit, 0640     | the config, without secrets                                           |
| `/etc/cfedit/cfedit.env`             | root:cfedit, 0640     | the secrets, as environment variables                                 |
| `/srv/cfedit`                        | cfedit, 0750          | the service user's home: its git clones (`repos/`) and data (`data/`) |

1. A system user with no login shell, whose home holds its own clones of the map, arch and server repositories and its data (of crossfire-server, cfedit shows only `lib/` and `doc/`). The clones are the service's own: it fetches into them.

   ```bash
   sudo useradd --system --home-dir /srv/cfedit --create-home --shell /usr/sbin/nologin cfedit
   sudo chmod 0750 /srv/cfedit
   sudo -u cfedit mkdir -m 0750 /srv/cfedit/repos /srv/cfedit/data
   # Copy existing clones, then track master of the GitHub forks.
   for r in crossfire-maps crossfire-arch crossfire-server; do
       # From a clone of yours (cfedit must be able to read it), or clone the URL instead.
       safe="-c safe.directory=$HOME/src/$r/.git -c safe.directory=$HOME/src/$r"   # it is not cfedit's
       sudo -u cfedit git $safe clone --no-hardlinks --upload-pack "git $safe upload-pack" "$HOME/src/$r" /srv/cfedit/repos/$r
       sudo -u cfedit git -C /srv/cfedit/repos/$r remote set-url origin https://github.com/bofh69/$r
       sudo -u cfedit git -C /srv/cfedit/repos/$r fetch origin
       sudo -u cfedit git -C /srv/cfedit/repos/$r checkout -B master --track origin/master
   done
   ```

2. Build and install as an ordinary user who has Rust, git and either rootless podman or Node.js 22 (never as `cfedit` or root): clone this repository and run `bin/cfedit-update --no-pull --no-restart` once. It builds the client and the server and installs them into `/opt/cfedit` with sudo. When podman works, the client is built in a `node:22` container with only `web/` mounted, so npm packages and their install scripts never run on the host; `--no-podman` uses the host's npm instead. Later, `bin/cfedit-update` pulls, builds, installs and restarts.

3. The config and the secrets, readable by the service and by nobody else but root:

   ```bash
   sudo install -d -o root -g cfedit -m 0750 /etc/cfedit
   sudo install -o root -g cfedit -m 0640 deploy/cfedit.toml /etc/cfedit/cfedit.toml
   sudo install -o root -g cfedit -m 0640 deploy/cfedit.env.example /etc/cfedit/cfedit.env
   sudoedit /etc/cfedit/cfedit.toml   # public_url, client_id
   sudoedit /etc/cfedit/cfedit.env    # the client secret
   ```

   Secrets go in `cfedit.env` only, never in `cfedit.toml` or in git; the config names them with `client_secret_env` and `webhook_secret_env`. Keep `listen` on `127.0.0.1`, `secure_cookies = true`, and `public_url` at the HTTPS address with its path.

4. The service: install [`deploy/cfedit.service`](../deploy/cfedit.service) as `/etc/systemd/system/cfedit.service` and start it. It runs as `cfedit` with systemd's hardening: no capabilities or new privileges, the whole file system read-only except `/srv/cfedit`, no access to `/home`, private `/tmp` and devices, only IP and Unix sockets, and a system call filter.

   ```bash
   sudo install -m 0644 deploy/cfedit.service /etc/systemd/system/cfedit.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now cfedit
   journalctl -u cfedit   # the first start logs the link for the first administrator's password
   ```

5. nginx: install [`deploy/nginx-cfedit.conf`](../deploy/nginx-cfedit.conf) as `/etc/nginx/snippets/cfedit.conf`, add `include snippets/cfedit.conf;` to the host's TLS `server` block, install [`deploy/nginx-cfedit-limits.conf`](../deploy/nginx-cfedit-limits.conf) as `/etc/nginx/conf.d/cfedit-limits.conf`, and check before reloading. It strips `/cfedit` on the way in, so `/cfedit/metrics` reaches `/metrics`, which needs an API token for metrics. The limits file allows each client address 10 sign-in attempts a minute (password, passkey, invitation and password confirmation), after a burst of 5; more get a 429, which the sign-in screen explains. It has to be in `conf.d` because it belongs in nginx's `http` block, where the snippet is not. cfedit itself holds back the answer to each wrong password for a user name longer than the one before.

   ```bash
   sudo install -m 0644 deploy/nginx-cfedit.conf /etc/nginx/snippets/cfedit.conf
   sudo install -m 0644 deploy/nginx-cfedit-limits.conf /etc/nginx/conf.d/cfedit-limits.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```

6. GitHub sign-in: make an OAuth app (GitHub → Settings → Developer settings → OAuth Apps → New OAuth App) with the homepage `https://crossfire.example.org/cfedit/` and the callback URL `https://crossfire.example.org/cfedit/api/v1/auth/oidc/github/callback`. Put its client id in `cfedit.toml`, generate a client secret and paste it straight into `cfedit.env` (with `sudoedit`, not on a command line, where it would land in the shell history), and restart. With `first_sign_in = "create"`, anyone with a GitHub account can make a cfedit account, with the rights of `everyone`.
