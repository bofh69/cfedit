# Map and arch diffs and merges in git

`cfdiff` (`crates/cfdiff`) shows what changed in Crossfire maps and arch files, tile by tile and object by object, as Crossfire Creator does. It runs by itself or as git's diff driver, and can merge maps as git's [merge driver](#merging-maps). It needs neither the Crossfire Creator server nor the web app:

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

You need Rust and git. In a clone of Crossfire Creator:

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

## Merging maps

Git merges line by line, so two people who changed neighbouring lines, or put objects on nearby tiles, often get a conflict in a map. As git's merge driver, `cfdiff` lets git merge the lines first, and when that has conflicts merges the map tile by tile. Set it up beside the diff driver:

```bash
git config --global merge.crossfire.name "Crossfire maps, tile by tile"
```

```bash
git config --global merge.crossfire.driver 'cfdiff --merge %O %A %B %L %P'
```

and in crossfire-maps:

```bash
echo '* merge=crossfire' >> .git/info/attributes
```

`git merge`, `git rebase`, `git cherry-pick` and `git stash pop` then use it.

- When the lines merge without a conflict, that is the result, as without the driver.
- Otherwise a tile that only one side changed is taken from that side, with the order of its stack. On a tile that both changed, objects added on either side are kept (theirs on top), and an object changed on both sides is merged attribute by attribute.
- What cannot be decided stays a conflict, with git's usual markers in the whole file, and a line for each reason, such as `cfdiff: scorn/taverns/inn: orc at 1,1 was changed on both sides`. That is so when both sides changed the same attribute, replaced the same object or restacked the same tile; when one changed what the other removed; when both changed an object and either changed its text or inventory; and when both changed comments between objects.
- Arch files and all others are merged line by line only.
- `git merge -Xours` and `-Xtheirs` do not reach it, as git does not pass them on.

As with any merge, look at the map before you push it: two changes can fit together and still not make sense in the game.
