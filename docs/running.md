# Running Crossfire Creator

You need Rust (stable), Node.js 22 and git, plus git clones of crossfire-maps and crossfire-arch: from SourceForge ([crossfire-maps](https://sourceforge.net/p/crossfire/crossfire-maps/), [crossfire-arch](https://sourceforge.net/p/crossfire/crossfire-arch/)), or the GitHub forks [bofh69/crossfire-maps](https://github.com/bofh69/crossfire-maps) and [bofh69/crossfire-arch](https://github.com/bofh69/crossfire-arch), which CI and `--clone` use. By default they are expected next to this repository (`../crossfire-maps`, `../crossfire-arch`). The forks are kept up to date by a workflow, described in [Keeping the GitHub forks in step](forks.md).

```bash
scripts/run-local.sh
```

This installs the web client's dependencies, builds the client and the server, writes a config to `target/run-local.toml`, and serves everything on http://127.0.0.1:8080/. It runs in single-user mode (no sign-in; you are the administrator); `MULTI_USER=1` runs it with accounts instead, at http://localhost:8080/ (passkeys need a host name, not an IP address).

```bash
scripts/run-local.sh --dev
```

Runs the server plus Vite's dev server on http://127.0.0.1:5173/, which reloads the client on every change. Ctrl-C stops both.

Other options: `--clone` clones missing map/arch repositories, `CF_MAPS_DIR` and `CF_ARCH_DIR` point at clones elsewhere, a crossfire-server clone at `../crossfire-server` (or `CF_SERVER_DIR`) adds its `lib/` and `doc/`, `PORT` changes the server port, and `RELEASE=1` builds the server in release mode. With `MULTI_USER=1`, setting `GITLAB_CLIENT_ID` (and `GITLAB_CLIENT_SECRET`, `GITLAB_URL` for another GitLab than gitlab.com) adds “Sign in with GitLab”; the script prints the redirect URI to give the GitLab application. See `scripts/run-local.sh --help`.

To run it by hand instead, copy `crossfire-creator.example.toml` to `crossfire-creator.toml`, set the repository paths, build the client with `npm ci && npm run build` in `web/`, and run `cargo run -p crossfire-creator-server -- crossfire-creator.toml`.

With accounts (the default), the first start prints a link in the log for the first administrator to choose a password:

```
WARN crossfire_creator_server::auth: no administrator can sign in yet; set a password for user `local` within 7 days at http://127.0.0.1:8080/#setup=…
```

Open it, choose a password, and sign in as `local` (rename the account under Administration → Users if you like). The link is printed again at every start until an administrator has a password. Set `public_url` so the link has the address people use, and `secure_cookies = true` when Crossfire Creator is served over HTTPS.

## Signing in with OpenID Connect

Users can also sign in with an account at an OpenID Connect provider (Keycloak, Authentik, GitLab, Google, …). Register Crossfire Creator at the provider as a confidential client with the redirect URI `<public_url>/api/v1/auth/oidc/<id>/callback`, and add it to the config:

```toml
[[oidc]]
id = "keycloak"                  # in the redirect URI
name = "Keycloak"                # on the button: “Sign in with Keycloak”
issuer = "https://sso.example.org/realms/crossfire"
client_id = "crossfire-creator"
client_secret = "…"              # leave out for a public client
# scopes = ["openid", "email", "profile"]
# first_sign_in = "link"         # or "email", or "create"
# trust_email = false
```

Crossfire Creator uses the authorization-code flow with PKCE, `state` and `nonce`, reads the provider's `/.well-known/openid-configuration`, and checks the ID token's signature (against the provider's keys; RS, PS, ES and EdDSA algorithms), issuer, audience, expiry and nonce. The provider's account (its issuer and subject) is linked to a Crossfire Creator user, and signing in with it starts the same session as a password does. Users link accounts under Linked accounts in the account menu (after a recent sign-in), or finish an invitation with the provider instead of choosing a password; they can unlink them, but never their last way to sign in, and administrators can unlink all of a user's accounts under Administration → Users. What a sign-in with an account that is not linked yet does is `first_sign_in`:

- `link` (the default): it is refused. Use this with providers anyone can have an account at.
- `email`: it is linked to the one enabled user whose git e-mail is the account's verified e-mail address (`email_verified`, or every address with `trust_email = true`), and refused otherwise. Only a git e-mail an administrator set (or that came from a provider when the user was created) counts: one users set themselves could be anyone's, so it links nothing until an administrator saves it.
- `create`: as `email`, and otherwise a new user is made, named after the account (`preferred_username` or the e-mail address), with the default rights of `everyone`. Only for providers whose every account should be able to edit.

## Signing in with GitHub

GitHub's sign-in is plain OAuth 2.0 (it has no ID tokens), so it is a provider kind of its own. Register an OAuth app on GitHub (Settings → Developer settings → OAuth Apps) with the callback URL `<public_url>/api/v1/auth/oidc/github/callback` (with Crossfire Creator at `https://example.org/crossfire-creator`, that is `https://example.org/crossfire-creator/api/v1/auth/oidc/github/callback`), and add:

```toml
[[oidc]]
id = "github"
name = "GitHub"
kind = "github"
# url = "https://github.example.org"   # for GitHub Enterprise Server
client_id = "Ov23li..."
client_secret = "change me"
# first_sign_in = "link"
```

Any secret in the config (`client_secret`, and `webhook_secret` on a repository) can be read from an environment variable instead: `client_secret_env = "CROSSFIRE_CREATOR_GITHUB_CLIENT_SECRET"` names the variable, so the secret can live in a file only the service can read (systemd's `EnvironmentFile`) rather than in the config.

Crossfire Creator trades the code (with PKCE) for an access token and asks GitHub's API who signed in: the numeric user id is the account, the login names a new user, and the e-mail addresses GitHub has verified count for `first_sign_in = "email"`. Linking, invitations and unlinking work as for OpenID Connect.

## API tokens

Sync agents and scripts sign in with API tokens. Make one under "API tokens" in the account menu (it needs a recent sign-in): give it a name, the path patterns it may reach with the permissions it may use there (`read`, `edit`, `submit`, `review`, `commit`; never `grant`), and when it expires. The token (`cfc_` and 64 hex digits) is shown once; send it as `Authorization: Bearer cfc_…`. It acts for you, but only where both its scope and your own rights allow, and requests made with it cannot administer, change your account or make more tokens. A token stops working when it expires, when you revoke it, or when your account is disabled; administrators can revoke all of a user's tokens. A token can instead be for one sync profile, for `cfsync`: it may then only read that profile, its manifest and files, and report the agent's status (see [Syncing to your own server](sync.md)).

An administrator can make a token for Prometheus metrics ("Prometheus metrics" under "For"): it may only `GET /metrics` (outside `/api/v1`, and served only when `metrics` is on, which is the default), and works only while its user is an enabled administrator. `/metrics` takes no other token, and a signed-in browser does not open it; without an `Authorization` header it answers 401. Without accounts (`single_user = true`) it is open. To scrape it, put the token in a file and point Prometheus at it:

```yaml
scrape_configs:
  - job_name: crossfire-creator
    scheme: https
    metrics_path: /crossfire-creator/metrics
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/crossfire-creator.token
    static_configs:
      - targets: ["crossfire.example.org"]
```

```bash
curl -H "Authorization: Bearer $CROSSFIRE_CREATOR_TOKEN" https://creator.example.org/api/v1/files?prefix=maps/
```
