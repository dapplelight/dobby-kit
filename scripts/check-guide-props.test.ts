#!/usr/bin/env bun
// Checks scripts/check-guide-props.ts: a guide's settings and blocks are held to the real components.
import { checkGuideProps, settings } from "./check-guide-props.ts"

let fail = 0
const ok = (name: string, c: boolean) => {
  if (!c) fail++
  console.log(c ? "  PASS" : "  FAIL", name)
}
const table = (...rows: string[]) =>
  `## API Reference\n\n| Prop | Type |\n| --- | --- |\n${rows.join("\n")}\n`
const run = (guide: string, src: string) =>
  checkGuideProps([{ file: `${guide}.mdx`, src }]).map((p) => `${p.line}: ${p.message}`)

const good = run(
  "slider",
  table(
    "| `min` | `number` |",
    "| `value` / `onValueChange` | `number \\| number[]` / `(value: number \\| number[], details) => void` |",
    "| `aria-label` | `string` |",
  ),
)
ok("real settings with real types pass", good.length === 0)

const bad = run(
  "slider",
  table(
    "| `thumbAlignment` | `string` |",
    "| `onValueChange` | `(value: number[]) => void` |",
    "| `min` | a number |",
  ),
)
ok("every miss is reported once", bad.length === 3)
ok("a setting that is gone", bad[0] === "5: Slider has no setting `thumbAlignment`.")
ok("a wrong type", bad[1]?.startsWith("6: Slider `onValueChange` does not accept") === true)
ok("a type that is not code", bad[2]?.startsWith("7: Write the type of Slider `min`") === true)

// A generic root is not silently read as having no props, or any prop.
const generic = run(
  "combobox",
  table("| `query` | `string` |", "| `inputValue` | `string` |", "| `multiple` | `string` |"),
)
ok("generic Combobox is read", generic.length === 2 && generic[0].includes("no setting"))

const owned = settings({
  file: "combobox.mdx",
  src: `## API Reference\n\n### ComboboxInput\n\n${table("| `showRemove` (`ComboboxChip`) | `boolean` |", "| `showClear` | `boolean` |").slice(18)}\n\`TabsList\`\n\n| Prop | Type |\n| --- | --- |\n| \`a\` | \`b\` |\n`,
})
ok(
  "a table belongs to its heading, and a row can name its own component",
  owned.map((s) => s.component).join() === "ComboboxChip,ComboboxInput,TabsList",
)

const block = (jsx: string) =>
  `\`\`\`tsx\nimport { Tabs } from "@dobbykit/ui/components/tabs"\n\n${jsx}\n\`\`\`\n`
ok("a block that type-checks passes", run("tabs", block('<Tabs defaultValue="a" />')).length === 0)
ok(
  "a block passing a gone setting fails",
  run("tabs", block("<Tabs activateOnFocus />")).length === 1,
)

if (fail) process.exit(1)
