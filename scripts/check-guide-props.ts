#!/usr/bin/env bun
/**
 * Fails when a guide for a UI SDK component names a setting the component does
 * not have, documents a type the setting does not accept, or shows a ts/tsx
 * block that does not type-check against packages/ui's source.
 *
 *   bun run scripts/check-guide-props.ts
 *
 * Settings are the rows of the tables under "## API Reference". A table belongs
 * to the nearest "### Name" or "`Name`" line above it, else to the component the
 * file is named after; "(`Name`)" after a setting overrides that. Each type is
 * one code span of TypeScript, with `T` for a combobox option.
 *
 * ponytail: prose and the Default column are not read, and only GUIDES are
 * checked. Add a page here once its tables follow the format above.
 */
import { readFileSync } from "node:fs"
import { checkSnippets, type Problem, type Source } from "./check-snippets.ts"

export const GUIDES = ["combobox", "drawer", "slider", "tabs"]

// A generic component's props, read off its signature, come out as `never`
// unless the type arguments are given.
const TYPE_ARGS: Record<string, string> = { Combobox: "<unknown, boolean>" }

type Setting = {
  file: string
  line: number
  guide: string
  component: string
  name: string
  type: string | null
}

const pascal = (s: string) => s.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase())
const spans = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1])

export function settings({ file, src }: Source): Setting[] {
  const guide = /([\w-]+)\.mdx$/.exec(file)?.[1] ?? ""
  const out: Setting[] = []
  let api = false
  let component = pascal(guide)
  let header = true
  for (const [i, line] of src.split("\n").entries()) {
    if (line.startsWith("## ")) api = line === "## API Reference"
    if (!api) continue
    component = /^(?:### |`)([A-Z]\w*)/.exec(line)?.[1] ?? component
    if (!line.startsWith("|")) {
      header = true
      continue
    }
    if (header || /^\|[\s:|-]+$/.test(line)) {
      header = false
      continue
    }
    const [first, second] = line
      .split(/(?<!\\)\|/)
      .slice(1)
      .map((c) => c.replaceAll("\\|", "|").trim())
    const owner = /\(`(\w+)`\)/.exec(first)?.[1]
    const names = spans(first.replace(/\(`\w+`\)/, ""))
    // "`a` / `b`" pairs with "`A` / `B`"; one type covers every name.
    const types = second.split(" / ")
    for (const [n, name] of names.entries()) {
      const cell = types.length === names.length ? types[n] : second
      out.push({
        file,
        line: i + 1,
        guide,
        component: owner ?? component,
        name,
        type: /^`[^`]+`$/.test(cell) ? cell.slice(1, -1) : null,
      })
    }
  }
  return out
}

/** One module per setting, as a page of ts blocks; line 4 of its code is the name, the last the type. */
function probe(s: Setting): string[] {
  const key = JSON.stringify(s.name)
  return [
    `import type * as M from "@dobbykit/ui/components/${s.guide}"`,
    `type Props = typeof M.${s.component}${TYPE_ARGS[s.component] ?? ""} extends (props: infer P, ...rest: never[]) => unknown ? P : never`,
    "type Keys<P> = P extends unknown ? keyof P : never",
    `export const has: ${key} extends Keys<Props> ? (string extends Keys<Props> ? false : true) : false = true`,
    `type Value<P> = P extends unknown ? P[Extract<keyof P, ${key}>] : never`,
    'import type * as React from "react"',
    "type T = unknown",
    `declare const documented: ${s.type ?? "never"}`,
    "export const fits: Value<Props> = documented",
  ]
}

export function checkGuideProps(files: Source[]): Problem[] {
  const all = files.flatMap(settings)
  let src = ""
  const starts: number[] = []
  for (const s of all) {
    starts.push(src.split("\n").length + 1)
    src += `\`\`\`ts\n${probe(s).join("\n")}\n\`\`\`\n`
  }
  const bad = new Map<number, number[]>()
  // Off, so a table can leave a callback's arguments untyped: `(open) => void`.
  const probes = checkSnippets([{ file: "settings", src }], {
    types: { strict: true, noImplicitAny: false },
  })
  for (const p of probes) {
    const i = starts.findLastIndex((start) => start <= p.line)
    bad.set(i, [...(bad.get(i) ?? []), p.line - starts[i]])
  }
  const problems: Problem[] = []
  for (const [i, s] of all.entries()) {
    const at = (message: string) => problems.push({ file: s.file, line: s.line, message })
    const rows = bad.get(i)
    if (rows?.includes(3)) at(`${s.component} has no setting \`${s.name}\`.`)
    else if (s.type === null)
      at(`Write the type of ${s.component} \`${s.name}\` as one code span of TypeScript.`)
    else if (rows) at(`${s.component} \`${s.name}\` does not accept the documented \`${s.type}\`.`)
  }
  return [...problems, ...checkSnippets(files, { types: { strict: true } })].sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
  )
}

if (import.meta.main) {
  const root = new URL("../apps/docs/content/docs/components", import.meta.url).pathname
  const files = GUIDES.map((g) => `${root}/${g}.mdx`).map((file) => ({
    file,
    src: readFileSync(file, "utf8"),
  }))
  const problems = checkGuideProps(files)
  for (const p of problems)
    console.error(`${p.file.slice(p.file.indexOf("apps/docs"))}:${p.line}: ${p.message}`)
  const count = files.flatMap(settings).length
  if (problems.length) {
    console.error(`\n${problems.length} miss(es) in ${GUIDES.length} guides (${count} settings).`)
    process.exit(1)
  }
  console.log(`guide settings ok (${count} settings in ${GUIDES.length} guides)`)
}
