/**
 * This oracle owns `@dobbykit/cli`'s versioned AST codemods (`CODEMODS`, `runCodemods`) and
 * `create-dobby-kit`'s interactive picker state/flag mapping (`mixRows`, `partRows`, `ticked`,
 * `choose`, `command`, `summary`, `answer`, `hasApi`, `hasUi`, `nameError`).
 * Owns: packages/cli/src/codemods.ts#CODEMODS, packages/cli/src/codemods.ts#runCodemods, packages/create-dobby-kit/src/picker.ts#mixRows, packages/create-dobby-kit/src/picker.ts#partRows, packages/create-dobby-kit/src/picker.ts#ticked, packages/create-dobby-kit/src/picker.ts#choose, packages/create-dobby-kit/src/picker.ts#command, packages/create-dobby-kit/src/picker.ts#summary, packages/create-dobby-kit/src/picker.ts#answer, packages/create-dobby-kit/src/picker.ts#hasApi, packages/create-dobby-kit/src/picker.ts#hasUi, packages/create-dobby-kit/src/picker.ts#nameError
 *
 * ```ts
 * choose("web", "saas", ticked("saas"))               // -> { template: "full", starter: "saas" }
 * choose("web", "basics", ["account", "auth"]).with   // -> ["account"] (auth implied)
 * await answer(false, "x", () => { throw new Error() }) // -> undefined (ask never called)
 * nameError("-bad", tmpDir)                           // -> "A name can't start with -."
 * ```
 *
 * Laws.
 * `codemods AST rewrites, notes, and idempotency`: `CODEMODS[0]` rewrites `generateObject` imports,
 * calls (explicit and shorthand `schema`), and result `.object` / destructured `object` reads to
 * `generateText` + `Output.object`, bumps `ai` < 7 to `^7.0.0`, ignores non-`"ai"` functions,
 * emits notes for aliased imports, and is idempotent on rewritten output; `CODEMODS[1]` flags
 * method calls `.setPlan(...)` only; `CODEMODS[2]` flags `registerIngest(...)` calls lacking
 * `userId` or `trustClientUserId`.
 * `runCodemods version gating, done idempotency, and typescript-missing skip`: `runCodemods`
 * returns empty on missing `package.json`, versions below `since`, or already-recorded `done` ids;
 * when a codemod is due and no `node_modules/typescript` exists in the directory ancestry, it
 * reports the due ids in `skipped` without throwing.
 * `picker rows, choose/ticked roundtrip, flag/summary formatting, answer, and nameError`:
 * `mixRows` starts with `"basics"` and ends with `"full"`; `partRows` excludes `"mcp"` and
 * `webOnly` parts on `"api"`; `choose(what, starter, ticked(starter))` round-trips every starter;
 * custom ticks strip implied dependencies from `with` while preserving the resolved part set;
 * `command` and `summary` reflect all flags accurately; `answer` short-circuits without calling
 * `ask` when inapplicable or given; `nameError` rejects `-` prefixes and non-empty directories.
 *
 * Authority: `packages/cli/src/codemods.ts` and `packages/create-dobby-kit/src/picker.ts`.
 *
 * Limits: uses real TypeScript `createScanner` tokenization and isolated temporary directories
 * cleaned up in `finally`.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { CODEMODS, runCodemods } from "../packages/cli/src/codemods.ts"
import { PARTS, type PartName, resolveParts } from "../packages/create-dobby-kit/src/compose.ts"
import {
  answer,
  choose,
  command,
  hasApi,
  hasUi,
  type Mix,
  mixRows,
  nameError,
  partRows,
  summary,
  ticked,
  type What,
} from "../packages/create-dobby-kit/src/picker.ts"

// ---------------------------------------------------------------- Helper: TS scanner tokenizer

type Tok = { text: string; start: number; end: number }
type Scanner = {
  scan(): number
  getTokenStart(): number
  getTokenEnd(): number
  getTokenText(): string
  reScanTemplateToken(tagged: boolean): number
  reScanSlashToken(): number
}

let makeScannerPromise: Promise<(text: string) => Scanner> | undefined
function getMakeScanner(): Promise<(text: string) => Scanner> {
  if (!makeScannerPromise) {
    makeScannerPromise = (async () => {
      const tsDir = resolve(process.cwd(), "node_modules/typescript")
      const v7 = join(tsDir, "dist/ast/scanner.js")
      if (existsSync(v7)) {
        const { createScanner } = (await import(v7)) as {
          createScanner: (skipTrivia: boolean, variant: number, text: string) => Scanner
        }
        return (text: string) => createScanner(true, 0, text)
      }
      const ts = createRequire(import.meta.url)(tsDir) as {
        ScriptTarget: { Latest: number }
        createScanner: (
          target: number,
          skipTrivia: boolean,
          variant: number,
          text: string,
        ) => Scanner
      }
      return (text: string) => ts.createScanner(ts.ScriptTarget.Latest, true, 0, text)
    })()
  }
  return makeScannerPromise
}

async function tokenizeTs(text: string): Promise<Tok[]> {
  const s = (await getMakeScanner())(text)
  const toks: Tok[] = []
  const stack: ("{" | "${")[] = []
  const regexAfter = /^(|[(,=:[!&|?{};+\-*%<>~^]|=>|return|typeof|case|in|of)$/
  for (let n = 0; n < 1e5; n++) {
    s.scan()
    const start = s.getTokenStart()
    if (start >= text.length) break
    let t = s.getTokenText()
    if (t === "}" && stack.at(-1) === "${") {
      s.reScanTemplateToken(false)
      t = s.getTokenText()
      if (t.endsWith("`")) stack.pop()
    } else if ((t === "/" || t === "/=") && regexAfter.test(toks.at(-1)?.text ?? "")) {
      s.reScanSlashToken()
      t = s.getTokenText()
    } else if (t === "{") stack.push("{")
    else if (t === "}") stack.pop()
    else if (t.startsWith("`") && t.endsWith("${")) stack.push("${")
    toks.push({ text: t, start, end: s.getTokenEnd() })
  }
  return toks
}

// ---------------------------------------------------------------- Property 1: CODEMODS

type CodemodCase =
  | "ai-explicit-schema-prop"
  | "ai-shorthand-schema-destructure"
  | "ai-aliased-import-note"
  | "ai-local-fn-untouched"
  | "ai-pkg-bump-v6"
  | "ai-pkg-keep-v7"
  | "db-setplan-method-note"
  | "db-setplan-bare-ignored"
  | "server-ingest-missing-userid"
  | "server-ingest-with-userid"

type CodemodHistory = {
  kind: CodemodCase
  varName: "res" | "result" | "out"
}

oracleProperty({
  id: "cli-codemods-picker/codemods AST rewrites, notes, and idempotency",
  owns: ["packages/cli/src/codemods.ts#CODEMODS"],
  law: {
    statement:
      "CODEMODS[0] rewrites ai generateObject calls and result.object reads to generateText + Output.object idempotently, bumps ai<7 in package.json, ignores local generateObject functions, and emits notes for aliased imports; CODEMODS[1] notes .setPlan calls only; CODEMODS[2] notes registerIngest calls without userId/trustClientUserId.",
    authority: "packages/cli/src/codemods.ts#CODEMODS",
    limits: "Tokenizes TypeScript snippets with TypeScript's own createScanner in a temp app root.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CodemodCase>(
        "ai-explicit-schema-prop",
        "ai-shorthand-schema-destructure",
        "ai-aliased-import-note",
        "ai-local-fn-untouched",
        "ai-pkg-bump-v6",
        "ai-pkg-keep-v7",
        "db-setplan-method-note",
        "db-setplan-bare-ignored",
        "server-ingest-missing-userid",
        "server-ingest-with-userid",
      ),
      varName: fc.constantFrom("res" as const, "result" as const, "out" as const),
    }),
    states: [
      "ai-rewrite-idempotent",
      "ai-note-or-noop",
      "ai-pkg-version",
      "db-setplan",
      "server-ingest",
    ],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "explicit schema and r.object rewritten idempotently",
        enters: ["ai-rewrite-idempotent"],
        build: (): CodemodHistory => ({ kind: "ai-explicit-schema-prop", varName: "res" }),
      },
      {
        name: "shorthand schema and destructured object rewritten idempotently",
        enters: ["ai-rewrite-idempotent"],
        build: (): CodemodHistory => ({ kind: "ai-shorthand-schema-destructure", varName: "out" }),
      },
      {
        name: "aliased generateObject import emits manual note",
        enters: ["ai-note-or-noop"],
        build: (): CodemodHistory => ({ kind: "ai-aliased-import-note", varName: "res" }),
      },
      {
        name: "local generateObject function left untouched",
        enters: ["ai-note-or-noop"],
        build: (): CodemodHistory => ({ kind: "ai-local-fn-untouched", varName: "res" }),
      },
      {
        name: "ai ^6.0.0 bumped to ^7.0.0",
        enters: ["ai-pkg-version"],
        build: (): CodemodHistory => ({ kind: "ai-pkg-bump-v6", varName: "res" }),
      },
      {
        name: "ai ^7.1.0 left unchanged",
        enters: ["ai-pkg-version"],
        build: (): CodemodHistory => ({ kind: "ai-pkg-keep-v7", varName: "res" }),
      },
      {
        name: "method .setPlan emits precedence note",
        enters: ["db-setplan"],
        build: (): CodemodHistory => ({ kind: "db-setplan-method-note", varName: "res" }),
      },
      {
        name: "bare setPlan function call ignored",
        enters: ["db-setplan"],
        build: (): CodemodHistory => ({ kind: "db-setplan-bare-ignored", varName: "res" }),
      },
      {
        name: "registerIngest without userId emits note",
        enters: ["server-ingest"],
        build: (): CodemodHistory => ({ kind: "server-ingest-missing-userid", varName: "res" }),
      },
      {
        name: "registerIngest with trustClientUserId emits no note",
        enters: ["server-ingest"],
        build: (): CodemodHistory => ({ kind: "server-ingest-with-userid", varName: "res" }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    switch (h.kind) {
      case "ai-explicit-schema-prop":
      case "ai-shorthand-schema-destructure":
        return ["ai-rewrite-idempotent"]
      case "ai-aliased-import-note":
      case "ai-local-fn-untouched":
        return ["ai-note-or-noop"]
      case "ai-pkg-bump-v6":
      case "ai-pkg-keep-v7":
        return ["ai-pkg-version"]
      case "db-setplan-method-note":
      case "db-setplan-bare-ignored":
        return ["db-setplan"]
      case "server-ingest-missing-userid":
      case "server-ingest-with-userid":
        return ["server-ingest"]
    }
  },
  driver: async (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "dk-cm-"))
    try {
      const aiDep = h.kind === "ai-pkg-keep-v7" ? "^7.1.0" : "^6.2.0"
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "app", dependencies: { ai: aiDep } }, null, 2),
      )
      const [aiMod, dbMod, srvMod] = CODEMODS
      if (!aiMod || !dbMod || !srvMod) {
        observe("cm", { ok: false })
        return
      }

      const mkApp = async (code: string) => ({
        root: dir,
        sources: [{ path: "src/app.ts", text: code, toks: await tokenizeTs(code) }],
      })

      if (h.kind === "ai-explicit-schema-prop") {
        const src = `import { generateObject } from "ai"\nconst ${h.varName} = await generateObject({ model, schema: InvoiceSchema, prompt: "hi" })\nconsole.log(${h.varName}.object)\n`
        const r1 = aiMod.run(await mkApp(src))
        const edit = r1.edits.find((e) => e.path === "src/app.ts")
        const after = edit?.after ?? ""
        const r2 = aiMod.run(await mkApp(after))
        const secondSrcEdits = r2.edits.filter(
          (e) => e.path === "src/app.ts" && e.before !== e.after,
        )
        const ok =
          after.includes('import { generateText, Output } from "ai"') &&
          after.includes(
            "generateText({ model, output: Output.object({ schema: InvoiceSchema })",
          ) &&
          after.includes(`${h.varName}.output`) &&
          !after.includes(`${h.varName}.object`) &&
          secondSrcEdits.length === 0
        observe("cm", { ok })
        return
      }

      if (h.kind === "ai-shorthand-schema-destructure") {
        const src = `import { generateObject } from "ai"\nconst { object } = await generateObject({ model, schema })\nconsole.log(object)\n`
        const r1 = aiMod.run(await mkApp(src))
        const after = r1.edits.find((e) => e.path === "src/app.ts")?.after ?? ""
        const r2 = aiMod.run(await mkApp(after))
        const secondSrcEdits = r2.edits.filter(
          (e) => e.path === "src/app.ts" && e.before !== e.after,
        )
        const ok =
          after.includes(
            "const { output: object } = await generateText({ model, output: Output.object({ schema }) })",
          ) && secondSrcEdits.length === 0
        observe("cm", { ok })
        return
      }

      if (h.kind === "ai-aliased-import-note") {
        const src = `import { generateObject as go } from "ai"\nconst x = await go({ model, schema })\n`
        const r = aiMod.run(await mkApp(src))
        const srcEdit = r.edits.find((e) => e.path === "src/app.ts")
        observe("cm", { ok: !srcEdit && r.notes.length === 1 })
        return
      }

      if (h.kind === "ai-local-fn-untouched") {
        const src = `function generateObject(x: unknown) { return x }\nconst a = generateObject({ schema: 1 })\n`
        const r = aiMod.run(await mkApp(src))
        const srcEdit = r.edits.find((e) => e.path === "src/app.ts")
        observe("cm", { ok: !srcEdit && r.notes.length === 0 })
        return
      }

      if (h.kind === "ai-pkg-bump-v6" || h.kind === "ai-pkg-keep-v7") {
        const r = aiMod.run(await mkApp("export const x = 1\n"))
        const pkgEdit = r.edits.find((e) => e.path === "package.json")
        const ok =
          h.kind === "ai-pkg-bump-v6"
            ? Boolean(pkgEdit && JSON.parse(pkgEdit.after).dependencies.ai === "^7.0.0")
            : pkgEdit === undefined
        observe("cm", { ok })
        return
      }

      if (h.kind === "db-setplan-method-note") {
        const r = dbMod.run(await mkApp(`await billing.setPlan("u1", "pro")\n`))
        observe("cm", { ok: r.edits.length === 0 && r.notes.length === 1 })
        return
      }

      if (h.kind === "db-setplan-bare-ignored") {
        const r = dbMod.run(await mkApp(`setPlan("u1", "pro")\n// billing.setPlan("u1", "pro")\n`))
        observe("cm", { ok: r.edits.length === 0 && r.notes.length === 0 })
        return
      }

      if (h.kind === "server-ingest-missing-userid") {
        const r = srvMod.run(await mkApp(`registerIngest(app, { store })\n`))
        observe("cm", { ok: r.edits.length === 0 && r.notes.length === 1 })
        return
      }

      const r = srvMod.run(await mkApp(`registerIngest(app, { store, trustClientUserId: true })\n`))
      observe("cm", { ok: r.edits.length === 0 && r.notes.length === 0 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const r = obs.find((o) => o.checkpoint === "cm")?.value as { ok: boolean } | undefined
    if (!r) return violation("cm", "missing observation", "codemods contract")
    if (!r.ok) return violation("cm", "codemod assertion failed", "codemods contract")
    return pass
  },
  calibrations: [
    {
      name: "broken generateObject rewrite is caught",
      law: "codemods contract",
      history: { constructed: "explicit schema and r.object rewritten idempotently" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "cm" ? { ...o, value: { ok: false } } : o)),
    },
    {
      name: "missing registerIngest note is caught",
      law: "codemods contract",
      history: { constructed: "registerIngest without userId emits note" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "cm" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: runCodemods lifecycle

type RunCase = "no-pkg-json" | "version-below-since" | "already-done" | "due-no-typescript"

type RunHistory = {
  kind: RunCase
  useNodeModulesVersion: boolean
}

oracleProperty({
  id: "cli-codemods-picker/runCodemods version gating, done idempotency, and typescript-missing skip",
  owns: ["packages/cli/src/codemods.ts#runCodemods"],
  law: {
    statement:
      "runCodemods returns empty results when package.json is absent, installed versions are below `since`, or all due ids are in `done`; when a codemod is due and TypeScript is not installed, it reports the due ids in `skipped` without throwing.",
    authority: "packages/cli/src/codemods.ts#runCodemods",
    limits:
      "Uses isolated temp directories under os.tmpdir() with no ancestor node_modules/typescript.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<RunCase>(
        "no-pkg-json",
        "version-below-since",
        "already-done",
        "due-no-typescript",
      ),
      useNodeModulesVersion: fc.boolean(),
    }),
    states: ["no-pkg", "below-since", "done-skipped", "no-ts-skipped"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "missing package.json returns empty",
        enters: ["no-pkg"],
        build: (): RunHistory => ({ kind: "no-pkg-json", useNodeModulesVersion: false }),
      },
      {
        name: "version below since is not due",
        enters: ["below-since"],
        build: (): RunHistory => ({ kind: "version-below-since", useNodeModulesVersion: true }),
      },
      {
        name: "already-done codemod is not re-run",
        enters: ["done-skipped"],
        build: (): RunHistory => ({ kind: "already-done", useNodeModulesVersion: false }),
      },
      {
        name: "due codemod without typescript reports skipped ids",
        enters: ["no-ts-skipped"],
        build: (): RunHistory => ({ kind: "due-no-typescript", useNodeModulesVersion: false }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    expectSkipped: h.kind === "due-no-typescript",
  }),
  reached: (h) => {
    switch (h.kind) {
      case "no-pkg-json":
        return ["no-pkg"]
      case "version-below-since":
        return ["below-since"]
      case "already-done":
        return ["done-skipped"]
      case "due-no-typescript":
        return ["no-ts-skipped"]
    }
  },
  driver: async (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "dk-runcm-"))
    try {
      const aiModId = CODEMODS[0]?.id ?? ""
      if (h.kind !== "no-pkg-json") {
        const ver = h.kind === "version-below-since" ? "0.3.9" : "0.4.0"
        writeFileSync(
          join(dir, "package.json"),
          JSON.stringify({ name: "app", dependencies: { "@dobbykit/ai": `^${ver}` } }),
        )
        if (h.useNodeModulesVersion) {
          const modDir = join(dir, "node_modules/@dobbykit/ai")
          mkdirSync(modDir, { recursive: true })
          writeFileSync(join(modDir, "package.json"), JSON.stringify({ version: ver }))
        }
      }
      const done = h.kind === "already-done" ? [aiModId] : []
      const res = await runCodemods(dir, done)
      observe("run", {
        resultsLen: res.results.length,
        hasSkipped: Boolean(res.skipped),
        skippedHasAi: res.skipped?.ids.includes(aiModId) ?? false,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "run")?.value as
      | { resultsLen: number; hasSkipped: boolean; skippedHasAi: boolean }
      | undefined
    if (!r) return violation("run", "missing observation", "runCodemods contract")
    if (r.resultsLen !== 0) {
      return violation("run", `expected 0 results, got ${r.resultsLen}`, "runCodemods contract")
    }
    if (expected.expectSkipped && (!r.hasSkipped || !r.skippedHasAi)) {
      return violation("run", "expected skipped with due codemod id", "runCodemods contract", { r })
    }
    if (!expected.expectSkipped && r.hasSkipped) {
      return violation("run", "unexpected skipped report", "runCodemods contract", { r })
    }
    return pass
  },
  calibrations: [
    {
      name: "missing skip report without typescript is caught",
      law: "runCodemods contract",
      history: { constructed: "due codemod without typescript reports skipped ids" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "run"
            ? { ...o, value: { resultsLen: 0, hasSkipped: false, skippedHasAi: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 3: picker.ts

type PickerCase =
  | "rows-invariants"
  | "starter-roundtrip"
  | "custom-ticks-minimal-with"
  | "non-web-api-platforms"
  | "command-and-summary"
  | "answer-short-circuit"
  | "name-error-guards"

type PickerHistory = {
  kind: PickerCase
  what: What
  starterIdx: number
  theme: "dobby" | "custom"
  mcpMode: "unset" | "yes" | "no"
  applies: boolean
  hasGiven: boolean
}

oracleProperty({
  id: "cli-codemods-picker/picker rows, choose/ticked roundtrip, command/summary, answer, and nameError",
  owns: [
    "packages/create-dobby-kit/src/picker.ts#mixRows",
    "packages/create-dobby-kit/src/picker.ts#partRows",
    "packages/create-dobby-kit/src/picker.ts#ticked",
    "packages/create-dobby-kit/src/picker.ts#choose",
    "packages/create-dobby-kit/src/picker.ts#command",
    "packages/create-dobby-kit/src/picker.ts#summary",
    "packages/create-dobby-kit/src/picker.ts#answer",
    "packages/create-dobby-kit/src/picker.ts#hasApi",
    "packages/create-dobby-kit/src/picker.ts#hasUi",
    "packages/create-dobby-kit/src/picker.ts#nameError",
  ],
  law: {
    statement:
      "mixRows starts with basics and ends with full; partRows omits mcp and omits webOnly parts on api; choose(what, starter, ticked(starter)) round-trips every starter; custom ticks strip implied dependencies in with while preserving resolved parts; command/summary/hasApi/hasUi match the choice; answer never invokes ask when inapplicable or given; nameError rejects dash-prefixed names and non-empty directories.",
    authority: "packages/create-dobby-kit/src/picker.ts",
    limits:
      "Exercises all platforms, starters, and part combinations offline with temp directories for nameError.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<PickerCase>(
        "rows-invariants",
        "starter-roundtrip",
        "custom-ticks-minimal-with",
        "non-web-api-platforms",
        "command-and-summary",
        "answer-short-circuit",
        "name-error-guards",
      ),
      what: fc.constantFrom<What>("web", "api", "mobile", "cli", "extension", "desktop"),
      starterIdx: fc.integer({ min: 0, max: 10 }),
      theme: fc.constantFrom("dobby" as const, "custom" as const),
      mcpMode: fc.constantFrom("unset" as const, "yes" as const, "no" as const),
      applies: fc.boolean(),
      hasGiven: fc.boolean(),
    }),
    states: [
      "picker-rows",
      "picker-starter-rt",
      "picker-custom-with",
      "picker-platforms",
      "picker-cmd-summary",
      "picker-answer",
      "picker-name-err",
    ],
    measured: [],
    runs: 140,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "mixRows and partRows satisfy layout and webOnly invariants",
        enters: ["picker-rows"],
        build: (): PickerHistory => ({
          kind: "rows-invariants",
          what: "api",
          starterIdx: 0,
          theme: "dobby",
          mcpMode: "unset",
          applies: true,
          hasGiven: false,
        }),
      },
      {
        name: "every starter round-trips through ticked and choose",
        enters: ["picker-starter-rt"],
        build: (): PickerHistory => ({
          kind: "starter-roundtrip",
          what: "web",
          starterIdx: 1,
          theme: "dobby",
          mcpMode: "unset",
          applies: true,
          hasGiven: false,
        }),
      },
      {
        name: "custom ticks strip implied dependencies in --with",
        enters: ["picker-custom-with"],
        build: (): PickerHistory => ({
          kind: "custom-ticks-minimal-with",
          what: "web",
          starterIdx: 0,
          theme: "dobby",
          mcpMode: "unset",
          applies: true,
          hasGiven: false,
        }),
      },
      {
        name: "mobile/cli/extension/desktop map cleanly with hasApi/hasUi",
        enters: ["picker-platforms"],
        build: (): PickerHistory => ({
          kind: "non-web-api-platforms",
          what: "mobile",
          starterIdx: 0,
          theme: "dobby",
          mcpMode: "unset",
          applies: true,
          hasGiven: false,
        }),
      },
      {
        name: "command and summary format flags and lines accurately",
        enters: ["picker-cmd-summary"],
        build: (): PickerHistory => ({
          kind: "command-and-summary",
          what: "web",
          starterIdx: 1,
          theme: "custom",
          mcpMode: "yes",
          applies: true,
          hasGiven: false,
        }),
      },
      {
        name: "answer short-circuits when inapplicable or given",
        enters: ["picker-answer"],
        build: (): PickerHistory => ({
          kind: "answer-short-circuit",
          what: "web",
          starterIdx: 0,
          theme: "dobby",
          mcpMode: "unset",
          applies: false,
          hasGiven: true,
        }),
      },
      {
        name: "nameError rejects dash prefix and non-empty dir, allows empty",
        enters: ["picker-name-err"],
        build: (): PickerHistory => ({
          kind: "name-error-guards",
          what: "web",
          starterIdx: 0,
          theme: "dobby",
          mcpMode: "unset",
          applies: true,
          hasGiven: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    switch (h.kind) {
      case "rows-invariants":
        return ["picker-rows"]
      case "starter-roundtrip":
        return ["picker-starter-rt"]
      case "custom-ticks-minimal-with":
        return ["picker-custom-with"]
      case "non-web-api-platforms":
        return ["picker-platforms"]
      case "command-and-summary":
        return ["picker-cmd-summary"]
      case "answer-short-circuit":
        return ["picker-answer"]
      case "name-error-guards":
        return ["picker-name-err"]
    }
  },
  driver: async (h, observe) => {
    if (h.kind === "rows-invariants") {
      const w: "web" | "api" = h.what === "api" ? "api" : "web"
      const mixes = mixRows(w)
      const parts = partRows(w)
      const ok =
        mixes[0]?.value === "basics" &&
        mixes.at(-1)?.value === "full" &&
        parts.every((p) => p.value !== "mcp") &&
        (w === "web" || parts.every((p) => !PARTS[p.value].webOnly)) &&
        ticked("basics").length === 0
      observe("picker", { ok })
      return
    }

    if (h.kind === "starter-roundtrip") {
      const w: "web" | "api" = h.what === "api" ? "api" : "web"
      const starters = mixRows(w)
        .map((r) => r.value)
        .filter((v): v is Exclude<Mix, "basics"> => v !== "basics")
      const s = starters[h.starterIdx % starters.length]
      if (!s) {
        observe("picker", { ok: false })
        return
      }
      const t = ticked(s)
      const c = choose(w, s, t)
      observe("picker", { ok: c.template === "full" && c.starter === s })
      return
    }

    if (h.kind === "custom-ticks-minimal-with") {
      const w: "web" | "api" = h.what === "api" ? "api" : "web"
      const ticks: PartName[] = ["auth", "account", "ai"]
      const c = choose(w, "basics", ticks)
      const resolvedFromTicks = resolveParts([...ticks], [])
        .parts.slice()
        .sort()
      const resolvedFromWith = c.with
        ? resolveParts([...c.with], [])
            .parts.slice()
            .sort()
        : []
      const ok =
        c.template === "full" &&
        Boolean(c.with) &&
        !(c.with ?? []).includes("auth") &&
        JSON.stringify(resolvedFromTicks) === JSON.stringify(resolvedFromWith) &&
        (w === "api" ? c.api === true : c.api === undefined)
      observe("picker", { ok })
      return
    }

    if (h.kind === "non-web-api-platforms") {
      const c = choose(h.what, "basics", [])
      const apiOk =
        h.what === "mobile"
          ? c.template === "full" && c.starter === "mobile" && hasApi(c) && hasUi(h.what)
          : h.what === "api"
            ? c.template === "api" && hasApi(c) && !hasUi(h.what)
            : h.what === "cli"
              ? c.template === "cli" && !hasApi(c) && !hasUi(h.what)
              : c.template === h.what && !hasApi(c) && hasUi(h.what)
      observe("picker", { ok: apiOk })
      return
    }

    if (h.kind === "command-and-summary") {
      const w: "web" | "api" = h.what === "api" ? "api" : "web"
      const starters = mixRows(w)
        .map((r) => r.value)
        .filter((v): v is Exclude<Mix, "basics"> => v !== "basics")
      const s = starters[h.starterIdx % starters.length]
      const ticks = s ? ticked(s) : []
      const c = s ? choose(w, s, ticks) : choose(w, "basics", [])
      const mcp = h.mcpMode === "unset" ? undefined : h.mcpMode === "yes"
      const cmd = command("bunx create-dobby-kit", "demo", c, h.theme, mcp)
      const lines = summary(w, c, ticks, h.theme, mcp)
      const themeFlagOk =
        h.theme === "dobby" ? !cmd.includes("--theme") : cmd.includes("--theme custom")
      const mcpFlagOk =
        mcp === undefined
          ? !cmd.includes("--mcp") && !cmd.includes("--no-mcp")
          : mcp
            ? cmd.includes("--mcp")
            : cmd.includes("--no-mcp")
      const summaryOk =
        lines.some((l) => l.startsWith("Theme: ")) &&
        (mcp === undefined
          ? !lines.some((l) => l.includes("MCP"))
          : lines.some((l) => l.includes(mcp ? "yes" : "no")))
      observe("picker", { ok: themeFlagOk && mcpFlagOk && summaryOk })
      return
    }

    if (h.kind === "answer-short-circuit") {
      let asked = 0
      const res = await answer(h.applies, h.hasGiven ? "from-flag" : undefined, async () => {
        asked++
        return "from-prompt"
      })
      const ok = !h.applies
        ? res === undefined && asked === 0
        : h.hasGiven
          ? res === "from-flag" && asked === 0
          : res === "from-prompt" && asked === 1
      observe("picker", { ok })
      return
    }

    const dir = mkdtempSync(join(tmpdir(), "dk-pick-"))
    try {
      mkdirSync(join(dir, "empty-dir"))
      mkdirSync(join(dir, "non-empty"))
      writeFileSync(join(dir, "non-empty/a.txt"), "hi")
      const ok =
        typeof nameError("-flag", dir) === "string" &&
        typeof nameError("non-empty", dir) === "string" &&
        nameError("empty-dir", dir) === undefined &&
        nameError("fresh-app", dir) === undefined &&
        nameError(undefined, dir) === undefined
      observe("picker", { ok })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const r = obs.find((o) => o.checkpoint === "picker")?.value as { ok: boolean } | undefined
    if (!r) return violation("picker", "missing observation", "picker contract")
    if (!r.ok) return violation("picker", "picker invariant failed", "picker contract")
    return pass
  },
  calibrations: [
    {
      name: "broken starter roundtrip is caught",
      law: "picker contract",
      history: { constructed: "every starter round-trips through ticked and choose" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "picker" ? { ...o, value: { ok: false } } : o)),
    },
    {
      name: "broken answer short-circuit is caught",
      law: "picker contract",
      history: { constructed: "answer short-circuits when inapplicable or given" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "picker" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})
