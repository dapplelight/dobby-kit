import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const script = join(import.meta.dir, "rename-dobby-kit.ts")

test("app rename matches the hand migration for package references and is idempotent", () => {
  const cwd = mkdtempSync(join(tmpdir(), "kit-rename-"))
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" })
  const put = (file: string, contents: string) => {
    mkdirSync(join(cwd, dirname(file)), { recursive: true })
    writeFileSync(join(cwd, file), contents)
  }
  const read = (file: string) => readFileSync(join(cwd, file), "utf8")
  const rename = (...args: string[]) =>
    Bun.spawnSync([process.execPath, script, "--app", ...args], { cwd })
  const edits = {
    "package.json": [
      '{\n  "dependencies": {\n    "@dapplelight/signet-lib": "^0.6.0",\n    "@dapplelight/signet-tokens": "^0.6.0"\n  },\n  "devDependencies": {\n    "@dapplelight/signet-config": "^0.6.0"\n  }\n}\n',
      '{\n  "dependencies": {\n    "@dobbykit/lib": "^0.6.0",\n    "@dobbykit/tokens": "^0.6.0"\n  },\n  "devDependencies": {\n    "@dobbykit/config": "^0.6.0"\n  }\n}\n',
    ],
    "src/catalog.ts": [
      'import { qs } from "@dapplelight/signet-lib/api"\nimport { formatPercent } from "@dapplelight/signet-lib/format"\nexport const event = "signet:catalog"\nexport const label = "@dapplelight/signet-lib"\n',
      'import { qs } from "@dobbykit/lib/api"\nimport { formatPercent } from "@dobbykit/lib/format"\nexport const event = "signet:catalog"\nexport const label = "@dapplelight/signet-lib"\n',
    ],
    "src/comments.ts": [
      'import { qs } from /* é 🎉 */ "@dapplelight/signet-lib/api"\nexport * from // why\n  "@dapplelight/signet-lib/format"\nconst lazy = import(/* chunk */ "@dapplelight/signet-lib")\n',
      'import { qs } from /* é 🎉 */ "@dobbykit/lib/api"\nexport * from // why\n  "@dobbykit/lib/format"\nconst lazy = import(/* chunk */ "@dobbykit/lib")\n',
    ],
    "src/mocks.test.ts": [
      `vi.mock("@dapplelight/signet-lib/api", () => "@dapplelight/signet-lib")
jest.mock("@dapplelight/signet-ui")
mock.module("@dapplelight/signet-server/http", factory)
vi.importActual("@dapplelight/signet-lib")
jest.requireActual("@dapplelight/signet-ui")
require.resolve("@dapplelight/signet-config")
unrelated.mock("@dapplelight/signet-lib")
vi.fn("@dapplelight/signet-ui")
`,
      `vi.mock("@dobbykit/lib/api", () => "@dapplelight/signet-lib")
jest.mock("@dobbykit/ui")
mock.module("@dobbykit/server/http", factory)
vi.importActual("@dobbykit/lib")
jest.requireActual("@dobbykit/ui")
require.resolve("@dobbykit/config")
unrelated.mock("@dapplelight/signet-lib")
vi.fn("@dapplelight/signet-ui")
`,
    ],
    "src/regex.ts": [
      'import "@dapplelight/signet-lib"\nexport const old = /from "@dapplelight\\/signet-lib"|require("@dapplelight/signet-lib")/\n',
      'import "@dobbykit/lib"\nexport const old = /from "@dapplelight\\/signet-lib"|require("@dapplelight/signet-lib")/\n',
    ],
    "src/forms.tsx": [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample source has a template literal.
      'const a = require("@dapplelight/signet-lib")\ntype B = typeof import("@dapplelight/signet-lib/api")\nimport c = require("@dapplelight/signet-lib")\nexport const d = <p>from "@dapplelight/signet-lib" {`${require("@dapplelight/signet-lib")}`}</p>\n',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample source has a template literal.
      'const a = require("@dobbykit/lib")\ntype B = typeof import("@dobbykit/lib/api")\nimport c = require("@dobbykit/lib")\nexport const d = <p>from "@dapplelight/signet-lib" {`${require("@dobbykit/lib")}`}</p>\n',
    ],
    "src/catalog.css": [
      '@import "tailwindcss";\n@import "@dapplelight/signet-tokens/dobby.css";\n@import "@dapplelight/signet-tokens/base.css";\n',
      '@import "tailwindcss";\n@import "@dobbykit/tokens/dobby.css";\n@import "@dobbykit/tokens/base.css";\n',
    ],
    "tsconfig.json": [
      '{\n  // Shared defaults\n  "extends": "@dapplelight/signet-config/tsconfig/base.json",\n}\n',
      '{\n  // Shared defaults\n  "extends": "@dobbykit/config/tsconfig/base.json",\n}\n',
    ],
    "biome.json": [
      '{ "extends": ["@dapplelight/signet-config/biome"] }\n',
      '{ "extends": ["@dobbykit/config/biome"] }\n',
    ],
  }
  const workflow =
    "jobs:\n  check:\n    uses: dapplelight/signet/.github/workflows/ci-bun.yml@main\n"
  const unrelated = 'import "@dapplelight/signet-lib-extra"\n'

  try {
    expect(git("init", "-q").exitCode).toBe(0)
    for (const [file, [before]] of Object.entries(edits)) put(file, before)
    put(".github/workflows/check.yml", workflow)
    put("src/unrelated.ts", unrelated)
    expect(git("add", ".").exitCode).toBe(0)
    put("src/untracked.ts", edits["src/catalog.ts"][0])

    const check = rename("--check")
    expect(check.exitCode).toBe(1)
    expect(check.stderr.toString()).toContain("src/catalog.css")
    expect(check.stderr.toString()).toContain("src/mocks.test.ts")
    for (const [file, [before]] of Object.entries(edits)) expect(read(file)).toBe(before)

    const apply = rename()
    expect(apply.exitCode).toBe(0)
    for (const [file, [, after]] of Object.entries(edits)) expect(read(file)).toBe(after)
    expect(read(".github/workflows/check.yml")).toBe(workflow)
    expect(read("src/unrelated.ts")).toBe(unrelated)
    expect(read("src/untracked.ts")).toBe(edits["src/catalog.ts"][0])

    expect(rename("--check").exitCode).toBe(0)
    expect(rename().stdout.toString()).toContain("Renamed package references in 0 file(s)")
    for (const [file, [, after]] of Object.entries(edits)) expect(read(file)).toBe(after)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
