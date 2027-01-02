# Moving a cfedit install to Crossfire Creator

cfedit was renamed Crossfire Creator ("CF Creator" in the app): the name cfedit was already taken by Crossfire's old map editor. The repository is now `bofh69/crossfire-creator`, and everything that carried the old name carries the new one, so an install made by [Installing on a server](install.md) needs the steps below before its next update. `bin/crossfire-creator-update` installs into `/opt/crossfire-creator` and restarts `crossfire-creator`, which do not exist until they are done.

| Was                                  | Is now                                                     |
| ------------------------------------ | ---------------------------------------------------------- |
| user and group `cfedit`              | `crossfire-creator`                                        |
| `/srv/cfedit`, `/opt/cfedit`         | `/srv/crossfire-creator`, `/opt/crossfire-creator`         |
| `/etc/cfedit/cfedit.toml`, `.env`    | `/etc/crossfire-creator/crossfire-creator.toml`, `.env`    |
| `cfedit.service`                     | `crossfire-creator.service`                                |
| `cfedit-server`, `bin/cfedit-update` | `crossfire-creator-server`, `bin/crossfire-creator-update` |
| `data/cfedit.db`                     | `data/crossfire-creator.db`                                |
| `CFEDIT_*` environment variables     | `CROSSFIRE_CREATOR_*`                                      |
| `cfedit_*` metrics                   | `crossfire_creator_*`                                      |
| `https://<host>/cfedit/`             | `https://<host>/crossfire-creator/`                        |

What people notice:

- Everyone is signed out and signs in again (the session cookie has a new name). Passwords, passkeys and linked GitHub accounts keep working.
- API tokens now start `cfc_`; the old `cfe_` ones no longer work. Make new ones, for cfsync too (`token` in `cfsync.toml`, or `CFSYNC_TOKEN`), and for metrics.
- Settings kept in the browser (pane sizes, palettes, favourite arches, view options, open tabs) start afresh, and so do drafts kept in the browser: save open work as copies before the switch. Copies, review requests and everything else on the server stay.
- Without a `[git]` section in the config, commits are now by `Crossfire Creator <crossfire-creator@localhost>`; commits by the old default identity that were not pushed are no longer taken for the server's own. Push them first, or set `[git]` to the old identity.

## The steps

On the server, as the user who builds (as in install.md), in that user's checkout:

1. Point the checkout at the renamed repository and pull, without updating yet:

   ```bash
   git remote set-url origin https://github.com/bofh69/crossfire-creator
   git pull --ff-only
   ```

2. Stop the service, and move the user, its home and the data file:

   ```bash
   sudo systemctl disable --now cfedit
   sudo groupmod -n crossfire-creator cfedit
   sudo usermod -l crossfire-creator -d /srv/crossfire-creator -m cfedit
   sudo -u crossfire-creator sh -c 'cd /srv/crossfire-creator/data &&
       for f in cfedit.db cfedit.db-wal cfedit.db-shm; do
           [ ! -e "$f" ] || mv "$f" "crossfire-creator${f#cfedit}"
       done'
   ```

3. The config and the secrets: rename them, and change the paths, the address and the names of the secrets in them.

   ```bash
   sudo mv /etc/cfedit /etc/crossfire-creator
   sudo mv /etc/crossfire-creator/cfedit.toml /etc/crossfire-creator/crossfire-creator.toml
   sudo mv /etc/crossfire-creator/cfedit.env /etc/crossfire-creator/crossfire-creator.env
   sudo sed -i -e 's|/srv/cfedit|/srv/crossfire-creator|g' -e 's|/opt/cfedit|/opt/crossfire-creator|g' \
       -e 's|\(public_url = ".*\)/cfedit"|\1/crossfire-creator"|' -e 's/CFEDIT_/CROSSFIRE_CREATOR_/g' \
       /etc/crossfire-creator/crossfire-creator.toml
   sudo sed -i 's/^CFEDIT_/CROSSFIRE_CREATOR_/' /etc/crossfire-creator/crossfire-creator.env
   sudoedit /etc/crossfire-creator/crossfire-creator.toml   # check it
   ```

4. The installed files, the service and nginx:

   ```bash
   sudo mv /opt/cfedit /opt/crossfire-creator
   sudo rm -f /opt/crossfire-creator/bin/cfedit-server   # replaced by the update below
   sudo rm /etc/systemd/system/cfedit.service
   sudo install -m 0644 deploy/crossfire-creator.service /etc/systemd/system/crossfire-creator.service
   sudo systemctl daemon-reload && sudo systemctl enable crossfire-creator
   sudo rm /etc/nginx/snippets/cfedit.conf /etc/nginx/conf.d/cfedit-limits.conf
   sudo install -m 0644 deploy/nginx-crossfire-creator.conf /etc/nginx/snippets/crossfire-creator.conf
   sudo install -m 0644 deploy/nginx-crossfire-creator-limits.conf /etc/nginx/conf.d/crossfire-creator-limits.conf
   sudoedit /etc/nginx/sites-enabled/<site>   # include snippets/crossfire-creator.conf instead of cfedit.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```

   To keep old links working, add `location /cfedit/ { return 301 /crossfire-creator/; }` to the same `server` block.

5. Update, which builds, installs and starts the service:

   ```bash
   bin/crossfire-creator-update --no-pull
   ```

6. Elsewhere:

   - GitHub sign-in: change the OAuth app's homepage and callback URL to the new address (`https://<host>/crossfire-creator/api/v1/auth/oidc/github/callback`).
   - Webhooks that tell it to fetch: change their URLs to the new address.
   - Prometheus: the new address for `/metrics`, a new metrics token, and `crossfire_creator_` in queries and dashboards.

For the podman install ([Running in a podman container](podman.md)) it is the same in its own places: stop the unit, move `~/cfedit` to `~/crossfire-creator` and the files in it as above (`config/cfedit.toml`, `cfedit.env`, `data/cfedit.db*`), build the image as `crossfire-creator`, and install `deploy/crossfire-creator.container` instead of `cfedit.container`. The image's user is still uid 10001, so the files' owners stay as they are.
