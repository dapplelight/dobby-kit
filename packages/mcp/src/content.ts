/** Reading the generated index: doc sections, search, scaffold files, migration notes. */

import { INDEX } from "./generated/index.js"
import type { Doc, TemplateFile } from "./types.js"

export const doc = (name: string): Doc | undefined => INDEX.docs.find((d) => d.name === name)

export const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")

export type Section = { doc: string; heading: string; level: number; text: string }

/** A doc split at every heading (outside code fences). The intro is heading "". */
export function sections(d: Doc): Section[] {
  const out: Section[] = []
  let cur: Section = { doc: d.name, heading: "", level: 1, text: "" }
  let fence = false
  for (const line of d.text.split("\n")) {
    if (line.startsWith("```")) fence = !fence
    const h = fence ? null : /^(#{1,4}) (.+)$/.exec(line)
    if (h) {
      out.push(cur)
      cur = {
        doc: d.name,
        heading: (h[2] as string).trim(),
        level: (h[1] as string).length,
        text: "",
      }
    }
    cur.text += `${line}\n`
  }
  out.push(cur)
  return out.filter((s) => s.text.trim())
}

/** One section by heading or its slug, with its subsections. */
export function section(d: Doc, heading: string): string | null {
  const all = sections(d)
  const want = heading
    .replace(/^#+\s*/, "")
    .trim()
    .toLowerCase()
  const i = all.findIndex((s) => s.heading.toLowerCase() === want || slug(s.heading) === slug(want))
  if (i < 0) return null
  const level = (all[i] as Section).level
  let text = (all[i] as Section).text
  for (const s of all.slice(i + 1)) {
    if (s.level <= level) break
    text += s.text
  }
  return text.trim()
}

export type SearchHit = {
  kind: "doc" | "export" | "component" | "recipe"
  title: string
  /** `dobbykit://docs/<name>#<slug>`, an import path, or a component/recipe name. */
  ref: string
  snippet: string
  score: number
}

function snippet(text: string, terms: string[]): string {
  const lower = text.toLowerCase()
  const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), text.length)
  const start = Math.max(0, at - 80)
  return `${start ? "…" : ""}${text
    .slice(start, start + 280)
    .replace(/\s+/g, " ")
    .trim()}…`
}

/**
 * Keyword search over doc sections, export symbols, components and recipes.
 * ponytail: term counting, no stemming or ranking model; enough for a few
 * hundred sections. Swap for BM25 if the index grows tenfold.
 */
