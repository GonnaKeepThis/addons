# Release lines

A release line is a branch, `release/<major>.<minor>`, cut from main when the
public edition is meant to go to the stores. It holds still while main keeps
moving: the build lived with day to day is the one the stores get, and a
week of using it without wanting to fix anything means something.

## What goes on a line

- Fixes for what using the line's build turned up, and the release work
  itself (store texts, version, notices). No features.
- A fix lands on main first, the usual way, then is picked onto the line.
  Every fix on the line is on main, so none is lost to the next line.
- A change that only makes sense on the line (its version, say) lands on the
  line alone.

Picking a fix onto `release/0.1`:

```sh
git fetch origin
git switch -c pick-<what> origin/release/0.1
git cherry-pick -x <commit on main>
pnpm land                     # compares with release/0.1, not main
git push -u origin pick-<what>
git push origin pick-<what>:release/0.1     # fast-forward only
```

The tiers tell the line from main by themselves: a branch is compared with
whichever of `origin/main` and `origin/release/*` it left most recently
(`tools/tiers/changes.ts`, `lineOf`). CI runs on every push to a line
(`.github/workflows/ci.yml`): every browser check and the store packages
when a self-hosted runner is set, `pnpm check` and the store packages on
GitHub's machines otherwise.

## Living with the line's build

The line's build is the public store edition (`GONNAKEEPTHIS_STORE=1`): no
account, no server, the sites still being tried left out. It has ids and
folders of its own, so it starts with an empty library, and any other
install beside it (a build with extras, `GONNAKEEPTHIS_EXTRAS`) keeps its own.

Once, a checkout of the line beside the everyday one (a
worktree shares the repository; its own folder gives Chrome its own id):

```sh
# from the everyday checkout
git fetch origin
git worktree add ../gonnakeepthis-release release/0.1
cd ../gonnakeepthis-release && pnpm install
```

Chrome: `pnpm daily:chrome` there, then Load unpacked from the folder it
prints (`apps/extension/.output/public/daily/chrome-mv3`, which nothing else
writes). After a pick: `git pull && pnpm daily:chrome`, then the reload arrow.

Firefox: `pnpm sign:firefox` there (it refuses anywhere but a release line),
then Install Add-on From File. After a pick: sign again, install over it.
Never load the store edition as a temporary add-on: it carries the store's
id, and removing a temporary add-on can erase the library of an installed
one with the same id.

Any other install stays. Disable it for the week (Chrome:
the switch on chrome://extensions; Firefox: Add-ons and themes), never
remove it: disabled keeps its library, removed erases it. Two enabled
copies would both put Keep buttons on pages and fight over the shortcuts.

Pictures into the line's build: in the other install, Library > Export
(a zip with every picture, tag, note and use); in the line's build, drop the
zip on the library. The account copy is untouched. Leave Folder off in the
line's build, or give it another folder name than the other install's (in
Chrome, never pick the same folder with Choose folder): two add-ons writing
one folder overwrite each other's library.json, and in Chrome can remove
each other's files. Own-bucket
sync, if tried, goes to a bucket (or prefix) nothing else syncs with.

Back to the other install afterwards: export from the line's build and
drop the zip on its library. A record it already has is
merged with what is there (tags added), not added twice.

## Versions

The line's package version is `<major>.<minor>.0`, set when the line is cut
(main then moves on to the next minor), and `pnpm sign:firefox` refuses a
line whose package version doesn't match its name. Store uploads count
plainly: the line's first upload is `<major>.<minor>.0`, each later one the
next patch (`0.1.0`, `0.1.1`, ...). Every upload is tagged `v<version>`, and
`pnpm release:version` reads those tags to write the next one into the
package, committed on the line before packing so the sources zip rebuilds
the same version; `pnpm store:ready` refuses a version a store already has.

Builds signed for daily use carry the store's Firefox id, so they must never
take an upload's number: each gets the last upload's version (or `0.0.0`
before the first) with the hours since 2026 as a fourth part (`0.1.0.8500`),
above that upload and below the next (`tools/release/versions.ts`). Signed
builds take their version from the environment, so their sources match a
commit but not its package.json: only store uploads need to rebuild from
sources exactly. Fetch tags (`git fetch --tags`) before signing or packing.

## Submitting

On the line, with the developer accounts, licence and placeholders done:

```sh
git fetch --tags
pnpm release:version && git commit -am "Version for the store"   # if it changed; then land and fast-forward the line
pnpm store:ready      # package, rebuild from sources, and fail on anything left to fill
```

Upload the zips from `apps/extension/.output/public/installed/` (store/README.md).
Tag the commit `v<version>` and push the tag.

## The next line

When the stores have taken a release, the next line (`release/0.2`) is cut
from main and the old one stays as it was, for a fix to a release already out.

The first public line is `release/0.1` (package `0.1.0`).
