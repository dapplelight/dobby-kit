#!/usr/bin/env bun
/**
 * Rename Signet to Dobby Kit: package names, the scaffolder, the CLI command,
 * the repo, file paths and prose.
 *
 *   bun scripts/rename-dobby-kit.ts           rewrite, then run Biome's formatter
 *   bun scripts/rename-dobby-kit.ts --check   fail if an old name is left (CI)
 *   bun /path/to/scripts/rename-dobby-kit.ts --app [--check]   migrate a consuming app from its git root
 *
 * Safe to run twice, so a branch opened before the rename can run it too.
 *
 * Only the forms listed in RULES change. Everything an installed app has stored
 * or calls stays as it was: storage keys, cookies, headers, `signet:` events,
 * `signet.*` i18n keys and telemetry, `signet_*` tables, `signet://` MCP URIs,
 * exported identifiers (SignetDbError, ...), the signet.json and .signet files,
 * the signet-db-check, signet-doctor and signet-mcp bins, and the
 * signet.dapplelight.in domain.
 *
 * A line containing "legacy-name" is left alone (code that still reads old names).
 */
import { spawnSync } from "node:child_process"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, extname, resolve } from "node:path"
import { type Node, SyntaxKind } from "typescript/unstable/ast"
import {
  isCallExpression,
  isExportDeclaration,
  isExternalModuleReference,
  isIdentifier,
  isImportDeclaration,
  isImportTypeNode,
  isLiteralTypeNode,
  isModuleDeclaration,
  isPropertyAccessExpression,
  isStringLiteral,
} from "typescript/unstable/ast/is"
// The sync API does not run under Bun.
import { API } from "typescript/unstable/async"
import { createVirtualFileSystem } from "typescript/unstable/fs"

// History, generated files, the migration table, the old docs URLs, and
// release.yml (owner-only).
const SKIP =
  /^(CHANGELOG\.md|API\.md|MIGRATION\.md|\.changes\/|graphify-out\/|apps\/docs\/public\/_redirects$|\.github\/workflows\/release\.yml$|scripts\/rename-dobby-kit(?:\.test)?\.ts$)/

const PKG = "tokens|ui|lib|server|ai|db|payments|test|spec|mcp|cli|config"
const VERB = "add|upgrade|diff|list|theme|conformance|check"

