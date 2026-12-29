#!/usr/bin/env bun

/**
 * Build `src/generated/` from the repo, so the published server is
 * self-contained and says only what the repo says:
 *
 *   index.ts         docs, exports with signatures and JSDoc, components,
 *                    themes, contract tokens, recipes, create-dobby-kit templates
 *   skills.ts        SDK manifests and lazy imports of the packaged SKILL.md files
 *   doctor-check.ts  packages/server/src/doctor/check.ts, verbatim
 *   contrast.ts      packages/tokens/test/contrast.ts, verbatim but for its theme.ts import
 *   theme.ts         packages/tokens/src/theme.ts (the theme builder), verbatim
 *
 * The two copies are how check_app and check_theme reuse the repo's own logic
 * without the server or tokens package exporting it.
 *
 * `src/generated/` is gitignored: `build`, `test` and `typecheck` run this
 * first, so it is never stale and never in a diff.
 */

import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { skillEntry } from "@modelcontextprotocol/server/ext/skills"
import { honoCliNotes, KIT_DOCS } from "../../create-dobby-kit/src/hono-cli-notes.js"
import type {
  ComponentInfo,
  CvaInfo,
  DobbyKitIndex,
  Doc,
  ExportPath,
  PackageInfo,
  Recipe,
  ScaffoldTemplate,
  SymbolInfo,
  TemplateFile,
  ThemeInfo,
  TokenInfo,
} from "../src/types"

const ROOT = resolve(import.meta.dirname, "../../..")
const OUT = resolve(import.meta.dirname, "../src/generated")
const read = (p: string) => readFileSync(join(ROOT, p), "utf8")
const rel = (abs: string) => relative(ROOT, abs)

// ---------------------------------------------------------------- packages

type Target = string | { import?: string; types?: string; default?: string }
type PkgJson = {
  name: string
  version: string
  description?: string
  private?: boolean
  exports?: Record<string, Target>
}
const pkgDirs = readdirSync(join(ROOT, "packages"))
  .filter((d) => existsSync(join(ROOT, "packages", d, "package.json")))
  .sort()
const pkgJson = (d: string) => JSON.parse(read(`packages/${d}/package.json`)) as PkgJson
const packages: PackageInfo[] = pkgDirs.map((dir) => {
  const p = pkgJson(dir)
  return {
    name: p.name,
    dir: `packages/${dir}`,
    version: p.version,
    description: p.description ?? "",
    private: p.private === true,
  }
})

// ---------------------------------------------------------------- docs

const titleOf = (text: string, fallback: string) => /^# (.+)$/m.exec(text)?.[1]?.trim() ?? fallback
const docs: Doc[] = []
const addDoc = (name: string, path: string) => {
  const text = read(path)
  docs.push({ name, path, title: titleOf(text, name), text })
}
for (const [name, path] of [
  ["signet", "README.md"],
  ["api", "API.md"],
  ["conventions", "CONVENTIONS.md"],
  ["migration", "MIGRATION.md"],
  ["changelog", "CHANGELOG.md"],
  ["contributing", "CONTRIBUTING.md"],
  ["publishing", "PUBLISHING.md"],
  ["repo-guide", "CLAUDE.md"],
] as const)
  addDoc(name, path)
// Every package README is `<dir>`; any other upper-case .md is its lower-cased
// name (CONTRACT.md -> contract). A new package's docs appear with no change here.
for (const dir of pkgDirs) {
  const files = readdirSync(join(ROOT, "packages", dir))
    .filter((f) => /^[A-Z]+\.md$/.test(f))
    .sort()
  for (const f of files) {
    const base = f === "README.md" ? dir : f.slice(0, -3).toLowerCase()
    const name = docs.some((d) => d.name === base) ? `${dir}-${base}` : base
    addDoc(name, `packages/${dir}/${f}`)
  }
}

// ---------------------------------------------------------------- source parsing

const sourceOf = (dir: string, target: Target) => {
  const built =
    typeof target === "string" ? target : (target.import ?? target.types ?? target.default ?? "")
  const src = built.replace("./dist/", "./src/").replace(/\.d\.ts$|\.js$/, ".ts")
  for (const c of [src, src.replace(/\.ts$/, ".tsx")]) {
    const abs = join(ROOT, "packages", dir, c)
    if (existsSync(abs)) return abs
  }
  return null
}

const workspaceExports = new Map<string, string>()
for (const dir of pkgDirs) {
  const p = pkgJson(dir)
  for (const [sub, target] of Object.entries(p.exports ?? {})) {
    if (sub.endsWith(".css")) continue
    const abs = sourceOf(dir, target)
    if (!abs) continue
    workspaceExports.set(sub === "." ? p.name : `${p.name}${sub.slice(1)}`, abs)
  }
}

