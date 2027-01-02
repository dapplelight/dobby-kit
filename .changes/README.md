# Changelog fragments

A PR with a user-visible change adds one file here instead of editing
CHANGELOG.md: `.changes/<short-name>.md`, written exactly like a CHANGELOG
entry and starting with its heading.

```md
### signet-server: notifications

- New `./notify/notifier`: ...
```

CI fails a PR that removes a signet-ui export path, export or component prop
(`scripts/check-props.ts`, compared with npm) unless its fragment names
signet-ui with `(minor)` or `(major)` and has a line naming each removal in
backticks: the component and the prop together.

Name the packages before the colon, short or full: `signet-db`, `db, ui`,
`signet-db and signet-server`, `all packages`. Never bump a version in the PR.

After merge, the `post-merge` workflow bumps every named package once (patch;
write `(minor)` or `(major)` after a name for more, e.g.
`### signet-ui (minor): ...`), folds every fragment into CHANGELOG.md under
"## Unreleased" (file-name order) with a "Released in ui 1.4.0." line, deletes them, regenerates API.md, and starts
the release, which publishes the new versions. PRs merged together ship in one
release.

An entry that is already under "## Unreleased" (or in another fragment) is a
repeat. CI fails a fragment that holds only repeats and names it. If one reaches
main anyway, it is deleted without being added or bumping a version. The fold
also drops identical blocks already under "## Unreleased", keeping the newest.
Blocks count as identical only when the heading and the text both match.
