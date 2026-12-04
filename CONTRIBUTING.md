# Contributing

Thanks for looking. Dobby Kit is a Bun workspace: `packages/*` are the published
libraries, `apps/*` are apps built on them (`apps/showcase` is the demo).

## Setup

```bash
bun install
```

## Checks

Run these before opening a pull request:

```bash
bun run lint                          # Biome, whole repo
bun run format                        # Biome with --write
cd packages/<name>
bun run test                          # each package defines its own test script
bun run typecheck                     # tsc --noEmit (src and tests)
```

`bun run typecheck` at the root runs every workspace's typecheck. Suppress a
Biome rule only with a written reason.

Never edit or commit generated files in a PR: API.md is regenerated on main
after each merge, and packages/mcp's `src/generated/` is gitignored and built
by its own scripts. To read API.md with your change locally,
`bun run gen:api`, then discard it before committing.

## Regenerate the spec

After changing the Zod schemas, the conformance cases or the theme contract,
run `bun run gen` in `packages/spec`. It rewrites the files in the package
(`schemas/`, `openapi/`, `conformance/`) and the copies under
`apps/docs/public/spec/v1/`, including `index.json`. The package's tests fail
when any of them drifts from the source.

## Visual QA

`bun run qa` builds the showcase, serves it on 127.0.0.1, and screenshots every QA item in each theme, mode and viewport. It also runs axe and records console errors and horizontal overflow. Output goes to `qa-out/<timestamp>/` (gitignored). Use `--quick` for editorial light only, and `--filter <id>` for matching items. The run ends by writing `sheets/` (one contact-sheet PNG per item) and `report.md`. Read `report.md` first, then the sheets. [scripts/qa/REVIEW.md](scripts/qa/REVIEW.md) is the rubric for agent review.

```bash
bun run qa                            # every item x theme x mode x viewport
bun run qa --quick                    # editorial light only, both viewports
bun run qa --filter button            # items whose id contains "button"
bun run qa --out /tmp/qa --concurrency 8   # output directory, parallel pages (default 4)
bun run scripts/qa/sheets.ts qa-out/<run>  # rewrite sheets/ and report.md for an existing run
```

### Compare before and after

To prove a change did not alter how anything looks, capture once before it and once after, then compare the two run folders (the `<timestamp>` folder holding `manifest.json`):

```bash
bun run qa --out qa-out/before        # on the old code
bun run qa --out qa-out/after         # on the new code
bun run qa:compare qa-out/before/<timestamp> qa-out/after/<timestamp>
```

A full capture covers every theme, light and dark, phone (390×844) and desktop (1280×800), with popups open (`<item>--open` items picture the ones that need a click or typing; [packages/ui/BEHAVIOURS.md](packages/ui/BEHAVIOURS.md) lists what is not pictured). The comparison has zero tolerance: one pixel off by one colour step fails. It exits 0 with `No differences in N shots.`, 1 when a shot differs, changed size, is missing or errored, and writes `<after-run>/compare/report.md` plus a before, after and difference PNG per differing shot. Capture both runs on the same machine with the same browser. `--quick` and `--filter` narrow the capture; use the same ones for both runs.
The ui package's tests check the comparison itself and need a Chromium. If none is found, run `bunx playwright install chromium` in `packages/test`; `QA_BROWSER=<path>` picks a specific one for `qa:compare`.

### Specimen sheet

```bash
bun run specimen finance   # themes: cinematic, editorial, finance
```

It builds the showcase and writes `specimen-out/<theme>/` (gitignored): `index.html`, which opens straight from disk; `shots/`, full-page shots in light and dark at 375, 768 and 1280 px; and `motion.webm`, a short light-mode video at 1280 of the spinner, skeleton, progress bar, switch, dialog, drawer and toasts. A full run is several thousand shots and takes a while. A failed shot is listed with its first error line and the command exits 1. `QA_BROWSER=<path>` picks the Chromium.

The sheet has every component and page block, each with:

- the item as it loads, from its fixture in `apps/showcase/src/qa-fixtures/` (stack static states there: empty, disabled, error, long text, every status);
- hover and pressed, forced on every element at once, and focus on every control, for items with something to press;
- every state in `scripts/qa/states.ts`: the ones a press, a typed value, a drag, a reply that never comes or fails, or a `?variant=` or `?load=` query reaches. Each names a selector that must appear, so a state that was not reached is a failed shot.

When you add a state to a component, add it to a fixture or to `states.ts`. The page ends with "Not shown": exports that are not rendered (`QA_SKIP`) and what no shot can show, with the reason (`QA_UNPICTURED`, both in `apps/showcase/src/qa-items.ts`). A `QA_UNPICTURED` line is only for what the browser or a third party draws, or what a component has no look for.

Static states added to fixtures change what `bun run qa` pictures, so `qa:compare` reports differences against a run captured before them. Capture a new baseline.

The video uses `qa.html?...&motion=1`, which keeps animation and the browser's own reduced-motion preference. Without the flag `qa.html` stays frozen, as `bun run qa` needs.

### Replay presses and keys

`packages/ui/test/replay.ts` runs a script against a component and records what changed. Steps are plain JSON, so the same script can later run on another platform:

| Step | Does |
| --- | --- |
| `{ "press": { "part": "item", "key": "a" } }` | Clicks a part: a slot name, plus its `value` where a slot has several parts |
| `{ "keys": ["Tab", "Space"] }` | Presses keys on the focused element |
| `{ "type": "text" }` | Types into the focused element |

Each step waits for the component to settle and records `step`, `state`, `changes` (with the reason), `announced` and the `focused` part. An unknown part fails with `Step <n>: no part "<name>"`.

It uses `mount()` from `@ui-sdk/core/testing`, which takes a UI SDK primitive and slot markup, not a React component. So a replay drives the primitive behind a component (`switchPrimitive` for `Switch`), and does not cover what the React wrapper adds, such as classes or the switch's Enter key. `packages/ui/test/replay-switch.ts` is the example:

```ts
import { switchPrimitive } from "@ui-sdk/core/switch"
import { replay } from "./replay"

const records = await replay(switchPrimitive, {}, "<root><thumb></thumb></root>", [
  { press: { part: "root" } },
  { keys: ["Space"] },
])
```

It needs a DOM, so register happy-dom first, as the example does.

## Add a theme

1. Copy `packages/tokens/src/themes/dobby.css` to
   `packages/tokens/src/themes/<name>.css` and change the values.
2. Define every required variable in [CONTRACT.md](packages/tokens/CONTRACT.md)
   (inside `@theme inline { ... }`). Do not add product vocabulary such as
   category colours; those belong in an overlay like `finance.css`.
3. Add it to `exports` in `packages/tokens/package.json`.
4. Add it to the theme list in `packages/tokens/test/themes.ts` and run
   `bun run test` there. The test compiles the theme against the real
   components and checks the utilities resolve to different values.
5. It appears in `apps/showcase` automatically (it reads the themes directory).

## Conventions

Read [CONVENTIONS.md](CONVENTIONS.md) first. The short version: where Dobby Kit
owns a behaviour it ships a default plus an override point; server modules take
config and never read env at import time; base packages carry no domain
vocabulary.

## Releases

Maintainers publish; see [PUBLISHING.md](PUBLISHING.md). For any
user-visible change, add one file `.changes/<short-name>.md` written like a
[CHANGELOG.md](CHANGELOG.md) entry (starting with `### package: title`). Do
not edit CHANGELOG.md: the `post-merge` workflow folds fragments into
"Unreleased" on main. See [.changes/README.md](.changes/README.md).
