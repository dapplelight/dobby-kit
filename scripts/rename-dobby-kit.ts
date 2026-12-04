#!/usr/bin/env bun
/**
 * Rename Signet to Dobby Kit: package names, the scaffolder, the CLI command,
 * the repo, file paths and prose.
 *
 *   bun scripts/rename-dobby-kit.ts           rewrite, then run Biome's formatter
 *   bun scripts/rename-dobby-kit.ts --check   fail if an old name is left (CI)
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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

// History, generated files, the migration table, the old docs URLs, and
// release.yml (owner-only).
const SKIP =
  /^(CHANGELOG\.md|API\.md|MIGRATION\.md|\.changes\/|graphify-out\/|apps\/docs\/public\/_redirects$|\.github\/workflows\/release\.yml$|scripts\/rename-dobby-kit\.ts$)/

const PKG = "tokens|ui|lib|server|ai|db|payments|test|spec|mcp|cli|config"
const VERB = "add|upgrade|diff|list|theme|conformance|check"

const RULES: [RegExp, string][] = [
  // Packages, also written inside regular expressions (`@scope\/name`).
  [/@dapplelight(\\?\/)signet-/g, "@dobby-ai$1kit-"],
  [/dapplelight-signet-/g, "dobby-ai-kit-"], // npm pack tarball names
  // The npm scope on its own, and its tarball prefix. The GitHub org stays.
  [/@dapplelight(?!\w)/g, "@dobby-ai"],
  [/\^dapplelight-/g, "^dobby-ai-"],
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

const check = process.argv.includes("--check")
const git = spawnSync("git", ["ls-files", "-z"], { encoding: "utf8" })
if (git.status !== 0) throw new Error(`git ls-files failed: ${git.stderr}`)

const stale: string[] = []
for (const from of git.stdout.split("\0")) {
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
