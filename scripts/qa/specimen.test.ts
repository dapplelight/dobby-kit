// Run: bun test scripts/qa/specimen.test.ts   (no browser or build)
import { expect, test } from "bun:test"
import { join } from "node:path"
import { QA_ITEMS } from "../../apps/showcase/src/qa-items"
import { specimenHtml } from "./specimen"
import { STATES } from "./states"

const run = (...args: string[]) =>
  Bun.spawnSync(["bun", "run", join(import.meta.dir, "specimen.ts"), ...args], {
    stdout: "pipe",
    stderr: "pipe",
  })

test("no theme and an unknown theme exit 2 with what to type", () => {
  const none = run()
  expect(none.exitCode).toBe(2)
  expect(none.stderr.toString()).toContain("Usage: bun run specimen <theme>")
  const bad = run("neon")
  expect(bad.exitCode).toBe(2)
  expect(bad.stderr.toString()).toContain(
    'Unknown theme "neon". Themes: cinematic, dobby, editorial, finance',
  )
})

test("the page shows each shot, each failure, the clips and what is not shown", () => {
  const html = specimenHtml(
    "finance",
    [
      { item: "button", mode: "light", width: 375, png: "shots/b.png", error: null },
      { item: "button", mode: "dark", width: 375, png: null, error: "boom <x>" },
    ],
    { clips: ["spinner: spinner turning"], error: null },
  )
  expect(html).toContain("<title>Dobby Kit specimen: finance</title>")
  expect(html).toContain('alt="button, light, 375 px"')
  expect(html).toContain("light · 375")
  expect(html).toContain("No shot: boom &lt;x&gt;")
  expect(html).toContain('<video src="motion.webm" controls')
  expect(html).not.toContain("autoplay")
  expect(html).toContain("spinner: spinner turning")
  expect(html).toContain("theme-provider.tsx: not rendered, context only")
  expect(html).toContain("upload: disabled: it has no such prop")
})

test("each state has its own rows under the item, named in headings and alt text", () => {
  const shot = { item: "button", mode: "light", width: 375, error: null }
  const html = specimenHtml(
    "finance",
    [
      { ...shot, png: "shots/a.png" },
      { ...shot, state: "hover", png: "shots/b.png" },
    ],
    { clips: [], error: null },
  )
  expect(html.match(/<h2 id="item-button">/g)).toHaveLength(1)
  expect(html).toContain("<h3>Light</h3>")
  expect(html).toContain("<h3>Light, hover</h3>")
  expect(html).toContain('alt="button, hover, light, 375 px"')
  expect(html).not.toContain("<h3>Dark")
})

test("every state names a QA item, once, and every block has loading and error", () => {
  const ids: readonly string[] = QA_ITEMS.map((i) => i.id)
  const names = STATES.map((s) => `${s.item} ${s.state}`)
  expect(new Set(names).size).toBe(names.length)
  expect(STATES.filter((s) => !ids.includes(s.item))).toEqual([])
  // A state is reached by a query, a press, or both: with neither it is only the default again.
  expect(STATES.filter((s) => !s.query && !s.steps?.length)).toEqual([])
  for (const id of ids.filter((i) => i.startsWith("blocks/")))
    expect(names).toEqual(expect.arrayContaining([`${id} loading`, `${id} load failed`]))
})
