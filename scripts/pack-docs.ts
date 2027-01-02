#!/usr/bin/env bun
/**
 * Writes the docs site's pages for one package into `packages/<pkg>/docs` as
 * plain Markdown, so an installed version carries its own docs. Every package
 * runs it as `prepack`; the folder is gitignored.
 *
 *   bun run scripts/pack-docs.ts ui
 *
 * A package gets its own pages, `ui` also gets every component page, and a
 * guide goes to each package it names. create-dobby-kit gets the start pages.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, posix } from "node:path"
import { $ } from "bun"

const ROOT = join(import.meta.dirname, "..")
const CONTENT = join(ROOT, "apps/docs/content/docs")
const SITE = "https://dobbykit.dapplelight.in"
// The guides' own index, and a report on the kit itself: no use inside an app.
const SKIP = new Set(["guides/index.mdx", "guides/evals.mdx"])

const plain = (s: string) => s.replace(/&quot;|\\"/g, '"').replace(/&amp;/g, "&")
const attr = (tag: string, name: string) =>
  plain(new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? "")

/** One docs page as Markdown. Throws on a component it does not know, so a new one cannot ship as raw JSX. */
export function toMarkdown(src: string, link: (href: string) => string = (h) => h): string {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(src)
  const meta = (key: string) =>
    plain(new RegExp(`^${key}: "?(.*?)"?$`, "m").exec(front?.[1] ?? "")?.[1] ?? "")
  const out = [`# ${meta("title")}`, "", meta("description"), ""]
  let fence = ""
  let preview = false
  let esm = false
  let depth = -1 // inside <Files>: the current folder depth

  for (const line of src.slice(front?.[0].length ?? 0).split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      out.push(line)
      if (mark?.[1].startsWith(fence) && !mark[2].trim()) {
        fence = ""
        out.push("")
      }
      continue
    }
    if (mark) {
      fence = mark[1]
      out.push("", line)
      continue
    }
    // Page imports, possibly over several lines.
    if (esm || /^import\s*[{"*\w]/.test(line)) {
      esm = !/["'];?$/.test(line)
      continue
    }
    // A live preview: only its code block is worth reading as text.
    if (/^\s*<Preview\b/.test(line)) preview = true
    if (preview) {
      if (/<\/Preview>\s*$/.test(line)) preview = false
      continue
    }
    if (/^\{\/\*.*\*\/\}$/.test(line)) continue

    // The indented blanks a <Files> tree leaves are not part of it.
    if (depth >= 0 && !line.trim()) continue
    const tag = /^\s*<(\/?)([A-Z]\w*)\b.*>\s*$/.exec(line)
    if (!tag) {
      if (/<\/?[A-Z]\w*[\s/>]/.test(line.replace(/(`+).*?\1/g, "")))
        throw new Error(`JSX inside text: ${line.trim()}`)
      out.push(line.replace(/\]\((\/[^)]*)\)/g, (_, href) => `](${link(href)})`))
      continue
    }
    const [, close, name] = tag
    switch (name) {
      case "Tabs":
      case "Steps":
      case "Step":
      case "Cards":
      case "TokenSpecimen":
        out.push("")
        break
      case "Tab":
        out.push("", close ? "" : `**${attr(line, "value")}**`, "")
        break
      case "Callout":
        out.push("", close ? "" : `**${attr(line, "title") || "Note"}:**`, "")
        break
      case "AgentPrompt":
        out.push("", close ? "" : `**Prompt for a coding agent: ${attr(line, "title")}**`, "")
        break
      case "Card":
        out.push(
          `- [${attr(line, "title")}](${link(attr(line, "href"))}): ${attr(line, "description")}`,
        )
        break
      case "Files":
        if (close) out.push("```", "")
        else out.push("", "```text")
        depth = close ? -1 : 0
        break
      case "Folder":
      case "File": {
        if (close) {
          depth--
          break
        }
        const folder = name === "Folder"
        out.push(`${"  ".repeat(Math.max(depth, 0))}${attr(line, "name")}${folder ? "/" : ""}`)
        if (folder && !/\/>\s*$/.test(line)) depth++
        break
      }
      default:
        throw new Error(`no Markdown form for <${name}>: add one to scripts/pack-docs.ts`)
    }
  }
  if (fence || preview || esm) throw new Error("a code block, <Preview> or import never closes")

  // Outside code blocks, blank lines pile up where a component used to be.
  let code = ""
  return `${out
    .filter((line, i) => {
      const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
      if (code) {
        if (m?.[1].startsWith(code) && !m[2].trim()) code = ""
        return true
      }
      if (m) code = m[1]
      return line.trim() || out[i - 1]?.trim()
    })
    .join("\n")
    .trim()}\n`
}

const sources = () =>
  readdirSync(CONTENT, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".mdx"))
    .sort()

/** The site path of a source file: "(start)/index.mdx" is /docs. */
const urlOf = (file: string) =>
  `/docs/${file}`.replace(/\/\([^)]*\)/, "").replace(/(\/index)?\.mdx$/, "")

/** Source file -> path inside the package's docs folder. */
function pagesOf(pkg: string): Map<string, string> {
  const pages = new Map<string, string>()
  for (const file of sources()) {
    const [dir, ...rest] = file.split("/")
    const md = file.replace(/\.mdx$/, ".md")
    if (dir === "packages" && rest[0] === pkg)
      pages.set(
        file,
        rest
          .slice(1)
          .join("/")
          .replace(/\.mdx$/, ".md"),
      )
    else if (dir === "components" && pkg === "ui") pages.set(file, md)
    else if (dir === "(start)" && pkg === "create-dobby-kit")
      pages.set(file, md.replace("(start)", "start"))
    else if (dir === "guides" && !SKIP.has(file)) {
      const name = pkg === "create-dobby-kit" ? pkg : `@dobbykit/${pkg}`
      const text = readFileSync(join(CONTENT, file), "utf8")
      if (new RegExp(`${name}(?![\\w-])`).test(text)) pages.set(file, md)
    }
  }
  return pages
}

/** Every file of a package's docs folder: path -> Markdown. */
export function packageDocs(pkg: string): Map<string, string> {
  const pages = pagesOf(pkg)
  if (![...pages.values()].includes("index.md")) throw new Error(`no docs page for "${pkg}"`)
  const byUrl = new Map([...pages].map(([file, md]) => [urlOf(file), md]))
  const docs = new Map<string, string>()
  for (const [file, md] of pages) {
    // A page in this package is a relative link; any other page is on the site.
    const link = (href: string) => {
      if (!href.startsWith("/")) return href
      const [path, hash] = href.split("#")
      const target = byUrl.get(path)
      if (!target) return SITE + href
      return posix.relative(posix.dirname(md), target) + (hash ? `#${hash}` : "")
    }
    try {
      docs.set(md, toMarkdown(readFileSync(join(CONTENT, file), "utf8"), link))
    } catch (err) {
      throw new Error(`${file}: ${(err as Error).message}`)
    }
  }
  const list = [...docs]
    .filter(([md]) => md !== "index.md")
    .map(([md, text]) => {
      const [title, , description] = text.split("\n")
      // First sentence only: a few pages open with a paragraph.
      return `- [${title.slice(2)}](${md}): ${description.split(/(?<=\.)\s/)[0]}`
    })
  if (list.length)
    docs.set(
      "index.md",
      `${docs.get("index.md")}\n## All pages in this folder\n\n${list.join("\n")}\n`,
    )
  return docs
}

if (import.meta.main) {
  const pkg = process.argv[2]
  if (!pkg) throw new Error("usage: bun run scripts/pack-docs.ts <package folder>")
  // Components without a hand-written page get a generated one, not committed.
  if (pkg === "ui") await $`bun run sync 1>&2`.cwd(join(ROOT, "apps/docs")).quiet()
  const docs = packageDocs(pkg)
  const out = join(ROOT, "packages", pkg, "docs")
  rmSync(out, { recursive: true, force: true })
  for (const [md, text] of docs) {
    mkdirSync(dirname(join(out, md)), { recursive: true })
    writeFileSync(join(out, md), text)
  }
  // stderr: `npm pack --json` prints its result on stdout.
  console.error(`docs: ${docs.size} pages for ${pkg}`)
}
