# Keeping the GitHub forks in step

The Crossfire maps and arch live on SourceForge. Crossfire Creator's CI and `scripts/run-local.sh --clone` use two GitHub forks of them instead, [bofh69/crossfire-maps](https://github.com/bofh69/crossfire-maps) and [bofh69/crossfire-arch](https://github.com/bofh69/crossfire-arch). The workflow [`.github/workflows/sync-forks.yml`](../.github/workflows/sync-forks.yml) keeps the forks up to date with SourceForge. It is only needed by whoever maintains such forks; running Crossfire Creator does not depend on it. A server can track the forks (as [Installing on a server](install.md) does) or SourceForge directly.

## What it does

It runs every day at 04:17 UTC, and on request (see below). For each fork, in a separate job (a failure in one does not stop the other):

1. It clones the fork over SSH with the fork's deploy key.
2. It fetches every branch of the SourceForge repository (`https://git.code.sf.net/p/crossfire/crossfire-maps` or `crossfire-arch`), trying three times, 60 seconds apart, as SourceForge sometimes drops connections.
3. It pushes every branch to the fork under the same name, without force. Tags are not copied, and a branch deleted on SourceForge stays in the fork.

A branch whose history no longer follows on, because SourceForge rewrote it or because a commit was made only in the fork, is rejected by the push, and the run fails instead of overwriting it. Nothing is merged or resolved: fix the fork by hand (for a commit made only in the fork, move it elsewhere or reset the branch), and the next run picks up. A run also fails if the deploy key secret is not set, SourceForge cannot be reached, or the key cannot push.

Commits made by Crossfire Creator itself (`push = true` in the repository's settings in `crossfire-creator.toml`) go to whatever remote the server's clone has. If that is the fork, a branch Crossfire Creator has pushed to no longer follows SourceForge and the sync of that branch fails until the fork is brought back in line; point `push` at a repository that is not synced, or leave it off for repositories whose `origin` is a synced fork.

## Setting it up

The workflow runs in the repository that holds it (this one, with GitHub Actions enabled) and needs a key pair per fork.

1. Make a key pair for each fork, with no passphrase:

   ```bash
   ssh-keygen -t ed25519 -N "" -C "sync crossfire-maps" -f sync-maps
   ssh-keygen -t ed25519 -N "" -C "sync crossfire-arch" -f sync-arch
   ```

2. On each fork (Settings → Deploy keys → Add deploy key), add the public key (`sync-maps.pub` to crossfire-maps, `sync-arch.pub` to crossfire-arch) and tick "Allow write access".

3. In the repository that runs the workflow (Settings → Secrets and variables → Actions → New repository secret), add the private keys as `SYNC_KEY_MAPS` (the whole contents of `sync-maps`) and `SYNC_KEY_ARCH` (`sync-arch`).

4. Delete the key files from your machine, and run the workflow once (below) to check it.

The jobs pin GitHub's SSH host key in the workflow instead of trusting it on first use. If GitHub ever changes it, the pinned line in the workflow needs updating (the current keys are listed at `https://api.github.com/meta`).

## Running it by hand

On the repository's Actions tab, pick "Sync forks from SourceForge" and "Run workflow", or `gh workflow run sync-forks.yml`. Each job's log shows the fetch and the pushed branches, and the error if it failed.