export function search(query: string, limit = 10): SearchHit[] {
  const terms = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\w@/.-]+/)
        .filter((t) => t.length > 1),
    ),
  ]
  if (!terms.length) return []
  const count = (hay: string, t: string) => Math.min(hay.split(t).length - 1, 10)
  const score = (title: string, body: string, titleWeight = 5) => {
    const tl = title.toLowerCase()
    const bl = body.toLowerCase()
    let s = 0
    let matched = 0
    for (const t of terms) {
      const hit = (tl.includes(t) ? titleWeight : 0) + count(bl, t)
      if (hit) matched++
      s += hit
    }
    return matched ? s * (matched / terms.length) ** 2 : 0
  }
  const hits: SearchHit[] = []
  for (const d of INDEX.docs) {
    for (const s of sections(d)) {
      const sc = score(`${d.title} ${s.heading}`, s.text)
      if (sc)
        hits.push({
          kind: "doc",
          title: `${d.title}${s.heading ? ` › ${s.heading}` : ""}`,
          ref: `dobbykit://docs/${d.name}${s.heading ? `#${slug(s.heading)}` : ""}`,
          snippet: snippet(s.text, terms),
          score: sc,
        })
    }
  }
  for (const e of INDEX.exports) {
    for (const sym of e.symbols) {
      const sc = score(sym.name, `${sym.signature}\n${sym.doc}\n${e.path}`, 8)
      if (sc)
        hits.push({
          kind: "export",
          title: `${sym.name} (${sym.kind})`,
          ref: e.path,
          snippet: (sym.doc || sym.signature).replace(/\s+/g, " ").slice(0, 280),
          score: sc,
        })
    }
  }
  for (const c of INDEX.components) {
    const sc = score(c.name, `${c.exports.join(" ")} ${c.importPath}`, 8)
    if (sc)
      hits.push({
        kind: "component",
        title: c.name,
        ref: c.importPath,
        snippet: c.exports.join(", "),
        score: sc,
      })
  }
  for (const r of INDEX.recipes) {
    const sc = score(`${r.id} ${r.title}`, r.keywords.join(" "), 8)
    if (sc)
      hits.push({
        kind: "recipe",
        title: r.title,
        ref: r.id,
        snippet: `recipe("${r.id}")`,
        score: sc,
      })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

// ------------------------------------------------------------------ scaffold

export const APP_NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/

/** What `create-dobby-kit <name>` writes: its template, renamed and filled in, plus package.json. */
export function scaffoldFiles(
  name: string,
  template: "web" | "api",
  theme: string,
): TemplateFile[] {
  const t = INDEX.scaffold[template]
  const files = t.files.map((f) => ({
    path: f.path,
    content: f.content.replaceAll("__APP_NAME__", name).replaceAll("__THEME__", theme),
  }))
  const pkg = {
    name,
    private: true,
    version: "0.1.0",
    type: "module",
    scripts: t.scripts,
    dependencies: t.dependencies,
    devDependencies: t.devDependencies,
  }
  files.push({ path: "package.json", content: `${JSON.stringify(pkg, null, 2)}\n` })
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export function scaffoldCommand(name: string, template: "web" | "api", theme: string): string {
  return `bunx create-dobby-kit ${name}${template === "api" ? " --template api" : ` --theme ${theme}`}`
}

// ------------------------------------------------------------------ migration

type Version = [number, number, number]
export const VERSION = /^\d+(?:\.\d+){0,2}$/
const parse = (v: string): Version => {
  const [a = 0, b = 0, c = 0] = v.split(".").map(Number)
  return [a, b, c]
}
const cmp = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** `server` and `@dobbykit/server` name one package; legacy `signet-server` works too. */ // legacy-name
export function packageKey(name: string): string {
  return name
    .replace(/^@(?:dapplelight|dobby-ai|dobbykit)\//, "") // legacy-name
    .replace(/^(?:signet|kit)-/, "") // legacy-name
    .replace(/^create-signet-app$/, "create-dobby-kit") // legacy-name
}

// CHANGELOG headings written before the rename use the old names.
const NAMED = "create-(?:dobbykit-app|dobby-kit)|(?<![\\w-])(?:signet|kit)-[a-z]+" // legacy-name

/** Version of every package when this server was built, by short name. */
const BUILT = new Map(INDEX.packages.map((p) => [packageKey(p.name), p.version]))

type Entry = { heading: string; packages: string[]; versions: Record<string, string>; body: string }

/** The packages before the colon, as scripts/bump.ts reads them: `ui (minor), lib: title`. */
function named(heading: string): string[] {
  const names = heading.slice(0, Math.max(0, heading.indexOf(":"))).split(/,|\band\b/)
  return names.flatMap((raw) => {
    const name = raw.replace(/\(.*?\)/g, "").trim()
    if (name === "all packages") return [...BUILT.keys()]
    return BUILT.has(packageKey(name)) ? [packageKey(name)] : []
  })
}

function changelogEntries(): Entry[] {
  const out: Entry[] = []
  for (const s of sections(doc("changelog") as Doc)) {
    if (s.level !== 3) continue
    const versions: Record<string, string> = {}
    for (const m of s.heading.matchAll(new RegExp(`(${NAMED})\\s+(\\d+\\.\\d+\\.\\d+)`, "g")))
      versions[packageKey(m[1] as string)] ??= m[2] as string
    const body = s.text.split("\n").slice(1).join("\n").trim()
    // Written by scripts/changes.ts --stamp when the entry was released.
    const stamp = /^Released in (.+)\.(?:\n|$)/.exec(body)
    for (const m of stamp?.[1]?.matchAll(/([a-z-]+) (\d+\.\d+\.\d+)/g) ?? [])
      versions[m[1] as string] ??= m[2] as string
    // Old headings without a colon name their packages anywhere; after a colon it is only a mention.
    const legacy = s.heading.includes(":") ? [] : [...s.heading.matchAll(new RegExp(NAMED, "g"))]
    const packages = [
      ...new Set([
        ...named(s.heading),
        ...legacy.map((m) => packageKey(m[0])),
        ...Object.keys(versions),
      ]),
    ]
    // Notes about the repo itself name no package.
    if (!packages.length) continue
    out.push({
      heading: s.heading,
      packages,
      versions,
      body: stamp ? body.slice(stamp[0].length).trim() : body,
    })
  }
  return out
}

/** Bullets that call out a break or a migration step; the heading when only it says so. */
function breaking({ heading, body }: Entry): string[] {
  const bullets = body.split(/\n(?=- )/).map((b) => b.trim())
  const found = bullets.filter((b) => /\*\*Breaking|Migration:|Behaviour change/i.test(b))
  return !found.length && /BREAKING|\(major\)/.test(heading) ? [heading] : found
}

/** Why an answer may be incomplete: this server only knows what existed when it was built. */
function gap(to: string, key?: string): string | undefined {
  if (!key) return
  const built = BUILT.get(key)
  if (!built) return `No package "${key}". Packages: ${[...BUILT.keys()].join(", ")}.`
  if (to !== "unreleased" && cmp(parse(to), parse(built)) > 0)
    return `This server was built when ${key} was ${built}, so changes after that are missing here. Restart it from @dobbykit/mcp@latest and ask again.`
}

/**
 * What changed for a package between two versions: CHANGELOG entries in
 * (from, to], unversioned (Unreleased) entries when `to` is "unreleased",
 * and any "Migrating from x.y" section in the package's README in range.
 * `warning` says when the answer cannot be complete.
 */
export function migration(from: string, to: string, pkg?: string) {
  const key = pkg ? packageKey(pkg) : undefined
  const lo = parse(from)
  const hi = to === "unreleased" ? ([Infinity, 0, 0] as Version) : parse(to)
  const inRange = (v: string) => cmp(parse(v), lo) > 0 && cmp(parse(v), hi) <= 0
  const entries = changelogEntries().filter((e) => {
    if (key && !e.packages.includes(key)) return false
    const vs = key ? [e.versions[key]].filter((v) => v !== undefined) : Object.values(e.versions)
    return vs.length ? vs.some(inRange) : to === "unreleased"
  })
  const notes: { title: string; ref: string; markdown: string }[] = []
  const readme = key ? doc(key) : undefined
  for (const s of readme ? sections(readme) : []) {
    const m = /^Migrating from (\d+)\.(\d+)/.exec(s.heading)
    // "Migrating from 0.1.x" describes the move to the next minor.
    if (m && inRange(`${m[1]}.${Number(m[2]) + 1}.0`))
      notes.push({
        title: s.heading,
        ref: `dobbykit://docs/${readme?.name}#${slug(s.heading)}`,
        markdown: section(readme as Doc, s.heading) ?? s.text,
      })
  }
  const current = Object.fromEntries(INDEX.packages.map((p) => [p.name, p.version]))
  const warning = gap(to, key)
  return {
    ...(warning ? { warning } : {}),
    package: key ?? "all",
    from,
    to,
    currentVersions: current,
    entries: entries.map((e) => ({
      heading: e.heading,
      version: key
        ? (e.versions[key] ?? "unreleased")
        : Object.entries(e.versions)
            .map(([k, v]) => `${k} ${v}`)
            .join(", ") || "unreleased",
      breaking: breaking(e),
      body: e.body,
    })),
    migrationNotes: notes,
  }
}