const RULES: [RegExp, string][] = [
  // Packages, also written inside regular expressions (`@scope\/name`).
  [/@dapplelight(\\?\/)signet-/g, "@dobbykit$1"],
  [/dapplelight-signet-/g, "dobbykit-"], // npm pack tarball names
  // The npm scope on its own, and its tarball prefix. The GitHub org stays.
  [/@dapplelight(?!\w)/g, "@dobbykit"],
  [/\^dapplelight-/g, "^dobbykit-"],
  // The repository.
  [/(?<!@)dapplelight\/signet(?![\w-])/g, "dapplelight/dobby-kit"],
  // The scaffolder.
  [/create-signet-app/g, "create-dobby-kit"],
  [/Create Signet App/g, "Create Dobby Kit"],
  [/\bcreate signet-app\b/g, "create dobby-kit"],
  // Short package names in prose. `"signet-mcp": "./..."` is a bin and stays.
  [new RegExp(`(?<![\\w@.-])signet-(${PKG})(?!\\w|-[a-z0-9]|": "\\./)`, "g"), "kit-$1"],
  // The CLI command and the MCP server name.
  [new RegExp(`(?<![\\w./:-])signet (${VERB})(?![\\w-])`, "g"), "dobby-kit $1"],
  [/(?<![\w./:-])signet <(command)>/g, "dobby-kit <$1>"],
  [/\bmcp add signet\b/g, "mcp add dobby-kit"],
  [/"signet": \{ "command"/g, '"dobby-kit": { "command"'],
  [/mcp__signet(?=__|\b)/g, "mcp__dobby-kit"],
  [/(?<![\w./:@-])signet(?=(\\?`)? (MCP\b|mcp:))/g, "dobby-kit"],
  [/mcpServers: \{ signet:/g, 'mcpServers: { "dobby-kit":'],
  [/"signet": "\.\/src\/index\.ts"/g, '"dobby-kit": "./src/index.ts"'], // the CLI's bin
  [/(`|\()signet (?=\$\{)/g, "$1dobby-kit "],
  [/(?<![\w./-])signet — /g, "dobby-kit — "],
  [/\bcd signet$/g, "cd dobby-kit"],
  [/Below, `signet` is/g, "Below, `dobby-kit` is"],
  [/\brepo: "signet"/g, 'repo: "dobby-kit"'],
  [/\bsignet#(?=\d)/g, "dobby-kit#"],
  [/\bsignet ciphertext/g, "Dobby Kit ciphertext"],
  [/\bsignet packages/g, "kit packages"],
  [/(path\/to|\.\.|\/projects)\/signet(?=\/|\b(?![-.]))/g, "$1/dobby-kit"],
  [/(?<![\w./@-])signet's\b/g, "Dobby Kit's"],
  // The generated app's labels file.
  [/\bsignet-labels\b/g, "kit-labels"],
  [/\bSignetLabels\b/g, "KitLabels"],
  [/\.signet\.app\b/g, ".example.com"],
  // The product name. Identifiers (SignetDb) and headers (X-Signet-) stay.
  [/(?<![\w-])Signet(?!\w|-[A-Z])/g, "Dobby Kit"],
]

// The workspace root's name and every package's npm keyword.
const MANIFEST: [RegExp, string] = [/"signet"(?=,?$)/g, '"dobby-kit"']

const rewrite = (file: string, text: string) => {
  const rules = /(^|\/)(package\.json|bun\.lock)$/.test(file) ? [...RULES, MANIFEST] : RULES
  return text
    .split("\n")
    .map((line) =>
      line.includes("legacy-name") ? line : rules.reduce((l, [re, to]) => l.replace(re, to), line),
    )
    .join("\n")
}

const APP_PACKAGE = new RegExp(`^@dapplelight/signet-(${PKG})(?=/|$)`)
const appSpecifier = (specifier: string) => specifier.replace(APP_PACKAGE, "@dobbykit/$1")

function rewriteAppManifest(file: string, text: string): string {
  if (!text.includes("@dapplelight/signet-")) return text
  const manifest = JSON.parse(text) as Record<string, Record<string, unknown> | undefined>
  let changed = false
  for (const section of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const dependencies = manifest[section]
    if (!dependencies) continue
    manifest[section] = Object.fromEntries(
      Object.entries(dependencies).map(([name, range]) => {
        const next = appSpecifier(name)
        if (next === name) return [name, range]
        if (Object.hasOwn(dependencies, next)) {
          throw new Error(
            `${file}: ${section} already contains ${next}. Resolve the two entries and run again.`,
          )
        }
        changed = true
        return [next, range]
      }),
    )
  }
  if (!changed) return text
  const indent = /\n([\t ]+)"/.exec(text)?.[1]
  const newline = text.includes("\r\n") ? "\r\n" : "\n"
  const trailingWhitespace = /\s*$/.exec(text)?.[0] ?? ""
  return JSON.stringify(manifest, null, indent).replaceAll("\n", newline) + trailingWhitespace
}

const APP_CONFIG = /^(?:biome|tsconfig(?:[.-][\w.-]+)?)\.jsonc?$/
const APP_SOURCE = /\.[cm]?[jt]sx?$/

function rewriteAppFile(file: string, text: string): string {
  const name = basename(file)
  if (name === "package.json") return rewriteAppManifest(file, text)
  if (APP_CONFIG.test(name)) {
    return text.replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|("extends"\s*:\s*(?:"[^"]*"|\[[^\]]*\]))/g,
      (original, setting: string | undefined) =>
        setting
          ? setting.replace(/"(@dapplelight\/signet-config\/[^"\s]+)"/g, (_, specifier: string) =>
              JSON.stringify(appSpecifier(specifier)),
            )
          : original,
    )
  }
  if (!name.endsWith(".css")) return text // JS and TS go through rewriteSources
  return text.replace(
    /\/\*[\s\S]*?\*\/|(@import\s+["'])(@dapplelight\/signet-[^"'\s]+)/g,
    (original: string, prefix?: string, specifier?: string) =>
      specifier ? `${prefix}${appSpecifier(specifier)}` : original,
  )
}

// Only these helpers take a module specifier as their first argument.
// Do not rewrite arbitrary strings in test bodies or unrelated .mock calls.
const moduleHelpers = new Set([
  "require.resolve",
  "mock.module",
  "vi.mock",
  "vi.doMock",
  "vi.unmock",
  "vi.doUnmock",
  "vi.importActual",
  "vi.importMock",
  "jest.mock",
  "jest.doMock",
  "jest.unmock",
  "jest.dontMock",
  "jest.deepUnmock",
  "jest.requireActual",
  "jest.requireMock",
  "jest.setMock",
  "jest.unstable_mockModule",
  "jest.unstable_unmockModule",
])

/** The string node that names a module, if `node` references one. */
function moduleSpecifier(node: Node): Node | undefined {
  if (isImportDeclaration(node) || isExportDeclaration(node)) return node.moduleSpecifier
  if (isExternalModuleReference(node)) return node.expression
  if (isModuleDeclaration(node)) return node.name
  if (isImportTypeNode(node))
    return isLiteralTypeNode(node.argument) ? node.argument.literal : undefined
  if (!isCallExpression(node)) return undefined
  const callee = node.expression
  if (
    isPropertyAccessExpression(callee) &&
    isIdentifier(callee.expression) &&
    isIdentifier(callee.name) &&
    moduleHelpers.has(`${callee.expression.text}.${callee.name.text}`)
  )
    return node.arguments[0]
  return callee.kind === SyntaxKind.ImportKeyword ||
    (isIdentifier(callee) && callee.text === "require")
    ? node.arguments[0]
    : undefined
}

/** Rewrites module specifiers in JS and TS, found by the TypeScript parser. */
async function rewriteSources(sources: Map<string, string>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!sources.size) return out
  // Virtual paths, so the app's own tsconfig plays no part in parsing.
  const virtual = [...sources].map(([file, text], i) => ({
    file,
    text,
    path: `/dobby-kit-rename/${i}${extname(file)}`,
  }))
  const api = new API({
    cwd: "/dobby-kit-rename",
    fs: createVirtualFileSystem(Object.fromEntries(virtual.map((v) => [v.path, v.text]))),
  })
  try {
    const snapshot = await api.updateSnapshot({ openFiles: virtual.map((v) => v.path) })
    for (const { file, text, path } of virtual) {
      const project = await snapshot.getDefaultProjectForFile(path)
      const source = await project?.program.getSourceFile(path)
      if (!source) throw new Error(`${file}: TypeScript could not parse this file.`)
      const ends: number[] = []
      const visit = (node: Node): undefined => {
        const specifier = moduleSpecifier(node)
        if (specifier && isStringLiteral(specifier)) ends.push(specifier.end)
        node.forEachChild(visit)
      }
      visit(source)
      let next = text
      // Last first, so earlier offsets stay valid.
      for (const end of ends.sort((a, b) => b - a)) {
        const start = next.lastIndexOf(next.charAt(end - 1), end - 2) + 1
        next = next.slice(0, start) + appSpecifier(next.slice(start, end - 1)) + next.slice(end - 1)
      }
      out.set(file, next)
    }
  } finally {
    await api.close()
  }
  return out
}

async function migrateApp(files: string[], check: boolean): Promise<number> {
  const root = spawnSync("git", ["rev-parse", "--show-prefix"], { encoding: "utf8" })
  if (root.status !== 0 || root.stdout.trim()) {
    console.error("Run --app from the app's Git root.")
    return 1
  }
  const edits = new Map<string, string>()
  const sources = new Map<string, string>()
  for (const file of files) {
    if (!file || file.split("/").some((part) => part.startsWith(".") || part === "node_modules"))
      continue
    const name = basename(file)
    if (
      name !== "package.json" &&
      !APP_CONFIG.test(name) &&
      !APP_SOURCE.test(name) &&
      !name.endsWith(".css")
    )
      continue
    if (
      !lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
      realpathSync(file) !== resolve(file)
    )
      continue
    const before = readFileSync(file, "utf8")
    if (APP_SOURCE.test(name)) {
      if (before.includes("@dapplelight/signet-")) sources.set(file, before)
      continue
    }
    const after = rewriteAppFile(file, before)
    if (after !== before) edits.set(file, after)
  }
  for (const [file, after] of await rewriteSources(sources)) {
    if (after !== sources.get(file)) edits.set(file, after)
  }
  if (check && edits.size) {
    console.error(
      `Old app package references in ${edits.size} file(s):\n${[...edits.keys()].join("\n")}`,
    )
    return 1
  }
  if (!check) {
    for (const [file, text] of edits) writeFileSync(file, text)
  }
  console.log(
    check
      ? "  PASS no old app package references left"
      : `Renamed package references in ${edits.size} file(s).`,
  )
  return 0
}

const check = process.argv.includes("--check")
const git = spawnSync("git", ["ls-files", "-z"], { encoding: "utf8" })
if (git.status !== 0) throw new Error(`git ls-files failed: ${git.stderr}`)
const files = git.stdout.split("\0")
if (process.argv.includes("--app")) {
  try {
    process.exitCode = await migrateApp(files, check)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
  process.exit()
}

const stale: string[] = []
for (const from of files) {
  if (!from || SKIP.test(from) || !existsSync(from)) continue
  const to = from
    .replace(/create-signet-app/g, "create-dobby-kit")
    .replace(/signet-labels/g, "kit-labels")
  const bytes = readFileSync(from)
  const binary = bytes.includes(0)
  const before = binary ? "" : bytes.toString("utf8")
  const after = binary ? "" : rewrite(from, before)
  if (before === after && from === to) continue
  stale.push(from)
  if (check) continue
  if (from !== to) {
    mkdirSync(dirname(to), { recursive: true })
    renameSync(from, to)
  }
  if (before !== after) writeFileSync(to, after)
}

if (check) {
  if (stale.length) {
    console.error(
      `Old names left in ${stale.length} file(s):\n${stale.join("\n")}\n\nRun: bun scripts/rename-dobby-kit.ts`,
    )
    process.exit(1)
  }
  console.log("  PASS no old package, command or product names left")
} else {
  console.log(`Renamed ${stale.length} file(s).`)
  if (stale.length) spawnSync("bun", ["run", "format"], { stdio: "inherit" })
}