/** A module specifier relative to `from` (or a workspace package export), resolved to a source file. */
function resolveModule(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return workspaceExports.get(spec) ?? null
  const base = resolve(dirname(from), spec.replace(/\.js$/, ""))
  for (const c of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`])
    if (existsSync(c)) return c
  return null
}

const DECL_KINDS = "function\\*?|const|let|var|class|abstract\\s+class|interface|type|enum"
const declRe = (name: string) =>
  new RegExp(
    `^(?:export\\s+)?(?:declare\\s+)?(?:async\\s+)?(${DECL_KINDS})\\s+${name.replace(/\$/g, "\\$")}\\b`,
    "m",
  )

/** The JSDoc block directly above `index`, cleaned. */
function docAbove(src: string, index: number): string {
  const before = src.slice(0, index).trimEnd()
  if (!before.endsWith("*/")) return ""
  const start = before.lastIndexOf("/**")
  if (start < 0) return ""
  return before
    .slice(start + 3, -2)
    .split("\n")
    .map((l) => l.replace(/^\s*\*\s?/, ""))
    .join("\n")
    .trim()
}

/** Index of the closer matching the opener at `open`, skipping strings and comments. */
function matchClose(src: string, open: number): number {
  const pairs: Record<string, string> = { "{": "}", "(": ")", "[": "]" }
  const stack: string[] = []
  for (let i = open; i < src.length; i++) {
    const ch = src[i] as string
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === "\\") i++
      continue
    }
    if (ch === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++
      continue
    }
    if (ch === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i + 2) + 1
      continue
    }
    if (pairs[ch]) stack.push(pairs[ch])
    else if (ch === stack[stack.length - 1]) {
      stack.pop()
      if (!stack.length) return i
    }
  }
  return src.length - 1
}

/** The head of a declaration: up to its body, or the whole thing for a type. */
function signatureAt(src: string, index: number, kind: string): string {
  const rest = src.slice(index)
  const cap = (s: string) => {
    const lines = s.trim().split("\n")
    return lines.length > 40 ? `${lines.slice(0, 40).join("\n")}\n  …` : lines.join("\n")
  }
  if (kind.startsWith("function")) {
    const open = rest.indexOf("(")
    const close = matchClose(rest, open)
    const body = rest.indexOf("{", close)
    const semi = rest.indexOf("\n", close) // an overload or `declare function` ends at the line
    const end =
      body < 0 || (semi >= 0 && semi < body && !/[:<|&,]\s*$/.test(rest.slice(close, semi)))
        ? semi
        : body
    return cap(rest.slice(0, end < 0 ? undefined : end))
  }
  if (kind.includes("class")) return cap(rest.slice(0, rest.indexOf("{")))
  if (kind === "interface" || kind === "enum")
    return cap(rest.slice(0, matchClose(rest, rest.indexOf("{")) + 1))
  if (kind === "type") {
    // A type ends at the first `;` or blank-line/new-statement at depth 0.
    let depth = 0
    for (let i = 0; i < rest.length; i++) {
      const ch = rest[i]
      if (ch === "{" || ch === "(" || ch === "[" || ch === "<") depth++
      else if (
        (ch === "}" || ch === ")" || ch === "]" || (ch === ">" && rest[i - 1] !== "=")) &&
        depth > 0
      )
        depth--
      else if (
        depth === 0 &&
        (ch === ";" ||
          (ch === "\n" &&
            /^\n(?:export|const|function|type|interface|\/\*\*|\/\/|\n)/.test(rest.slice(i))))
      )
        return cap(rest.slice(0, i))
    }
    return cap(rest)
  }
  // const / let: the declared type, or an arrow function's head, or the first line.
  const eq = rest.search(/\s=\s/)
  const head = rest.slice(0, eq < 0 ? rest.indexOf("\n") : eq)
  if (eq < 0) return cap(head)
  const value = rest.slice(eq).replace(/^\s=\s/, "")
  if (/^(?:async\s*)?(?:<[^>]*>\s*)?\(/.test(value)) {
    const open = value.indexOf("(")
    const close = matchClose(value, open)
    const arrow = value.indexOf("=>", close)
    return cap(`${head} = ${value.slice(0, arrow + 2)} …`)
  }
  if (head.includes(":")) return cap(head)
  const line = value.split("\n")[0] as string
  return cap(`${head} = ${line.length > 160 ? `${line.slice(0, 160)}…` : line}`)
}

type Found = { name: string; file: string; declName: string }

/** Every symbol a module exports, following `export *` and `export { } from`. */
function moduleSymbols(file: string, depth = 0): Found[] {
  if (depth > 4 || !existsSync(file)) return []
  const src = readFileSync(file, "utf8")
  const out: Found[] = []
  for (const m of src.matchAll(
    new RegExp(`^export\\s+(?:declare\\s+)?(?:async\\s+)?(?:${DECL_KINDS})\\s+([\\w$]+)`, "gm"),
  ))
    out.push({ name: m[1] as string, file, declName: m[1] as string })
  for (const m of src.matchAll(
    /^export\s+(?:type\s+)?\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/gm,
  )) {
    const target = m[2] ? resolveModule(file, m[2]) : file
    for (const raw of (m[1] as string).split(",")) {
      const part = raw.replace(/^\s*type\s+/, "").trim()
      if (!part) continue
      const [orig, alias] = part.split(/\s+as\s+/).map((s) => s.trim()) as [string, string?]
      if (!target) continue
      const inner =
        target === file ? null : moduleSymbols(target, depth + 1).find((f) => f.name === orig)
      out.push(
        inner
          ? { ...inner, name: alias ?? orig }
          : { name: alias ?? orig, file: target, declName: orig },
      )
    }
  }
  for (const m of src.matchAll(/^export\s+\*\s+from\s+["']([^"']+)["']/gm)) {
    const target = resolveModule(file, m[1] as string)
    if (target) out.push(...moduleSymbols(target, depth + 1))
  }
  const seen = new Set<string>()
  return out.filter((f) => !seen.has(f.name) && seen.add(f.name))
}

function symbolInfo(f: Found, depth = 0): SymbolInfo {
  const src = readFileSync(f.file, "utf8")
  const m = declRe(f.declName).exec(src)
  if (!m) {
    // `import { x } from "./y"` then `export { x }`: follow the import.
    for (const im of src.matchAll(
      /^import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gm,
    )) {
      const hit = (im[1] as string)
        .split(",")
        .map((p) =>
          p
            .replace(/^\s*type\s+/, "")
            .trim()
            .split(/\s+as\s+/),
        )
        .find((p) => (p[1] ?? p[0]) === f.declName)
      const target = hit && resolveModule(f.file, im[2] as string)
      if (target && depth < 4)
        return {
          ...symbolInfo({ name: f.name, file: target, declName: hit[0] as string }, depth + 1),
          name: f.name,
        }
    }
    return { name: f.name, kind: "unknown", signature: "", doc: "", source: rel(f.file) }
  }
  const kind = (m[1] as string).replace(/\s+/g, " ").replace("function*", "function")
  return {
    name: f.name,
    kind,
    signature: signatureAt(src, m.index, kind),
    doc: docAbove(src, m.index),
    source: rel(f.file),
  }
}

/** First sentence of the file's leading doc comment, as gen-api.ts reads it. */
function fileSummary(file: string): string {
  const doc = readFileSync(file, "utf8").match(/^(?:#!.*\n+)?\/\*\*\s*\n([\s\S]*?)\*\//)
  if (!doc) return ""
  const text = (doc[1] as string)
    .split("\n")
    .map((l) => l.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean)
    .join(" ")
  return (text.split(/\.\s/)[0] ?? "").slice(0, 200)
}

// ---------------------------------------------------------------- exports

const exportsIndex: ExportPath[] = []
for (const dir of pkgDirs) {
  const p = pkgJson(dir)
  for (const [sub, target] of Object.entries(p.exports ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const path = sub === "." ? p.name : `${p.name}${sub.slice(1)}`
    if (sub.endsWith(".css")) {
      exportsIndex.push({
        package: p.name,
        path,
        source:
          typeof target === "string"
            ? `packages/${dir}/${target.replace("./dist/", "src/")}`
            : null,
        summary: "stylesheet",
        symbols: [],
        stylesheet: true,
      })
      continue
    }
    const abs = sourceOf(dir, target)
    exportsIndex.push({
      package: p.name,
      path,
      source: abs ? rel(abs) : null,
      summary: !abs ? "" : abs.endsWith(".json") ? "JSON config file" : fileSummary(abs),
      symbols: abs && /\.tsx?$/.test(abs) ? moduleSymbols(abs).map((f) => symbolInfo(f)) : [],
    })
  }
}

// ---------------------------------------------------------------- contract tokens

const CONTRACT = read("packages/tokens/CONTRACT.md")
/** As tokens/test/themes.ts parses it: the variable names in each section's code blocks. */
function contractSection(from: string, to: string, kind: TokenInfo["kind"]): TokenInfo[] {
  const a = CONTRACT.indexOf(from)
  const b = CONTRACT.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error(`CONTRACT.md lost its "${from}" section`)
  const body = CONTRACT.slice(a, b)
  const out: TokenInfo[] = []
  for (const block of body.matchAll(/```\n([\s\S]*?)```/g)) {
    // The group is the nearest heading or "Label:" line above the block.
    const above = body.slice(0, block.index).trimEnd().split("\n").reverse()
    const label = above.find((l) => /^#{2,4} |:$/.test(l.trim())) ?? from
    const group =
      kind === "required"
        ? label
            .replace(/^#+\s*/, "")
            .replace(/:$/, "")
            .trim()
        : kind === "optional"
          ? "Optional — generic slots"
          : "Optional — domain slots (app-owned)"
    for (const [n] of (block[1] as string).matchAll(/--[a-z0-9-]+/g))
      if (!out.some((t) => t.name === n)) out.push({ name: n, kind, group })
  }
  return out
}
const tokens = [
  ...contractSection("## Required — color", "## Optional", "required"),
  ...contractSection("## Optional", "Domain — ", "optional"),
  ...contractSection("Domain — ", "## Not part of the contract", "domain"),
]
const counted = CONTRACT.match(/\*\*(\d+) required, (\d+) optional\.\*\*/)
const contractCounts = { required: Number(counted?.[1]), optional: Number(counted?.[2]) }

/** A regex for the utility classes that resolve through a contract variable. */
function utilityRe(v: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const direct = `var\\(${esc(v)}\\)`
  const end = "(?![\\w-])"
  let util: string
  if (v.startsWith("--color-"))
    util = `(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|outline|divide|from|via|to|shadow|accent|caret|placeholder|decoration)-${esc(v.slice(8))}${end}`
  else if (v === "--radius") util = `rounded${end}`
  else if (v.startsWith("--radius-")) util = `rounded(?:-[trblse]{1,2})?-${esc(v.slice(9))}${end}`
  else if (v === "--spacing")
    util = `(?:^|[\\s"'\`:])-?(?:h|w|size|gap(?:-[xy])?|p[xytrblse]?|m[xytrblse]?|space-[xy]|min-[hw]|max-[hw]|top|left|right|bottom|inset(?:-[xy])?|translate-[xy])-\\d`
  else if (v.startsWith("--font-weight-")) util = `font-${esc(v.slice(14))}${end}`
  else util = `${esc(v.slice(2))}${end}` // --text-sm -> text-sm, --shadow-md, --font-sans, --ease-out, --leading-display
  return new RegExp(`${util}|${direct}`)
}

// ---------------------------------------------------------------- components

const SHOWCASE = existsSync(join(ROOT, "apps/showcase/src/app.tsx"))
  ? read("apps/showcase/src/app.tsx")
  : ""
const pascal = (kebab: string) => kebab.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase())

/** Top-level `key: value` pairs of an object literal's body text. */
function objectEntries(body: string): [string, string][] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < body.length && body[i] !== ch; i++) if (body[i] === "\\") i++
    } else if (ch === "/" && body[i + 1] === "/") {
      while (i < body.length && body[i] !== "\n") i++
    } else if ("{([".includes(ch as string)) depth++
    else if ("})]".includes(ch as string)) depth--
    else if (ch === "," && depth === 0) {
      parts.push(body.slice(start, i))
      start = i + 1
    }
  }
  parts.push(body.slice(start))
  const out: [string, string][] = []
  for (const p of parts) {
    const clean = p.replace(/^\s*\/\/.*$/gm, "").trim()
    const m = /^(["']?)([\w@/.-]+)\1\s*:\s*([\s\S]*)$/.exec(clean)
    if (m) out.push([m[2] as string, (m[3] as string).trim()])
  }
  return out
}
const innerOf = (text: string, key: string): string | null => {
  const m = new RegExp(`\\b${key}\\s*:\\s*\\{`).exec(text)
  if (!m) return null
  const open = m.index + m[0].length - 1
  return text.slice(open + 1, matchClose(text, open))
}

function cvaOf(src: string): CvaInfo[] {
  const out: CvaInfo[] = []
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*cva\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1
    const call = src.slice(open, matchClose(src, open) + 1)
    const variants: Record<string, string[]> = {}
    for (const [k, v] of objectEntries(innerOf(call, "variants") ?? ""))
      variants[k] = objectEntries(v.replace(/^\{|\}$/g, "")).map(([name]) => name)
    const defaults: Record<string, string> = {}
    for (const [k, v] of objectEntries(innerOf(call, "defaultVariants") ?? ""))
      defaults[k] = v.replace(/^["']|["']$/g, "")
    out.push({ name: m[1] as string, variants, defaults })
  }
  return out
}

function exampleFor(
  importPath: string,
  values: string[],
  main: string,
  props: string | undefined,
): string {
  const importLine = `import { ${values.join(", ")} } from "${importPath}"`
  // The first one-line use, else the first use.
  const oneLine = new RegExp(`^[ \\t]*<${main}[\\s>/][^\\n]*(?:/>|</${main}>)[ \\t]*$`, "m").exec(
    SHOWCASE,
  )
  if (oneLine) return `${importLine}\n\n${oneLine[0].trim()}`
  const at = SHOWCASE.search(new RegExp(`<${main}[\\s>/]`))
  if (at < 0) return `${importLine}\n\n// ${main}(${props ?? ""})\n<${main} />`
  const lines = SHOWCASE.slice(SHOWCASE.lastIndexOf("\n", at) + 1).split("\n")
  const indent = /^\s*/.exec(lines[0] as string)?.[0].length ?? 0
  const take: string[] = []
  // Up to the closing tag at the same indent; the cap only guards a
  // malformed source (16 used to cut real examples off mid-component).
  for (const l of lines.slice(0, 200)) {
    take.push(l.slice(indent))
    if (take.length > 1 && (/^\s*$/.test(l) || (/^\s*/.exec(l)?.[0].length ?? 0) <= indent)) break
    if (take.length === 1 && new RegExp(`(/>|</${main}>)\\s*$`).test(l)) break
  }
  return `${importLine}\n\n${take.join("\n").trim()}`
}

/** The leading `//` comment block (after "use client") and its `// Recipe:` line. */
function headerOf(src: string): { summary: string; recipe: string[] } {
  const lines = src.replace(/^"use client"\s*/, "").split("\n")
  const block: string[] = []
  for (const l of lines) {
    if (!l.startsWith("//")) break
    block.push(l.replace(/^\/\/\s?/, ""))
  }
  const recipeLine = block.find((l) => l.startsWith("Recipe:"))
  return {
    summary: block
      .filter((l) => l !== recipeLine)
      .join(" ")
      .trim(),
    recipe: recipeLine
      ? [...new Set(recipeLine.slice(7).match(/\b[a-z]+(?:-[a-z]+)*\b/g) ?? [])].filter(
          (w) => !["adds", "on", "phones"].includes(w),
        )
      : [],
  }
}

const components: ComponentInfo[] = []
{
  const ui = pkgJson("ui")
  for (const [sub, target] of Object.entries(ui.exports ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (!/^\.\/(components|domain|screens)\//.test(sub)) continue
    const abs = sourceOf("ui", target)
    if (!abs) continue
    const src = readFileSync(abs, "utf8")
    const name = sub.split("/").pop() as string
    const importPath = `${ui.name}${sub.slice(1)}`
    const found = moduleSymbols(abs)
    const exports = found.map((f) => f.name)
    const values = found
      .filter((f) => !/^(type|interface)$/.test(symbolInfo(f).kind))
      .map((f) => f.name)
    const props: Record<string, string> = {}
    for (const e of values.filter((x) => /^[A-Z]/.test(x))) {
      const m = new RegExp(`function\\s+${e}\\s*(?:<[^(]*>)?\\(`).exec(src)
      if (!m) continue
      const open = m.index + m[0].length - 1
      props[e] = src
        .slice(open + 1, matchClose(src, open))
        .replace(/\s+/g, " ")
        .trim()
    }
    const propTypes = [...src.matchAll(/^(?:export\s+)?(interface|type)\s+\w*Props\b/gm)].map((m) =>
      signatureAt(src, m.index ?? 0, m[1] as string),
    )
    const main = values.includes(pascal(name))
      ? pascal(name)
      : (values.find((e) => /^[A-Z]/.test(e) && props[e] !== undefined) ?? pascal(name))
    components.push({
      name,
      importPath,
      source: rel(abs),
      exports,
      props,
      propTypes,
      cva: cvaOf(src),
      tokens: tokens.filter((t) => utilityRe(t.name).test(src)).map((t) => t.name),
      example: exampleFor(importPath, values, main, props[main]),
      domain: sub.startsWith("./domain/"),
      ...headerOf(src),
    })
  }
}

// ---------------------------------------------------------------- themes

const themes: ThemeInfo[] = []
{
  const t = pkgJson("tokens")
  const readme = read("packages/tokens/README.md")
  for (const [sub, target] of Object.entries(t.exports ?? {})) {
    if (sub === "./base.css" || typeof target !== "string") continue
    const name = sub.slice(2, -4)
    const file = `packages/tokens/${target.replace("./dist/", "src/")}`
    const css = read(file)
    const description =
      new RegExp(`\\|\\s*\`${name}\\.css\`\\s*\\|\\s*([^|]+)\\|`).exec(readme)?.[1]?.trim() ?? ""
    const overlay = /@import\s+["']\.\/([\w-]+)\.css["']/.exec(css)?.[1] ?? null
    themes.push({
      name,
      file,
      importPath: `${t.name}${sub.slice(1)}`,
      description,
      overlayOf: overlay,
      css,
    })
  }
}

// ---------------------------------------------------------------- recipes

/** A section of a doc: its heading line to the next heading of the same or higher level. */
function section(docName: string, heading: string, shallow = false): string {
  const doc = docs.find((d) => d.name === docName)
  if (!doc) throw new Error(`recipe: no doc "${docName}"`)
  const lines = doc.text.split("\n")
  if (heading === "") {
    // The intro: after the title, before the first ##.
    const start = lines.findIndex((l) => l.startsWith("# ")) + 1
    const end = lines.findIndex((l, i) => i >= start && l.startsWith("## "))
    return lines
      .slice(start, end < 0 ? undefined : end)
      .join("\n")
      .trim()
  }
  const start = lines.findIndex((l) => /^#{2,4} /.test(l) && l.replace(/^#+\s*/, "") === heading)
  if (start < 0) throw new Error(`recipe: "${docName}" has no heading "${heading}"`)
  const level = /^#+/.exec(lines[start] as string)?.[0].length ?? 2
  let inFence = false
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if ((lines[i] as string).startsWith("```")) inFence = !inFence
    const h = inFence ? null : /^(#+) /.exec(lines[i] as string)
    if (h && (shallow || (h[1] as string).length <= level)) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join("\n").trim()
}

type Ref = [doc: string, heading: string, shallow?: boolean]
type RecipeSpec = Omit<Recipe, "steps"> & { refs: Ref[] }
// Authored here: which doc sections make up each job, and how to check it.
// The steps themselves are the docs' own text and code, so they cannot drift.
const RECIPES: RecipeSpec[] = [
  {
    id: "add-auth",
    title: "Add authentication (passcode gate, sessions, Better Auth)",
    keywords: ["auth", "login", "session", "passcode", "better-auth", "sign in", "user"],
    install: ["@dobbykit/server", "hono"],
    refs: [
      ["server", "Modules"],
      ["server", "Passcode gate"],
      ["server", "User system"],
      ["server", 'CSRF: turn it on with `sameSite: "none"`'],
    ],
    verify: [
      "check_app: CSRF is wired before cookie-reading routes",
      "bun run test && bun run typecheck",
    ],
  },
  {
    id: "add-rate-limit",
    title: "Add rate limiting (memory, Durable Object, Upstash)",
    keywords: ["rate limit", "ratelimit", "throttle", "429", "durable object", "abuse"],
    install: ["@dobbykit/server", "hono"],
    refs: [
      ["server", "Middleware", true],
      ["server", "Rate limiting has a pluggable store, on purpose"],
    ],
    verify: [
      "check_app (runs dobby-kit-doctor's Durable Object checks)",
      "npx --package @dobbykit/server dobby-kit-doctor in the Worker's directory",
    ],
  },
  {
    id: "add-csrf",
    title: "Add CSRF protection",
    keywords: ["csrf", "cross-site", "origin", "samesite", "cookie"],
    install: ["@dobbykit/server", "hono"],
    refs: [
      ["server", "Middleware", true],
      ["server", 'CSRF: turn it on with `sameSite: "none"`'],
    ],
    verify: ["check_app: csrf finding is gone"],
  },
  {
    id: "add-error-envelope",
    title: "Add the error envelope and request validation",
    keywords: ["error", "envelope", "validation", "parseBody", "errorHandler", "zod", "400", "500"],
    install: ["@dobbykit/server", "@dobbykit/lib", "hono", "zod"],
    refs: [
      ["server", "HTTP — error envelope and validation"],
      ["lib", "The contract"],
    ],
    verify: ["check_app: errorHandler is wired with onError"],
  },
  {
    id: "add-env",
    title: "Add Workers-safe env configuration",
    keywords: ["env", "environment", "config", "secrets", "process.env", "wrangler vars"],
    install: ["@dobbykit/server", "zod"],
    refs: [["server", "Env — Workers-safe configuration"]],
    verify: ["check_app: no env read at module scope; env schema matches wrangler vars"],
  },
  {
    id: "add-api-client",
    title: "Add the typed API client (and TanStack Query)",
    keywords: [
      "api client",
      "fetch",
      "client",
      "tanstack query",
      "react query",
      "frontend",
      "timeout",
      "streaming",
      "sse",
      "ndjson",
    ],
    install: ["@dobbykit/lib"],
    refs: [
      ["lib", "Use"],
      ["lib", "The contract"],
    ],
    verify: ["bun run typecheck"],
  },
  {
    id: "add-web-push",
    title: "Add web push and other notifications",
    keywords: ["push", "web push", "notification", "vapid", "email", "telegram", "notify"],
    install: ["@dobbykit/server"],
    refs: [["server", "Notifications and reporting"]],
    verify: ["bun run test"],
  },
  {
    id: "add-ai-extraction",
    title: "Add AI extraction with a budget",
    keywords: [
      "ai",
      "llm",
      "extract",
      "extraction",
      "budget",
      "structured output",
      "model",
      "classifier",
      "cache",
      "persistent cache",
      "kv",
      "cost saved",
    ],
    install: ["@dobbykit/ai", "zod", "ai"],
    refs: [
      ["ai", ""],
      ["ai", "Persistent caches"],
      ["ai", "Budgets across isolates"],
      ["ai", "Testing without network or spend"],
      ["ai", "Errors"],
    ],
    verify: ["test with the fake provider (no network, no spend)"],
  },
  {
    id: "add-ai-chat",
    title: "Add AI chat, tool loops, embeddings or grounded answers",
    keywords: [
      "chat",
      "streaming",
      "usechat",
      "tools",
      "tool calling",
      "agent",
      "embeddings",
      "search",
      "rag",
      "grounding",
      "citations",
      "token usage",
    ],
    install: ["@dobbykit/ai", "zod", "ai", "@ai-sdk/react"],
    refs: [
      ["ai", "Usage reporting"],
      ["ai", "Tool loops"],
      ["ai", "Streaming chat"],
      ["ai", "Embeddings and search"],
      ["ai", "Grounded answers"],
      ["ai", "Testing the helpers"],
    ],
    verify: ["test with the mock models from ai/test (no network)"],
  },
  {
    id: "payments",
    title: "Take payments (Razorpay, Stripe, UPI and more) with a webhook inbox and ledger",
    keywords: [
      "payments",
      "payment",
      "checkout",
      "refund",
      "razorpay",
      "stripe",
      "upi",
      "webhook",
      "ledger",
      "reconciliation",
      "gateway",
    ],
    install: ["@dobbykit/payments"],
    refs: [
      ["payments", "Capability matrix"],
      ["payments", "Quick start", true],
      ["payments", "Webhook inbox"],
      ["payments", "Storage"],
      ["payments", "Reconciliation"],
      ["payments", "Agent tools"],
    ],
    verify: ["bun test (conformance suite)", "reconcile a settled day: mismatches is empty"],
  },
  {
    id: "add-growth",
    title: "Add a waitlist, invites, referrals, onboarding, changelog and feedback",
    keywords: [
      "growth",
      "waitlist",
      "invite",
      "invites",
      "referral",
      "referrals",
      "onboarding",
      "changelog",
      "feedback",
    ],
    install: ["@dobbykit/db", "drizzle-orm"],
    refs: [["db", "Growth: waitlist, invites, referrals, onboarding, changelog, feedback"]],
    verify: ["bun run test", "accept the same invite twice: the second gets already: true or used"],
  },
  {
    id: "add-realtime",
    title: "Add real-time: presence, live updates and shared state per record",
    keywords: [
      "realtime",
      "real-time",
      "websocket",
      "websockets",
      "presence",
      "live updates",
      "typing indicator",
      "who is viewing",
      "durable object",
      "shared state",
      "collaboration",
      "avatar stack",
    ],
    install: ["@dobbykit/server", "@dobbykit/ui"],
    refs: [
      ["server", "Real-time: presence, live updates, shared state"],
      ["ui", "Real-time"],
    ],
    verify: [
      "two browser tabs on one record: each shows the other in the AvatarStack, and typing shows in the other",
      "a user of another org joining the same channel name sees neither tab nor their events",
      "bun run test",
    ],
  },
  {
    id: "add-workflows",
    title: "Add durable workflows with human approval steps",
    keywords: [
      "workflow",
      "workflows",
      "durable",
      "approval",
      "approve",
      "multi-step",
      "long-running",
      "saga",
      "wait for event",
      "sleep",
      "tick",
      "cron trigger",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "hono", "drizzle-orm"],
    refs: [
      ["db", "Workflows: durable runs with approval steps"],
      ["server", "Workflow routes"],
    ],
    verify: [
      "bun run test",
      "start a run, POST /runs/:id/steps/approval/approve as a listed approver, tick(): GET /runs/:id is completed; a second approve answers 409",
      "two runners calling tick() at once never run the same step twice",
    ],
  },
  {
    id: "add-collab",
    title: "Add comments, @mentions, an activity timeline and version history to records",
    keywords: [
      "comments",
      "comment",
      "mention",
      "mentions",
      "@mention",
      "activity",
      "timeline",
      "activity feed",
      "version history",
      "versions",
      "undo",
      "restore",
      "diff",
      "collaboration",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "@dobbykit/ui", "hono", "drizzle-orm"],
    refs: [
      ["db", "Comments, mentions, activity and version history"],
      ["server", "Comments, mentions, activity and history routes"],
    ],
    verify: [
      "bun run test",
      "a member of another org gets 404 from GET /api/collab/tasks/:id/comments for your task",
      "mention someone, edit the comment twice: they get one inbox item and one email",
      "change a field, POST /undo with the version you saw: 200; again with the old version: 409",
    ],
  },
  {
    id: "add-data-editing",
    title: "Add data editing: CSV import, an editable grid and a rich text editor",
    keywords: [
      "csv",
      "csv import",
      "import",
      "bulk insert",
      "bulk import",
      "spreadsheet",
      "paste",
      "editable grid",
      "data grid",
      "inline editing",
      "rich text",
      "rich text editor",
      "wysiwyg",
      "contenteditable",
      "sanitize",
      "sanitise",
      "xss",
    ],
    install: ["@dobbykit/ui", "@dobbykit/server", "@dobbykit/db", "zod"],
    refs: [
      ["ui", "Data editing"],
      ["db", "Bulk import"],
      ["server", "Rich text sanitiser"],
    ],
    verify: [
      "bun run test",
      "import the same CSV twice: the second report has inserted 0 and every row skipped",
      "paste a block from a spreadsheet into the grid, then make onChange throw: the cells revert and show the error",
      "paste <img src=x onerror=alert(1)> into the editor and POST it: the stored body has no raw tag",
    ],
  },
  {
    id: "add-india",
    title: "Add India basics: UPI links, GST invoices, DPDP consent and data requests",
    keywords: [
      "india",
      "upi",
      "gst",
      "gstin",
      "invoice",
      "hsn",
      "sac",
      "dpdp",
      "consent",
      "erasure",
      "privacy",
    ],
    install: ["@dobbykit/payments", "@dobbykit/db", "drizzle-orm"],
    refs: [
      ["payments", "UPI intents"],
      ["payments", "GST invoices"],
      ["db", "DPDP: consent and data requests"],
      ["db", "Sequences"],
    ],
    verify: ["bun run test", "an invoice to another state shows IGST only"],
  },
  {
    id: "add-analytics",
    title:
      "Add analytics (Cloudflare, or events in your database with sessions, queries and answers)",
    keywords: [
      "analytics",
      "events",
      "tracking",
      "pageview",
      "analytics engine",
      "beacon",
      "sessions",
      "identify",
      "funnel",
      "retention",
      "headline",
    ],
    install: ["@dobbykit/lib", "@dobbykit/server"],
    refs: [
      ["analytics", "Tier 1 — invite, gift and marketing sites"],
      ["analytics", "Tier 2 — products wanting custom events"],
      ["analytics", "Sessions and identify"],
      ["analytics", "Store events in your database"],
      ["analytics", "Ask questions"],
      ["analytics", "Answers, not dashboards"],
      ["analytics", "Things that bite"],
    ],
    verify: [
      "check_app: the ingest route is rate limited",
      "a client-sent userId is dropped unless registerIngest has a userId resolver",
    ],
  },
  {
    id: "add-portability-adapters",
    title: "Run off Cloudflare: KV, queue, blob and defer adapters",
    keywords: [
      "portability",
      "adapter",
      "node",
      "bun",
      "docker",
      "upstash",
      "supabase",
      "kv",
      "queue",
      "blob",
      "r2",
    ],
    install: ["@dobbykit/server"],
    refs: [["server", "Portability adapters"]],
    verify: ["bun run test"],
  },
  {
    id: "add-jobs",
    title: "Add background jobs: retries, schedules, steps, events",
    keywords: [
      "jobs",
      "background",
      "queue",
      "worker",
      "retry",
      "cron",
      "schedule",
      "workflow",
      "qstash",
      "dead letter",
    ],
    install: ["@dobbykit/server", "zod"],
    refs: [
      ["server", "Jobs"],
      ["server", "Wiring: Cloudflare (Queues + KV + cron trigger)"],
      ["server", "Wiring: Upstash (QStash + Redis), any fetch runtime"],
      ["server", "Wiring: Docker / Node / Bun, one container"],
    ],
    verify: ["test with createTestJobs and runAll; bun run test"],
  },
  {
    id: "add-uploads",
    title: "Add file uploads: presigned, checked, per user",
    keywords: ["upload", "uploads", "file", "storage", "presign", "s3", "r2", "image", "quota"],
    install: ["@dobbykit/server", "@dobbykit/ui"],
    refs: [["server", "Storage"]],
    verify: ["try a renamed file and an oversize file: both refused; bun run test"],
  },
  {
    id: "add-db",
    title: "Add a database (D1, SQLite, Postgres) with kit-db",
    keywords: [
      "database",
      "db",
      "drizzle",
      "d1",
      "sqlite",
      "postgres",
      "money",
      "encrypted",
      "outbox",
      "idempotency",
      "ai cache",
      "scoped",
      "agent tools",
    ],
    install: ["@dobbykit/db", "drizzle-orm", "zod"],
    refs: [
      ["db", "Quick start"],
      ["db", "Money"],
      ["db", "Encrypted fields"],
      ["db", "Per-user scope and soft delete"],
      ["db", "Transactional outbox"],
      ["db", "Idempotency keys"],
      ["db", "AI answer cache"],
      ["db", "Tools for AI agents"],
      ["db", "Errors"],
    ],
    verify: [
      "bun run test; call tools/list and confirm only read tools appear unless allowWrites is set",
    ],
  },
  {
    id: "publish-an-api",
    title: "Publish an API: OpenAPI, docs, outbound webhooks and caching",
    keywords: [
      "openapi",
      "swagger",
      "api docs",
      "public api",
      "publish an api",
      "webhooks",
      "outbound webhooks",
      "delivery log",
      "standard webhooks",
      "etag",
      "cache-control",
      "stale-while-revalidate",
      "vary",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "@dobbykit/lib", "hono", "zod"],
    refs: [
      ["server", "OpenAPI from the validators"],
      ["server", "Outbound webhooks"],
      ["db", "Outbound webhooks"],
      ["lib", "Webhooks: Standard Webhooks signatures"],
      ["server", "HTTP caching"],
    ],
    verify: [
      "GET /openapi.json is OpenAPI 3.1 with every route and the Error envelope; GET /docs renders it",
      "a delivery verifies with verifyWebhook on the receiver; a 500 is retried by drainOutbox with the same webhook-id",
      "a GET with the ETag in If-None-Match answers 304; per-user routes send Cache-Control: private and Vary: Cookie, Authorization",
    ],
  },
  {
    id: "add-plans",
    title: "Add plans, entitlements, usage limits and feature flags (kit-db)",
    keywords: [
      "plans",
      "pricing",
      "entitlements",
      "subscription",
      "billing",
      "limits",
      "quota",
      "usage",
      "credits",
      "feature flags",
      "flags",
      "rollout",
      "app store",
      "google play",
      "in-app purchase",
      "restore purchases",
      "revenuecat",
    ],
    install: ["@dobbykit/db", "drizzle-orm"],
    refs: [
      ["db", "Plans and entitlements"],
      ["db", "App Store, Google Play and restore"],
      ["db", "Feature flags"],
    ],
    verify: [
      "bun run test; replay a subscription event twice and confirm the second returns the stored result",
      "call tools/list and confirm grant_feature, set_plan and set_flag appear only with allowWrites",
    ],
  },
  {
    id: "add-monetisation",
    title:
      "Add offerings, remote paywalls, the Customer Center and identity merge (RevenueCat-style)",
    keywords: [
      "offerings",
      "offering",
      "paywall",
      "remote paywall",
      "placement",
      "customer center",
      "cancel subscription",
      "refund request",
      "retention offer",
      "identity merge",
      "anonymous user",
      "customer timeline",
      "monetisation",
      "monetization",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "hono", "drizzle-orm"],
    refs: [
      ["db", "Offerings and remote paywalls"],
      ["db", "Customer timeline"],
      ["db", "Identity merge"],
      ["db", "Customer Center"],
      ["db", "Pricing experiments"],
      ["server", "Monetisation routes"],
    ],
    verify: [
      "bun run test; GET /offerings/:placement returns the paywall, and publishing a new version changes it with no app release",
      "link a running pricing experiment on a placement: the same subject gets the same offering on every GET /offerings/:placement, one exposure row each, and GET /pricing/:experiment attributes a purchase recorded after that exposure to its variant",
      "merge the same anonymous id twice and into two accounts at once: one account gets the plan, once; the other merge is refused",
      "deliver a store notification twice: the customer timeline gains one entry",
    ],
  },
  {
    id: "add-abuse-protection",
    title: "Add bot checks, disposable-email blocking and AI spend caps",
    keywords: [
      "abuse",
      "bot",
      "bots",
      "captcha",
      "turnstile",
      "hcaptcha",
      "disposable email",
      "throwaway email",
      "temporary email",
      "spam signups",
      "ai spend",
      "ai cost",
      "spend cap",
      "usage cap",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "@dobbykit/ai", "hono", "drizzle-orm"],
    refs: [
      ["server", "Bot checks"],
      ["server", "Disposable email"],
      ["db", "AI spend caps"],
      ["server", "AI spend routes"],
    ],
    verify: [
      "bun run test; POST to sign-up without a captcha token is 400 CAPTCHA_REQUIRED, with CAPTCHA_TEST_PASS in test mode it passes",
      "sign up as someone@mailinator.com: 400 DISPOSABLE_EMAIL",
      "set a user's daily cap to 0 in the admin screen: their next AI request is 429 AI_SPEND_CAP_EXCEEDED",
    ],
  },
  {
    id: "add-experiments",
    title: "Add A/B experiments, a status page and maintenance mode",
    keywords: [
      "experiment",
      "experiments",
      "a/b test",
      "ab test",
      "split test",
      "variant",
      "conversion",
      "significance",
      "status page",
      "incident",
      "uptime",
      "maintenance",
      "maintenance mode",
      "pricing experiment",
      "price test",
      "incidents admin",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "hono", "drizzle-orm"],
    refs: [
      ["db", "Experiments"],
      ["db", "Pricing experiments"],
      ["db", "Status page and maintenance"],
      ["server", "Experiment routes"],
      ["server", "Status page and maintenance mode"],
    ],
    verify: [
      "bun run test; the same subject gets the same variant on every call, and expose records it once",
      "results show per-variant exposures and conversions; rollout gives every subject the winner",
      "pricing: with fixture purchases, GET /pricing/:experiment shows the conversion, trial conversion and revenue per exposed user you worked out by hand, ltv.estimate is true, and POST /pricing/:experiment/rollout makes the winner's offering what GET /offerings/:placement serves to everyone, with the experiment rolled_out",
      "the status admin: turn maintenance on with a message and until (API answers 503 MAINTENANCE), post an incident update and resolve it; a resolved incident refuses a further update with 409",
      "with maintenance on, an API route answers 503 with Retry-After and code MAINTENANCE while /health and admins pass",
    ],
  },
  {
    id: "add-subscription-charts",
    title:
      "Add subscription charts, offers (free trial, intro, win-back), promotional entitlements and Apple refund requests",
    keywords: [
      "mrr",
      "subscription charts",
      "churn",
      "trial conversion",
      "paywall conversion",
      "revenue chart",
      "free trial",
      "intro offer",
      "win-back",
      "promotional entitlement",
      "consumption request",
      "audiences",
      "csv export",
    ],
    install: [
      "@dobbykit/server",
      "@dobbykit/db",
      "@dobbykit/ui",
      "recharts",
      "hono",
      "drizzle-orm",
    ],
    refs: [
      ["db", "Subscription charts"],
      ["db", "Offers"],
      ["db", "Promotional entitlements"],
      ["db", "Apple refund requests (CONSUMPTION_REQUEST)"],
      ["server", "Monetisation routes"],
    ],
    verify: [
      "bun run test; GET /charts?from=&to= for a month of fixture events gives the MRR, churn and trial conversion you worked out by hand, and GET /charts/csv downloads one row per day",
      "publish a win-back offer with lapsedDays 30: GET /offerings/:placement hides it from a subscriber and from a customer lapsed 29 days, shows it at 30, and POST /offerings/:placement/redeem twice gives one 200 and one 409 OFFER_REFUSED",
      "grant a promotional plan for 1 day from admin: the plan is on, the timeline shows it, and a day later the plan is off with an expiration entry and nothing run",
      "deliver a CONSUMPTION_REQUEST for a customer without consent: nothing is sent to Apple; with consent, one PUT with customerConsented true",
    ],
  },
  {
    id: "add-funnels",
    title:
      "Add web-to-app funnels: hosted checkout, Apple Pay / Google Pay, URL discounts and app redemption",
    keywords: [
      "funnel",
      "funnels",
      "web to app",
      "web-to-app",
      "hosted checkout",
      "checkout page",
      "redemption link",
      "redeem",
      "discount code",
      "coupon",
      "apple pay",
      "google pay",
      "express checkout",
    ],
    install: ["@dobbykit/server", "@dobbykit/db", "@dobbykit/payments", "hono", "drizzle-orm"],
    refs: [
      ["db", "Funnels and checkout"],
      ["db", "URL discounts"],
      ["db", "Redemption"],
      ["db", "Funnel analytics"],
      ["server", "Funnel routes"],
    ],
    verify: [
      "bun run test; complete a fake Stripe checkout and deliver its webhook twice: the anonymous buyer gets the plan once, and a forged webhook grants nothing",
      "redeem the same link as two accounts at once: one gets the plan, the other is 409 REDEEM_REFUSED; an expired token is 400 BAD_TOKEN",
      "start checkouts past a code's maxRedemptions concurrently: exactly that many succeed",
    ],
  },
  {
    id: "add-mcp-tools",
    title: "Add MCP tools to an app",
    keywords: ["mcp", "tools", "model context protocol", "agent", "defineTool", "stdio"],
    install: ["@dobbykit/server", "@modelcontextprotocol/server", "zod"],
    refs: [
      ["server", "MCP servers", true],
      ["server", "stdio"],
      ["server", "Errors"],
      ["server", "zod: one copy, 4.2 or later"],
    ],
    verify: ["call tools/list from an MCP client; bun run test"],
  },
  {
    id: "mcp-by-default",
    title: "Expose an app to agents: routes as tools, per-user tools, approvals",
    keywords: [
      "mcp",
      "routes as tools",
      "appTools",
      "asTool",
      "approval",
      "approve",
      "pending approval",
      "per-user tools",
      "visible",
      "agent",
    ],
    install: ["@dobbykit/server", "@modelcontextprotocol/server", "hono", "zod"],
    refs: [
      ["server", "Apps inside agents"],
      ["create-dobby-kit", "`--platform api`: a Hono API on the runtime you pick"],
    ],
    verify: [
      "tools/list shows each zValidator route; a write answers APPROVAL_PENDING or APPROVAL_REQUIRED until approved",
      "bun run test && bun run typecheck",
    ],
  },
  {
    id: "add-oauth",
    title: "Protect an API or MCP endpoint with OAuth 2.1 (resource server)",
    keywords: ["oauth", "token", "jwt", "jwks", "bearer", "scope", "resource server"],
    install: ["@dobbykit/server", "hono"],
    refs: [["server", "OAuth 2.1 resource server"]],
    verify: ["bun run test"],
  },
  {
    id: "add-logging",
    title: "Add structured logging and Sentry",
    keywords: ["log", "logging", "logger", "sentry", "observability", "errors"],
    install: ["@dobbykit/server"],
    refs: [["server", "Logging", true]],
    verify: ["bun run test"],
  },
  {
    id: "add-component-source",
    title: "Own a component's code: copy kit-ui source into the app, upgrade later",
    keywords: [
      "copy",
      "own the code",
      "eject",
      "source",
      "dobby-kit add",
      "dobby-kit upgrade",
      "customise",
      "fork component",
    ],
    // The CLI runs through bunx, so it is not installed; these are what every copy imports.
    install: ["@dobbykit/tokens", "clsx", "tailwind-merge"],
    refs: [
      ["cli", "Add a component"],
      ["cli", "Configuration"],
      ["cli", "Upgrade"],
    ],
    verify: [
      "bunx @dobbykit/cli list shows the item as added; bun run typecheck passes with the copies",
      "after bunx @dobbykit/cli upgrade: no <<<<<<< markers left (grep), then bun run lint, typecheck and test",
    ],
  },
  {
    id: "add-tests",
    title: "Test an app: fake providers, Playwright across themes, dev overlay, demo mode",
    keywords: [
      "test",
      "testing",
      "fake",
      "mock",
      "playwright",
      "e2e",
      "visual regression",
      "screenshot",
      "demo mode",
      "offline",
      "dev overlay",
      "outbox",
    ],
    // kit-test is `private: true` (not on npm yet), so it is not in the install line.
    install: ["@playwright/test"],
    refs: [
      ["test", "Fake providers", true],
      ["test", "Payments"],
      ["test", "Notifications"],
      ["test", "Playwright"],
      ["test", "Dev overlay"],
      ["test", "Demo mode"],
    ],
    verify: [
      "bun run test with the fakes; npx playwright test --update-snapshots once, then npx playwright test",
      "a production build (vite build) contains no 'Dobby Kit dev overlay' string",
    ],
  },
  {
    id: "add-backend-module",
    title: "Wire auth, a database, payments, notifications or an admin API into an api app",
    keywords: [
      "dobby-kit add auth",
      "backend module",
      "wire",
      "payments",
      "notifications",
      "admin api",
      "database",
      "codemod",
      "migrate",
    ],
    // kit-cli is `private: true`; the module's other packages are installed by dobby-kit add.
    install: ["@dobbykit/server", "hono", "zod"],
    refs: [
      ["cli", "Add a backend module"],
      ["cli", "Codemods"],
    ],
    verify: [
      "src/app.ts has the module's .route(...) once and src/env.ts its keys; bun run typecheck passes",
      "bunx @dobbykit/cli upgrade --dry-run shows codemod diffs before they are applied",
    ],
  },
  {
    id: "add-theme",
    title: "Make a theme",
    keywords: ["theme", "tokens", "css variables", "design", "colors", "dark mode"],
    install: ["@dobbykit/tokens"],
    refs: [
      ["tokens", "Make your own theme"],
      ["contributing", "Add a theme"],
      ["contract", "Required — color"],
    ],
    verify: ["check_theme with the theme's CSS"],
  },
]
const recipes: Recipe[] = RECIPES.map(({ refs, ...r }) => ({
  ...r,
  steps: refs.map(([doc, heading, shallow]) => ({
    title: heading || (docs.find((d) => d.name === doc)?.title ?? doc),
    source: `dobbykit://docs/${doc}`,
    markdown: section(doc, heading, shallow),
  })),
}))

// ---------------------------------------------------------------- scaffold

const CSA = read("packages/create-dobby-kit/src/index.ts")
function objectConst(name: string): Record<string, string> {
  const m = new RegExp(`const ${name} = \\{`).exec(CSA)
  if (!m) throw new Error(`create-dobby-kit lost ${name}`)
  const open = m.index + m[0].length - 1
  return Object.fromEntries(
    objectEntries(CSA.slice(open + 1, matchClose(CSA, open))).map(([k, v]) => [
      k,
      v.replace(/^"|"$/g, ""),
    ]),
  )
}
function scripts(kind: "api" | "web"): Record<string, string> {
  const m = /scripts:\s*template === "api"\s*\?\s*\{/.exec(CSA)
  if (!m) throw new Error("create-dobby-kit lost its scripts")
  const apiOpen = m.index + m[0].length - 1
  const apiClose = matchClose(CSA, apiOpen)
  const webOpen = CSA.indexOf("{", apiClose + 1)
  const [open, close] = kind === "api" ? [apiOpen, apiClose] : [webOpen, matchClose(CSA, webOpen)]
  const own = Object.fromEntries(
    objectEntries(CSA.slice(open + 1, close)).map(([k, v]) => [k, v.replace(/^"|"$/g, "")]),
  )
  // The api scripts spread the target's own first; the index mirrors the default target.
  return kind === "api" ? { ...apiTarget("scripts"), ...own } : own
}
/** A field of the default --target (cloudflare) in create-dobby-kit's API_TARGETS. */
function apiTarget(field: "scripts" | "devDeps"): Record<string, string> {
  const t = /^ {2}cloudflare: \{/m.exec(CSA)
  if (!t) throw new Error("create-dobby-kit lost its cloudflare target")
  const tClose = matchClose(CSA, t.index + t[0].length - 1)
  const m = new RegExp(`${field}: \\{`).exec(CSA.slice(t.index, tClose))
  if (!m) return {}
  const open = t.index + m.index + m[0].length - 1
  return Object.fromEntries(
    objectEntries(CSA.slice(open + 1, matchClose(CSA, open))).map(([k, v]) => [
      k,
      v.replace(/^"|"$/g, ""),
    ]),
  )
}
/** What create-dobby-kit copies: the tracked template files, renamed as it renames them. */
// As create-dobby-kit's applyMcp with MCP chosen (its non-interactive default):
// the `_mcp/` overlay is laid on and the `// mcp:begin` / `// mcp:end` markers go.
const dropMcpMarkers = (text: string) => text.replace(/^[ \t]*\/\/ mcp:(begin|end)\n/gm, "")

function templateFiles(dir: string, target?: string): TemplateFile[] {
  const files = execFileSync("git", ["ls-files", dir], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
  // Shared files, then the chosen target's laid over them, as the scaffolder copies.
  const byPath = new Map<string, string>()
  const overlay = `${dir}/_targets/${target}/`
  const mcp = `${dir}/_mcp/`
  for (const f of files.filter((f) => !f.startsWith(`${dir}/_targets/`) && !f.startsWith(mcp)))
    byPath.set(f.slice(dir.length + 1), f)
  if (target) {
    for (const f of files.filter((f) => f.startsWith(overlay)))
      byPath.set(f.slice(overlay.length), f)
    for (const f of files.filter((f) => f.startsWith(mcp))) byPath.set(f.slice(mcp.length), f)
  }
  return [...byPath.keys()].sort().map((path) => ({
    path: path
      .replace(/^_gitignore$/, ".gitignore")
      .replace(/^_dockerignore$/, ".dockerignore")
      .replace(/^_github\//, ".github/"),
    content: target
      ? dropMcpMarkers(read(byPath.get(path) as string))
      : read(byPath.get(path) as string),
  }))
}
const themeNames = /const THEMES = \[([^\]]*)\]/.exec(CSA)?.[1]?.match(/[\w-]+/g) ?? []
// Starter name and its one-line description, as compose.ts lists them.
const COMPOSE = read("packages/create-dobby-kit/src/compose.ts")
const startersBlock = /export const STARTERS = \{([\s\S]*?)\n\} satisfies/.exec(COMPOSE)?.[1] ?? ""
const starters = Object.fromEntries(
  [...startersBlock.matchAll(/^ {2}"?([\w-]+)"?: \{\s*description: "([^"]+)"/gm)].map((m) => [
    m[1],
    m[2],
  ]),
)
if (!starters.full || !starters.blank) throw new Error("create-dobby-kit lost its STARTERS")
const scaffold: DobbyKitIndex["scaffold"] = {
  themes: themeNames,
  starters,
  web: {
    files: templateFiles("packages/create-dobby-kit/template"),
    scripts: scripts("web"),
    dependencies: { ...objectConst("DEPS"), ...objectConst("I18N_DEPS") },
    devDependencies: { ...objectConst("DEV_DEPS"), ...objectConst("PWA_DEV_DEPS") },
  } satisfies ScaffoldTemplate,
  api: {
    // AGENTS.md: the docs pointer and Hono CLI notes create-dobby-kit writes (default target, bun, no subfolder).
    files: [
      ...templateFiles("packages/create-dobby-kit/template-api", "cloudflare"),
      {
        path: "AGENTS.md",
        content: `# __APP_NAME__\n\n${KIT_DOCS}\n\n${honoCliNotes("src/hono-cli.ts", "bunx", "")}`,
      },
    ].sort((a, b) => a.path.localeCompare(b.path)),
    scripts: scripts("api"),
    dependencies: { ...objectConst("API_DEPS"), ...objectConst("MCP_DEPS") },
    devDependencies: {
      ...objectConst("API_DEV_DEPS"),
      ...objectConst("HONO_CLI_DEV_DEPS"),
      ...apiTarget("devDeps"),
    },
  } satisfies ScaffoldTemplate,
}

// ---------------------------------------------------------------- write

const index: DobbyKitIndex = {
  packages,
  docs,
  exports: exportsIndex,
  components,
  themes,
  tokens,
  contractCounts,
  recipes,
  scaffold,
}
const banner =
  "// Generated by scripts/build-index.ts from the repo. Do not edit; `bun run gen` rewrites it.\n"
const outputs: [string, string][] = [
  [
    "index.ts",
    `${banner}import type { DobbyKitIndex } from "../types.js"\n\nexport const INDEX: DobbyKitIndex = ${JSON.stringify(index, null, 1)}\n`,
  ],
  ["doctor-check.ts", `${banner}${read("packages/server/src/doctor/check.ts")}`],
  // The copies sit side by side, so contrast.ts's import of theme.ts is repointed.
  [
    "contrast.ts",
    `${banner}${read("packages/tokens/test/contrast.ts").replace('"../src/theme"', '"./theme.js"')}`,
  ],
  ["theme.ts", `${banner}${read("packages/tokens/src/theme.ts")}`],
]

// Publish only these single-file skills. Keep their bodies out of INDEX and
// let the SDK validate frontmatter and hash the exact text we will serve.
const skillNames = ["scaffold-app", "theme-colors", "upgrade-server", "verify-visuals"]
const skillDir = resolve(import.meta.dirname, "../skills")
const bundles: string[] = []
if (!lstatSync(skillDir).isDirectory()) throw new Error("Expected a skills directory")
for (const name of skillNames) {
  const dir = join(skillDir, name)
  const path = join(dir, "SKILL.md")
  if (!lstatSync(dir).isDirectory() || !lstatSync(path).isFile())
    throw new Error(`Expected a regular skills/${name}/SKILL.md file`)
  const text = readFileSync(path, "utf8")
  const entry = await skillEntry(name, { "SKILL.md": text })
  outputs.push([
    `skill-${name}.ts`,
    `${banner}export const text: string = ${JSON.stringify(text)}\n`,
  ])
  bundles.push(`  { entry: ${JSON.stringify(entry)}, load: () => import("./skill-${name}.js") },`)
}
outputs.push([
  "skills.ts",
  `${banner}import type { BundledSkill } from "../skills.js"\n\nexport const BUNDLED_SKILLS: BundledSkill[] = [\n${bundles.join("\n")}\n]\n`,
])

mkdirSync(OUT, { recursive: true })
for (const [file, text] of outputs) {
  const path = join(OUT, file)
  if (!existsSync(path) || readFileSync(path, "utf8") !== text) writeFileSync(path, text)
}
console.log(
  `index: ${docs.length} docs, ${exportsIndex.length} export paths, ${components.length} components, ${themes.length} themes, ${tokens.length} tokens, ${recipes.length} recipes, ${bundles.length} skills`,
)
