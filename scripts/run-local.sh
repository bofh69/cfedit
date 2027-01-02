#!/usr/bin/env bash
# Builds Crossfire Creator and starts it against local clones of crossfire-maps and
# crossfire-arch (and crossfire-server's lib/ and doc/, when there is a
# clone of it), for local testing.
#
#   scripts/run-local.sh           build the web client and server, then
#                                  serve everything on one port
#   scripts/run-local.sh --dev     run the server plus Vite's dev server,
#                                  which reloads the client on every change
#   scripts/run-local.sh --clone   clone missing map/arch repositories first
#
# Environment:
#   CF_MAPS_DIR   crossfire-maps clone (default: ../crossfire-maps)
#   CF_ARCH_DIR   crossfire-arch clone (default: ../crossfire-arch)
#   CF_SERVER_DIR crossfire-server clone (default: ../crossfire-server);
#                 left out when there is none
#   PORT          server port (default: 8080); --dev serves the client on 5173
#   RELEASE=1     build the server in release mode
#   MULTI_USER=1  run with accounts instead of single-user mode; the first
#                 start prints a link for the administrator's password
#
# With MULTI_USER=1, "Sign in with GitLab" is offered when GITLAB_CLIENT_ID is
# set. Make an application in GitLab (User settings → Applications) with the
# scopes openid, profile and email, and the redirect URI the script prints
# (http://localhost:8080/api/v1/auth/oidc/gitlab/callback, or port 5173 with
# --dev). Link your GitLab account under "Linked accounts" once signed in.
#   GITLAB_CLIENT_ID      the application's id
#   GITLAB_CLIENT_SECRET  its secret (leave out for a non-confidential app)
#   GITLAB_URL            the GitLab to use (default: https://gitlab.com)
#   GITLAB_FIRST_SIGN_IN  what an account not linked yet does: link (refuse,
#                         the default), email or create (see docs/running.md)
#
# Likewise "Sign in with GitHub" when GITHUB_CLIENT_ID and
# GITHUB_CLIENT_SECRET are set. Make an OAuth app on GitHub (Settings →
# Developer settings → OAuth Apps) with the callback URL the script prints
# (http://localhost:8080/api/v1/auth/oidc/github/callback, or port 5173 with
# --dev), and generate a client secret for it.
#   GITHUB_CLIENT_ID      the OAuth app's client id
#   GITHUB_CLIENT_SECRET  its client secret
#   GITHUB_URL            a GitHub Enterprise Server (default: github.com)
#   GITHUB_FIRST_SIGN_IN  as GITLAB_FIRST_SIGN_IN

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

dev=0
clone=0
for arg in "$@"; do
    case "$arg" in
        --dev) dev=1 ;;
        --clone) clone=1 ;;
        -h|--help) sed -n '2,/^[^#]/{/^#/p}' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "unknown option: $arg (try --help)" >&2; exit 2 ;;
    esac
done

maps="${CF_MAPS_DIR:-$root/../crossfire-maps}"
arch="${CF_ARCH_DIR:-$root/../crossfire-arch}"
cfserver="${CF_SERVER_DIR:-$root/../crossfire-server}"
port="${PORT:-8080}"

for tool in git cargo npm; do
    command -v "$tool" >/dev/null || { echo "error: $tool is not installed" >&2; exit 1; }
done

check_repo() {
    local dir="$1" name="$2"
    if [[ -d "$dir/.git" ]]; then
        return
    fi
    if [[ $clone == 1 ]]; then
        echo "==> Cloning $name into $dir"
        # The GitHub forks of the SourceForge repositories.
        git clone --depth 1 "https://github.com/bofh69/$name" "$dir"
    else
        echo "error: no git clone of $name at $dir" >&2
        echo "       set the path with ${3}=..., or run with --clone" >&2
        exit 1
    fi
}
check_repo "$maps" crossfire-maps CF_MAPS_DIR
check_repo "$arch" crossfire-arch CF_ARCH_DIR
maps="$(cd "$maps" && pwd)"
arch="$(cd "$arch" && pwd)"
if [[ -d "$cfserver/.git" ]]; then
    cfserver="$(cd "$cfserver" && pwd)"
else
    cfserver=""
fi

echo "==> Installing web client dependencies"
if [[ ! -d web/node_modules || web/package-lock.json -nt web/node_modules/.package-lock.json ]]; then
    (cd web && npm ci --no-audit --no-fund)
else
    echo "    up to date"
fi

if [[ $dev == 0 ]]; then
    echo "==> Building web client"
    (cd web && npm run build)
fi

echo "==> Building server"
profile_flag=()
bin="target/debug/crossfire-creator-server"
if [[ "${RELEASE:-0}" == 1 ]]; then
    profile_flag=(--release)
    bin="target/release/crossfire-creator-server"
fi
# (The guard keeps an empty array working under `set -u` in old bash.)
cargo build -p crossfire-creator-server ${profile_flag[@]+"${profile_flag[@]}"}

# The config and the data (database, saved copies) live under target/ so
# they are never committed. `cargo clean` deletes the data too.
config="target/run-local.toml"
# Passkeys need a host name, not an IP address, so with accounts the
# addresses to open use `localhost`.
if [[ "${MULTI_USER:-0}" == 1 ]]; then
    host=localhost
