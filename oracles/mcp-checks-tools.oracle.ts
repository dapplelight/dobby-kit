/**
 * This oracle owns `@dobbykit/mcp`'s static validators (`checkTheme`, `checkApp`) and MCP tool,
 * resource, prompt, and error-mapping registry (`mapError`, `dobbyKitTools`, `dobbyKitResources`,
 * `dobbyKitPrompts`).
 * Owns: packages/mcp/src/checks.ts#checkTheme, packages/mcp/src/checks.ts#checkApp, packages/mcp/src/tools.ts#mapError, packages/mcp/src/tools.ts#dobbyKitTools, packages/mcp/src/tools.ts#dobbyKitResources, packages/mcp/src/tools.ts#dobbyKitPrompts
 *
 * ```ts
 * checkTheme(shippedDobbyCss).ok                        // -> true
 * checkTheme(cssWithStockRepaint).ok                    // -> false (contract.stock-palette)
 * checkApp({ "src/api.ts": "import { Hono } from 'hono'; const x = process.env.A" }).ok // -> false
 * mapError(new DobbyKitMcpError("NOT_FOUND", "missing")) // -> { code: "NOT_FOUND", message: "missing" }
 * ```
 *
 * Laws.
 * `checkTheme contract and WCAG contrast`: shipped themes pass `checkTheme`; removing required
 * tokens, repainting Tailwind stock colours, embedding `@source`, low-contrast pairs, or
 * unreadable colour values each fail with their specific error check; comments never trigger false
 * positives; and result accounting (`ok === (errors === 0)`, `errors + warnings === findings.length`,
 * `passed` disjoint from failed checks) always holds.
 * `checkApp convention enforcement`: clean Worker + web apps pass with 0 errors; module-scope env
 * reads in Worker files, `rateLimit` without `trust`/`keyFor`, `sameSite: "none"` without CSRF,
 * `createEnv` without `initRuntimeEnv`, and `@dobbykit/tokens` CSS without `@source` for
 * `@dobbykit/ui` each produce an error; reads inside handlers, `Bun.serve` entries, tests, and
 * `node_modules/`/`dist/` files do not trigger false positives.
 * `MCP tools, error mapping, resources, and prompts`: `mapError` forwards `DobbyKitMcpError` and
 * `DobbyKitDbError` shapes while hiding plain `Error`s; `dobbyKitTools` exposes unique read-only
 * tools whose lookup handlers return canonical data or throw `NOT_FOUND`/`BAD_REQUEST`;
 * `build_theme` yields zero WCAG contrast failures; resources and prompts round-trip cleanly.
 *
 * Authority: `packages/mcp/src/checks.ts` and `packages/mcp/src/tools.ts`.
 *
 * Limits: exercises pure in-memory CSS, virtual file maps, and direct tool/resource/prompt
 * invocations without network or filesystem I/O.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { checkApp, checkTheme } from "../packages/mcp/src/checks.ts"
import { INDEX } from "../packages/mcp/src/generated/index.ts"
import {
  DobbyKitMcpError,
  dobbyKitPrompts,
  dobbyKitResources,
  dobbyKitTools,
  mapError,
} from "../packages/mcp/src/tools.ts"

const DOBBY_CSS = INDEX.themes.find((t) => t.name === "dobby")?.css ?? ""

// ---------------------------------------------------------------- Property 1: checkTheme

type ThemeCase =
  | "shipped-clean"
  | "commented-violations-ignored"
  | "missing-required"
  | "stock-palette-repaint"
  | "embedded-at-source"
  | "low-contrast"
  | "unreadable-color"

type ThemeHistory = {
  kind: ThemeCase
  stockColor: "red" | "blue" | "emerald" | "slate"
  stockShade: 100 | 500 | 700
}

oracleProperty({
  id: "mcp-checks-tools/checkTheme validates contract tokens, stock palette, @source, and WCAG contrast",
  owns: ["packages/mcp/src/checks.ts#checkTheme"],
  law: {
    statement:
      "checkTheme passes shipped themes and ignores commented-out directives, while flagging missing required tokens, stock palette repaints, @source directives, low-contrast pairs, and unreadable colour values with exact accounting invariants.",
    authority: "packages/mcp/src/checks.ts#checkTheme",
    limits: "Mutates the shipped dobby theme CSS across all contract violation categories.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ThemeCase>(
        "shipped-clean",
        "commented-violations-ignored",
        "missing-required",
        "stock-palette-repaint",
        "embedded-at-source",
        "low-contrast",
        "unreadable-color",
      ),
      stockColor: fc.constantFrom(
        "red" as const,
        "blue" as const,
        "emerald" as const,
        "slate" as const,
      ),
      stockShade: fc.constantFrom(100 as const, 500 as const, 700 as const),
    }),
    states: [
      "theme-clean",
      "theme-comments-ignored",
      "theme-missing-req",
      "theme-stock-err",
      "theme-source-err",
      "theme-contrast-err",
    ],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "shipped dobby theme passes cleanly",
        enters: ["theme-clean"],
        build: (): ThemeHistory => ({
          kind: "shipped-clean",
          stockColor: "red",
          stockShade: 500,
        }),
      },
      {
        name: "commented @source and stock token ignored",
        enters: ["theme-comments-ignored"],
        build: (): ThemeHistory => ({
          kind: "commented-violations-ignored",
          stockColor: "blue",
          stockShade: 500,
        }),
      },
      {
        name: "missing required token fails contract.required",
        enters: ["theme-missing-req"],
        build: (): ThemeHistory => ({
          kind: "missing-required",
          stockColor: "red",
          stockShade: 500,
        }),
      },
      {
        name: "stock palette repaint fails contract.stock-palette",
        enters: ["theme-stock-err"],
        build: (): ThemeHistory => ({
          kind: "stock-palette-repaint",
          stockColor: "emerald",
          stockShade: 700,
        }),
      },
      {
        name: "embedded @source fails contract.no-source",
        enters: ["theme-source-err"],
        build: (): ThemeHistory => ({
          kind: "embedded-at-source",
          stockColor: "slate",
          stockShade: 100,
        }),
      },
      {
        name: "low contrast pair fails contrast",
        enters: ["theme-contrast-err"],
        build: (): ThemeHistory => ({
          kind: "low-contrast",
          stockColor: "red",
          stockShade: 500,
        }),
      },
      {
        name: "unreadable colour fails contrast",
        enters: ["theme-contrast-err"],
        build: (): ThemeHistory => ({
          kind: "unreadable-color",
          stockColor: "red",
          stockShade: 500,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const expectCheck: Record<ThemeCase, string | null> = {
      "shipped-clean": null,
      "commented-violations-ignored": null,
      "missing-required": "contract.required",
      "stock-palette-repaint": "contract.stock-palette",
      "embedded-at-source": "contract.no-source",
      "low-contrast": "contrast",
      "unreadable-color": "contrast",
    }
    return {
      expectOk: expectCheck[h.kind] === null,
      expectErrorCheck: expectCheck[h.kind],
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "shipped-clean":
        return ["theme-clean"]
      case "commented-violations-ignored":
        return ["theme-comments-ignored"]
      case "missing-required":
        return ["theme-missing-req"]
      case "stock-palette-repaint":
        return ["theme-stock-err"]
      case "embedded-at-source":
        return ["theme-source-err"]
      case "low-contrast":
      case "unreadable-color":
        return ["theme-contrast-err"]
    }
  },
  driver: (h, observe) => {
    let css = DOBBY_CSS
    if (h.kind === "commented-violations-ignored") {
      css = `${DOBBY_CSS}\n/* @source "../bad"; --color-${h.stockColor}-${h.stockShade}: #000; */`
    } else if (h.kind === "missing-required") {
      const req = INDEX.tokens.find((t) => t.kind === "required")?.name ?? "--color-background"
      css = DOBBY_CSS.replaceAll(req, "--color-renamed-token")
    } else if (h.kind === "stock-palette-repaint") {
      css = `${DOBBY_CSS}\n@theme inline { --color-${h.stockColor}-${h.stockShade}: #112233; }`
    } else if (h.kind === "embedded-at-source") {
      css = `${DOBBY_CSS}\n@source "../node_modules/@dobbykit/ui/dist";`
    } else if (h.kind === "low-contrast") {
      css = DOBBY_CSS.replace(/--text-primary\s*:[^;]+;/, "--text-primary: #f6f5f1;")
    } else if (h.kind === "unreadable-color") {
      css = DOBBY_CSS.replace(/--text-primary\s*:[^;]+;/, "--text-primary: color(bogus 1 2 3);")
    }
    const res = checkTheme(css)
    const failedChecks = new Set(res.findings.map((f) => f.check))
    const accountingOk =
      res.ok === (res.errors === 0) &&
      res.errors + res.warnings === res.findings.length &&
      res.passed.every((p) => !failedChecks.has(p))
    observe("theme", {
      ok: res.ok,
      errors: res.errors,
      accountingOk,
      contrastChecked: res.contrast.checked,
      errorChecks: res.findings.filter((f) => f.level === "error").map((f) => f.check),
    })
  },
  check: (_h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "theme")?.value as
      | {
          ok: boolean
          errors: number
          accountingOk: boolean
          contrastChecked: number
          errorChecks: string[]
        }
      | undefined
    if (!r) return violation("theme", "missing observation", "checkTheme contract")
    if (!r.accountingOk) {
      return violation("theme", "result accounting invariant broken", "checkTheme contract", { r })
    }
    if (expected.expectOk) {
      if (!r.ok || r.contrastChecked === 0) {
        return violation(
          "theme",
          "expected clean theme to pass with contrast checks",
          "checkTheme contract",
          { r },
        )
      }
      return pass
    }
    if (r.ok || !expected.expectErrorCheck || !r.errorChecks.includes(expected.expectErrorCheck)) {
      return violation(
        "theme",
        `expected error check ${expected.expectErrorCheck}, got ${JSON.stringify(r)}`,
        "checkTheme contract",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "stock palette repaint passing is caught",
      law: "checkTheme contract",
      history: { constructed: "stock palette repaint fails contract.stock-palette" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "theme"
            ? {
                ...o,
                value: {
                  ok: true,
                  errors: 0,
                  accountingOk: true,
                  contrastChecked: 10,
                  errorChecks: [],
                },
              }
            : o,
        ),
    },
    {
      name: "low contrast passing is caught",
      law: "checkTheme contract",
      history: { constructed: "low contrast pair fails contrast" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "theme"
            ? {
                ...o,
                value: {
                  ok: true,
                  errors: 0,
                  accountingOk: true,
                  contrastChecked: 10,
                  errorChecks: [],
                },
              }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: checkApp

type AppCase =
  | "clean-app"
  | "env-module-scope-err"
  | "env-in-handler-ok"
  | "env-in-bun-serve-ok"
  | "env-in-test-ignored"
  | "rate-limit-no-trust-err"
  | "csrf-samesite-none-err"
  | "env-schema-no-init-err"
  | "tailwind-missing-source-err"
  | "node-modules-ignored"

type AppHistory = {
  kind: AppCase
  envRuntime: "process.env" | "Bun.env"
}

const CLEAN_WRANGLER = JSON.stringify({
  name: "my-api",
  main: "src/index.ts",
  vars: { WEB_URL: "https://app.example.com" },
})

const CLEAN_API = `
import { Hono } from "hono"
import { z } from "zod"
import { createEnv, initRuntimeEnv } from "@dobbykit/server/env"
import { errorHandler } from "@dobbykit/server/http"
import { csrfMiddleware } from "@dobbykit/server/middleware/csrf"
import { rateLimit } from "@dobbykit/server/middleware/rate-limit"

const env = createEnv(z.object({
  WEB_URL: z.string(),
}))

const app = new Hono()
app.use("*", async (c, next) => {
  initRuntimeEnv(c.env)
  await next()
})
app.use("/api/*", rateLimit({ max: 60, trust: "cloudflare" }))
app.use("/api/*", csrfMiddleware({ originEnvKeys: ["WEB_URL"] }))
app.onError(errorHandler({ isProduction: true }))
export default app
`

const CLEAN_CSS = `
@import "tailwindcss";
@import "@dobbykit/tokens/dobby.css";
@import "@dobbykit/tokens/base.css";
@source "../node_modules/@dobbykit/ui/dist";
`

oracleProperty({
  id: "mcp-checks-tools/checkApp enforces server conventions, env hygiene, CSRF, rateLimit, and CSS @source",
  owns: ["packages/mcp/src/checks.ts#checkApp"],
  law: {
    statement:
      "checkApp passes clean Worker+web apps and ignores test/node_modules/Bun.serve files, while emitting errors for module-scope env reads in server modules, rateLimit without trust/keyFor, sameSite:'none' without CSRF, createEnv without initRuntimeEnv on Workers, and @dobbykit/tokens CSS without @source for @dobbykit/ui.",
    authority: "packages/mcp/src/checks.ts#checkApp",
    limits: "Uses synthetic virtual file maps representing Worker API and web app layouts.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<AppCase>(
        "clean-app",
        "env-module-scope-err",
        "env-in-handler-ok",
        "env-in-bun-serve-ok",
        "env-in-test-ignored",
        "rate-limit-no-trust-err",
        "csrf-samesite-none-err",
        "env-schema-no-init-err",
        "tailwind-missing-source-err",
        "node-modules-ignored",
      ),
      envRuntime: fc.constantFrom("process.env" as const, "Bun.env" as const),
    }),
    states: [
      "app-clean",
      "app-env-scope-err",
      "app-rate-limit-err",
      "app-csrf-err",
      "app-env-schema-err",
      "app-tailwind-err",
    ],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "clean worker + web app passes",
        enters: ["app-clean"],
        build: (): AppHistory => ({ kind: "clean-app", envRuntime: "process.env" }),
      },
      {
        name: "env read inside handler is allowed",
        enters: ["app-clean"],
        build: (): AppHistory => ({ kind: "env-in-handler-ok", envRuntime: "process.env" }),
      },
      {
        name: "env read in Bun.serve entry is allowed",
        enters: ["app-clean"],
        build: (): AppHistory => ({ kind: "env-in-bun-serve-ok", envRuntime: "Bun.env" }),
      },
      {
        name: "env read in test file is ignored",
        enters: ["app-clean"],
        build: (): AppHistory => ({ kind: "env-in-test-ignored", envRuntime: "process.env" }),
      },
      {
        name: "node_modules bad file is ignored",
        enters: ["app-clean"],
        build: (): AppHistory => ({ kind: "node-modules-ignored", envRuntime: "process.env" }),
      },
      {
        name: "module-scope env read fails env-module-scope",
        enters: ["app-env-scope-err"],
        build: (): AppHistory => ({ kind: "env-module-scope-err", envRuntime: "process.env" }),
      },
      {
        name: "rateLimit without trust fails rate-limit",
        enters: ["app-rate-limit-err"],
        build: (): AppHistory => ({ kind: "rate-limit-no-trust-err", envRuntime: "process.env" }),
      },
      {
        name: "sameSite none without csrfMiddleware fails csrf",
        enters: ["app-csrf-err"],
        build: (): AppHistory => ({ kind: "csrf-samesite-none-err", envRuntime: "process.env" }),
      },
      {
        name: "createEnv without initRuntimeEnv fails env-schema",
        enters: ["app-env-schema-err"],
        build: (): AppHistory => ({ kind: "env-schema-no-init-err", envRuntime: "process.env" }),
      },
      {
        name: "tokens import without @source fails tailwind-source",
        enters: ["app-tailwind-err"],
        build: (): AppHistory => ({
          kind: "tailwind-missing-source-err",
          envRuntime: "process.env",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const expectedCheck: Record<AppCase, string | null> = {
      "clean-app": null,
      "env-in-handler-ok": null,
      "env-in-bun-serve-ok": null,
      "env-in-test-ignored": null,
      "node-modules-ignored": null,
      "env-module-scope-err": "env-module-scope",
      "rate-limit-no-trust-err": "rate-limit",
      "csrf-samesite-none-err": "csrf",
      "env-schema-no-init-err": "env-schema",
      "tailwind-missing-source-err": "tailwind-source",
    }
    return {
      expectOk: expectedCheck[h.kind] === null,
      expectErrorCheck: expectedCheck[h.kind],
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "clean-app":
      case "env-in-handler-ok":
      case "env-in-bun-serve-ok":
      case "env-in-test-ignored":
      case "node-modules-ignored":
        return ["app-clean"]
      case "env-module-scope-err":
        return ["app-env-scope-err"]
      case "rate-limit-no-trust-err":
        return ["app-rate-limit-err"]
      case "csrf-samesite-none-err":
        return ["app-csrf-err"]
      case "env-schema-no-init-err":
        return ["app-env-schema-err"]
      case "tailwind-missing-source-err":
        return ["app-tailwind-err"]
    }
  },
  driver: (h, observe) => {
    const files: Record<string, string> = {
      "wrangler.jsonc": CLEAN_WRANGLER,
      "src/index.ts": CLEAN_API,
      "src/app.css": CLEAN_CSS,
    }
    if (h.kind === "env-module-scope-err") {
      files["src/bad.ts"] =
        `import { Hono } from "hono"\nconst KEY = ${h.envRuntime}.SECRET\nexport const h = new Hono()`
    } else if (h.kind === "env-in-handler-ok") {
      files["src/ok.ts"] =
        `import { Hono } from "hono"\nexport const fn = () => { return ${h.envRuntime}.SECRET }`
    } else if (h.kind === "env-in-bun-serve-ok") {
      files["src/bun-entry.ts"] =
        `import { Hono } from "hono"\nconst port = Number(${h.envRuntime}.PORT)\nBun.serve({ port, fetch: new Hono().fetch })`
    } else if (h.kind === "env-in-test-ignored") {
      files["src/index.test.ts"] =
        `import { Hono } from "hono"\nconst x = ${h.envRuntime}.SECRET\nexport const a = new Hono()`
    } else if (h.kind === "node-modules-ignored") {
      files["node_modules/pkg/index.ts"] =
        `import { Hono } from "hono"\nconst x = ${h.envRuntime}.SECRET`
    } else if (h.kind === "rate-limit-no-trust-err") {
      files["src/index.ts"] = CLEAN_API.replace(
        'rateLimit({ max: 60, trust: "cloudflare" })',
        "rateLimit({ max: 60 })",
      )
    } else if (h.kind === "csrf-samesite-none-err") {
      files["src/index.ts"] =
        `${CLEAN_API.replace('app.use("/api/*", csrfMiddleware({ originEnvKeys: ["WEB_URL"] }))', "")}\nconst opts = { sameSite: "none" }\n`
    } else if (h.kind === "env-schema-no-init-err") {
      files["src/index.ts"] = CLEAN_API.replace("initRuntimeEnv(c.env)", "// omitted")
    } else if (h.kind === "tailwind-missing-source-err") {
      files["src/app.css"] = '@import "tailwindcss";\n@import "@dobbykit/tokens/dobby.css";\n'
    }

    const res = checkApp(files)
    const failed = new Set(res.findings.map((f) => f.check))
    const accountingOk =
      res.ok === (res.errors === 0) &&
      res.errors + res.warnings === res.findings.length &&
      res.passed.every((p) => !failed.has(p))
    observe("app", {
      ok: res.ok,
      accountingOk,
      errorChecks: res.findings.filter((f) => f.level === "error").map((f) => f.check),
    })
  },
  check: (_h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "app")?.value as
      | { ok: boolean; accountingOk: boolean; errorChecks: string[] }
      | undefined
    if (!r) return violation("app", "missing observation", "checkApp contract")
    if (!r.accountingOk) {
      return violation("app", "accounting invariant broken", "checkApp contract", { r })
    }
    if (expected.expectOk) {
      if (!r.ok) {
        return violation(
          "app",
          `expected clean app, got errors: ${r.errorChecks.join(", ")}`,
          "checkApp contract",
        )
      }
      return pass
    }
    if (r.ok || !expected.expectErrorCheck || !r.errorChecks.includes(expected.expectErrorCheck)) {
      return violation(
        "app",
        `expected error check ${expected.expectErrorCheck}, got ${JSON.stringify(r)}`,
        "checkApp contract",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "module-scope env read passing is caught",
      law: "checkApp contract",
      history: { constructed: "module-scope env read fails env-module-scope" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "app"
            ? { ...o, value: { ok: true, accountingOk: true, errorChecks: [] } }
            : o,
        ),
    },
    {
      name: "missing @source passing is caught",
      law: "checkApp contract",
      history: { constructed: "tokens import without @source fails tailwind-source" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "app"
            ? { ...o, value: { ok: true, accountingOk: true, errorChecks: [] } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 3: tools / mapError / resources / prompts

type ToolCase =
  | "map-error"
  | "registry-invariants"
  | "get-export-ok"
  | "get-export-not-found"
  | "get-component-ok"
  | "get-theme-ok"
  | "build-theme-contrast"
  | "check-app-bad-request"
  | "resources-and-prompts"

type ToolHistory = {
  kind: ToolCase
  brandHex: "#2563eb" | "#e11d48" | "#059669" | "#7c3aed"
  includeCss: boolean
  fsEnabled: boolean
}

const SAMPLE_EXPORT = INDEX.exports.find((e) => e.symbols.length > 0)
const SAMPLE_EXPORT_PATH = SAMPLE_EXPORT?.path ?? "@dobbykit/server/http"
const SAMPLE_EXPORT_SYMBOL = SAMPLE_EXPORT?.symbols[0]?.name ?? "errorHandler"

oracleProperty({
  id: "mcp-checks-tools/dobbyKitTools, mapError, resources, and prompts contract",
  owns: [
    "packages/mcp/src/tools.ts#mapError",
    "packages/mcp/src/tools.ts#dobbyKitTools",
    "packages/mcp/src/tools.ts#dobbyKitResources",
    "packages/mcp/src/tools.ts#dobbyKitPrompts",
  ],
  law: {
    statement:
      "mapError forwards DobbyKitMcpError and DobbyKitDbError while hiding plain Errors; dobbyKitTools exposes unique read-only tools whose lookup and builder handlers satisfy NOT_FOUND/BAD_REQUEST and zero-contrast-failure invariants; dobbyKitResources and dobbyKitPrompts enumerate and render cleanly.",
    authority: "packages/mcp/src/tools.ts",
    limits: "Invokes tool handlers directly with parsed Zod inputs.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ToolCase>(
        "map-error",
        "registry-invariants",
        "get-export-ok",
        "get-export-not-found",
        "get-component-ok",
        "get-theme-ok",
        "build-theme-contrast",
        "check-app-bad-request",
        "resources-and-prompts",
      ),
      brandHex: fc.constantFrom(
        "#2563eb" as const,
        "#e11d48" as const,
        "#059669" as const,
        "#7c3aed" as const,
      ),
      includeCss: fc.boolean(),
      fsEnabled: fc.boolean(),
    }),
    states: [
      "err-mapping",
      "tool-registry",
      "tool-lookup",
      "tool-not-found",
      "theme-builder",
      "res-prompts",
    ],
    measured: [],
    runs: 90,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "mapError distinguishes MCP/DB errors from plain errors",
        enters: ["err-mapping"],
        build: (): ToolHistory => ({
          kind: "map-error",
          brandHex: "#2563eb",
          includeCss: false,
          fsEnabled: false,
        }),
      },
      {
        name: "tool registry has unique read-only tools",
        enters: ["tool-registry"],
        build: (): ToolHistory => ({
          kind: "registry-invariants",
          brandHex: "#2563eb",
          includeCss: false,
          fsEnabled: true,
        }),
      },
      {
        name: "get_export returns known symbol",
        enters: ["tool-lookup"],
        build: (): ToolHistory => ({
          kind: "get-export-ok",
          brandHex: "#2563eb",
          includeCss: false,
          fsEnabled: false,
        }),
      },
      {
        name: "get_export throws NOT_FOUND on unknown symbol",
        enters: ["tool-not-found"],
        build: (): ToolHistory => ({
          kind: "get-export-not-found",
          brandHex: "#2563eb",
          includeCss: false,
          fsEnabled: false,
        }),
      },
      {
        name: "get_component resolves PascalCase and kebab-case",
        enters: ["tool-lookup"],
        build: (): ToolHistory => ({
          kind: "get-component-ok",
          brandHex: "#2563eb",
          includeCss: false,
          fsEnabled: false,
        }),
      },
      {
        name: "get_theme strips .css and respects include_css",
        enters: ["tool-lookup"],
        build: (): ToolHistory => ({
          kind: "get-theme-ok",
          brandHex: "#2563eb",
          includeCss: true,
          fsEnabled: false,
        }),
      },
      {
        name: "build_theme produces zero WCAG contrast failures",
        enters: ["theme-builder"],
        build: (): ToolHistory => ({
          kind: "build-theme-contrast",
          brandHex: "#e11d48",
          includeCss: false,
          fsEnabled: false,
        }),
      },
      {
        name: "check_app without files throws BAD_REQUEST",
        enters: ["tool-not-found"],
        build: (): ToolHistory => ({
          kind: "check-app-bad-request",
          brandHex: "#2563eb",
          includeCss: false,
          fsEnabled: false,
        }),
      },
      {
        name: "resources and prompts list, read, and render",
        enters: ["res-prompts"],
        build: (): ToolHistory => ({
          kind: "resources-and-prompts",
          brandHex: "#059669",
          includeCss: false,
          fsEnabled: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    switch (h.kind) {
      case "map-error":
        return ["err-mapping"]
      case "registry-invariants":
        return ["tool-registry"]
      case "get-export-ok":
      case "get-component-ok":
      case "get-theme-ok":
        return ["tool-lookup"]
      case "get-export-not-found":
      case "check-app-bad-request":
        return ["tool-not-found"]
      case "build-theme-contrast":
        return ["theme-builder"]
      case "resources-and-prompts":
        return ["res-prompts"]
    }
  },
  driver: async (h, observe) => {
    const tools = dobbyKitTools({ fs: h.fsEnabled })
    const byName = (name: string) => tools.find((t) => t.name === name)
    const fakeCtx = {} as Parameters<(typeof tools)[number]["handler"]>[1]

    if (h.kind === "map-error") {
      const mcpErr = new DobbyKitMcpError("NOT_FOUND", "no doc")
      const dbErr = Object.assign(new Error("bad query"), {
        name: "DobbyKitDbError",
        code: "INVALID_QUERY",
      })
      const plain = new Error("internal secret")
      const ok =
        mapError(mcpErr)?.code === "NOT_FOUND" &&
        mapError(dbErr)?.code === "INVALID_QUERY" &&
        mapError(plain) === undefined &&
        mapError("string-err") === undefined
      observe("tools", { ok })
      return
    }

    if (h.kind === "registry-invariants") {
      const names = tools.map((t) => t.name)
      const unique = new Set(names).size === names.length
      const allReadOnly = tools.every((t) => t.annotations?.readOnlyHint === true)
      observe("tools", { ok: unique && allReadOnly && tools.length >= 15 })
      return
    }

    if (h.kind === "get-export-ok") {
      const t = byName("get_export")
      const out = (await t?.handler(
        { path: SAMPLE_EXPORT_PATH, symbol: SAMPLE_EXPORT_SYMBOL },
        fakeCtx,
      )) as { path?: string; name?: string } | undefined
      observe("tools", {
        ok: out?.path === SAMPLE_EXPORT_PATH && out?.name === SAMPLE_EXPORT_SYMBOL,
      })
      return
    }

    if (h.kind === "get-export-not-found") {
      const t = byName("get_export")
      try {
        await t?.handler({ path: "@dobbykit/nonexistent", symbol: "Nope" }, fakeCtx)
        observe("tools", { ok: false })
      } catch (e) {
        observe("tools", { ok: e instanceof DobbyKitMcpError && e.code === "NOT_FOUND" })
      }
      return
    }

    if (h.kind === "get-component-ok") {
      const t = byName("get_component")
      const out = (await t?.handler({ name: "Button" }, fakeCtx)) as { name?: string } | undefined
      observe("tools", { ok: out?.name === "button" })
      return
    }

    if (h.kind === "get-theme-ok") {
      const t = byName("get_theme")
      const out = (await t?.handler({ name: "dobby.css", include_css: h.includeCss }, fakeCtx)) as
        | { name?: string; css?: string }
        | undefined
      const hasCss = typeof out?.css === "string" && out.css.length > 0
      observe("tools", { ok: out?.name === "dobby" && hasCss === h.includeCss })
      return
    }

    if (h.kind === "build-theme-contrast") {
      const t = byName("build_theme")
      const out = (await t?.handler(
        { brand: h.brandHex, base: "dobby", mode: "both", format: "css" },
        fakeCtx,
      )) as { contrast?: { checked: number; failed: string[] }; css?: string } | undefined
      observe("tools", {
        ok:
          (out?.contrast?.checked ?? 0) > 0 &&
          (out?.contrast?.failed.length ?? 1) === 0 &&
          typeof out?.css === "string" &&
          out.css.includes(":root"),
      })
      return
    }

    if (h.kind === "check-app-bad-request") {
      const t = byName("check_app")
      try {
        await t?.handler({}, fakeCtx)
        observe("tools", { ok: false })
      } catch (e) {
        observe("tools", { ok: e instanceof DobbyKitMcpError && e.code === "BAD_REQUEST" })
      }
      return
    }

    const resources = dobbyKitResources()
    const docsRes = resources[0]
    const listed = docsRes?.list ? await docsRes.list(fakeCtx) : []
    const first = listed[0]
    const readBack =
      docsRes && first
        ? await docsRes.read({ uri: first.uri, variables: { name: first.name } }, fakeCtx)
        : null
    const missingRead = docsRes
      ? await docsRes.read(
          { uri: "dobbykit://docs/__nope__", variables: { name: "__nope__" } },
          fakeCtx,
        )
      : "not-null"
    const prompts = dobbyKitPrompts()
    const rendered = await Promise.all(
      prompts.map((p) =>
        p.render({ idea: "invoice tracker", target: "my-app", feature: "rate limit" }, fakeCtx),
      ),
    )
    observe("tools", {
      ok:
        listed.length > 0 &&
        typeof readBack === "string" &&
        readBack.length > 0 &&
        missingRead === null &&
        prompts.length === 3 &&
        rendered.every((r) => typeof r === "string" && r.length > 20),
    })
  },
  check: (_h, obs) => {
    const r = obs.find((o) => o.checkpoint === "tools")?.value as { ok: boolean } | undefined
    if (!r) return violation("tools", "missing observation", "mcp tools contract")
    if (!r.ok)
      return violation("tools", "MCP tool/resource/prompt invariant failed", "mcp tools contract")
    return pass
  },
  calibrations: [
    {
      name: "plain Error leaked by mapError is caught",
      law: "mcp tools contract",
      history: { constructed: "mapError distinguishes MCP/DB errors from plain errors" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "tools" ? { ...o, value: { ok: false } } : o)),
    },
    {
      name: "build_theme contrast failure is caught",
      law: "mcp tools contract",
      history: { constructed: "build_theme produces zero WCAG contrast failures" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "tools" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})
