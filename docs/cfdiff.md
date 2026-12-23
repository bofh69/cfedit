# Map and arch diffs in git

`cfdiff` (`crates/cfdiff`) shows what changed in Crossfire maps and arch files, tile by tile and object by object, as cfedit does. It runs by itself or as git's diff driver, and needs neither the cfedit server nor the web app:

```
$ git diff
diff a/scorn/taverns/inn b/scorn/taverns/inn
Map header
  name: Old inn → The Goat
2 tiles changed
  Tile 2, 0
    - removed wall
  Tile 1, 1
    ~ changed orc
        hp: 5 → 7
    + added chest
        value: 3
        In its inventory:
          + added gem
```

## Install

You need Rust and git. In a clone of cfedit:

```bash
cargo install --path crates/cfdiff
```

This puts `cfdiff` in `~/.cargo/bin`, which has to be in your `PATH`.

## Set up git

First say what the driver runs. This is for all your repositories; leave out `--global` to set it in the current one only:

```bash
git config --global diff.crossfire.command cfdiff
```

Then say which files it is for, in each clone. `.git/info/attributes` is yours alone; the same lines in a committed `.gitattributes` reach everyone, and do nothing for those who have not set up the driver.

In crossfire-maps, maps have no file extension of their own, so give it every file and take out the others:

```bash
printf '%s\n' '* diff=crossfire' '*.py !diff' '*.msg !diff' '*.quests !diff' '*.png !diff' >> .git/info/attributes
```

In crossfire-arch:

```bash
echo '*.arc diff=crossfire' >> .git/info/attributes
```

`git diff` now uses it. `git log -p` and `git show` do so only when asked:

```bash
git show --ext-diff
```

To see git's own diff again, and always when you make a patch to apply somewhere, as `cfdiff`'s output is not one:

```bash
git diff --no-ext-diff
```

`git format-patch`, `git diff --stat` and `git add -p` do not use it.

## Two files

```bash
cfdiff old-map new-map
```

The exit status is 0 when they are the same, 1 when they differ and 2 when something went wrong. `/dev/null` stands for a file that is not there.

## What it shows

- `+` is an object that was added, `-` one removed and `~` one changed, with the attributes that differ. Added and removed objects list all of theirs. Of a text of several lines, such as `msg`, you see the part that changed.
- Comments that were added or removed are listed with the object they are in; those between objects are under "Comments outside objects". A comment that was edited is one removed and one added.
- Files that are neither maps nor arch files, or cannot be read as such, get git's ordinary line by line diff. Options of `git diff` such as `-w` and `-U10` do not reach it, as git does not pass them on.
- Some changes have no place in the list: the order or spacing of lines, line endings, an attribute or arch given twice, or the order of arches or tiles in the file. When there are any, the changed lines follow the list, under "Changed lines".
- Three things do not count as such a change: where in its tile's stack an added or removed object is, the order of the lines in it, and where in the object or file an added or removed comment is. `--text` always shows the changed lines too.

Options go in the setting: `cfdiff --text`, or `cfdiff --color=always` for when git's output goes to another program. Without `--color`, it uses colour when git would (`color.diff`, and git's pager); `NO_COLOR` turns it off.