else
    host=127.0.0.1
fi
# The address the browser opens: with --dev, Vite's, which passes /api on
# to the server (sign-in providers send the browser back there).
if [[ $dev == 1 ]]; then
    public_url="http://localhost:5173"
else
    public_url="http://localhost:$port"
fi
gitlab=0
if [[ "${MULTI_USER:-0}" == 1 && -n "${GITLAB_CLIENT_ID:-}" ]]; then
    gitlab=1
fi
github=0
if [[ "${MULTI_USER:-0}" == 1 && -n "${GITHUB_CLIENT_ID:-}" ]]; then
    if [[ -z "${GITHUB_CLIENT_SECRET:-}" ]]; then
        echo "error: GITHUB_CLIENT_ID is set, but GitHub sign-in also needs GITHUB_CLIENT_SECRET" >&2
        exit 1
    fi
    github=1
fi
# A TOML string: backslashes and quotes in paths escaped.
toml() {
    local s="${1//\\/\\\\}"
    printf '"%s"' "${s//\"/\\\"}"
}
{
    echo "listen = $(toml "127.0.0.1:$port")"
    echo "data_dir = $(toml "$root/target/run-local-data")"
    if [[ "${MULTI_USER:-0}" != 1 ]]; then
        echo "single_user = true"
    else
        echo "public_url = $(toml "$public_url")"
    fi
    if [[ $dev == 0 ]]; then
        echo "web_dir = $(toml "$root/web/dist")"
    fi
    echo
    echo "[[repository]]"
    echo 'name = "crossfire-maps"'
    echo "path = $(toml "$maps")"
    echo 'mount = "maps"'
    echo
    echo "[[repository]]"
    echo 'name = "crossfire-arch"'
    echo "path = $(toml "$arch")"
    echo 'mount = "arch"'
    echo "arches = true"
    if [[ -n "$cfserver" ]]; then
        echo
        echo "[[repository]]"
        echo 'name = "crossfire-server"'
        echo "path = $(toml "$cfserver")"
        echo 'dirs = ["lib", "doc"]'
    fi
    if [[ $gitlab == 1 ]]; then
        echo
        echo "[[oidc]]"
        echo 'id = "gitlab"'
        echo 'name = "GitLab"'
        echo "issuer = $(toml "${GITLAB_URL:-https://gitlab.com}")"
        echo "client_id = $(toml "$GITLAB_CLIENT_ID")"
        if [[ -n "${GITLAB_CLIENT_SECRET:-}" ]]; then
            echo "client_secret = $(toml "$GITLAB_CLIENT_SECRET")"
        fi
        echo "first_sign_in = $(toml "${GITLAB_FIRST_SIGN_IN:-link}")"
    fi
    if [[ $github == 1 ]]; then
        echo
        echo "[[oidc]]"
        echo 'id = "github"'
        echo 'name = "GitHub"'
        echo 'kind = "github"'
        if [[ -n "${GITHUB_URL:-}" ]]; then
            echo "url = $(toml "$GITHUB_URL")"
        fi
        echo "client_id = $(toml "$GITHUB_CLIENT_ID")"
        echo "client_secret = $(toml "$GITHUB_CLIENT_SECRET")"
        echo "first_sign_in = $(toml "${GITHUB_FIRST_SIGN_IN:-link}")"
    fi
} > "$config"
# It may hold the GitLab or GitHub secret.
chmod 600 "$config"
if [[ $gitlab == 1 ]]; then
    echo "==> Sign in with GitLab (${GITLAB_URL:-https://gitlab.com}); its redirect URI:"
    echo "    $public_url/api/v1/auth/oidc/gitlab/callback"
elif [[ -n "${GITLAB_CLIENT_ID:-}" ]]; then
    echo "==> GITLAB_CLIENT_ID is set, but GitLab sign-in needs MULTI_USER=1"
fi
if [[ $github == 1 ]]; then
    echo "==> Sign in with GitHub (${GITHUB_URL:-https://github.com}); its callback URL:"
    echo "    $public_url/api/v1/auth/oidc/github/callback"
elif [[ -n "${GITHUB_CLIENT_ID:-}" ]]; then
    echo "==> GITHUB_CLIENT_ID is set, but GitHub sign-in needs MULTI_USER=1"
fi

if [[ $dev == 0 ]]; then
    echo "==> Starting Crossfire Creator on http://$host:$port/ (Ctrl-C to stop)"
    exec "$bin" "$config"
fi

# Dev mode: the server in the background, Vite in the foreground, and both
# stopped together.
"$bin" "$config" &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT INT TERM
# Stop here if the server did not start (the port is taken, say).
sleep 1
if ! kill -0 "$server" 2>/dev/null; then
    echo "error: crossfire-creator-server did not start; see the messages above" >&2
    exit 1
fi
echo "==> API on http://127.0.0.1:$port/, client on http://$host:5173/ (Ctrl-C to stop)"
cd web
CROSSFIRE_CREATOR_API="http://127.0.0.1:$port" npx vite --host "$host" --port 5173 --strictPort
