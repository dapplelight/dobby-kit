/**
 * This oracle owns `@dobbykit/server`'s markdown XSS sanitization and query-list parsing invariants:
 * `isSafeLinkTarget`, `sanitizeMarkdown`, `queryList`, and `parseQuery`.
 * Owns: packages/server/src/http/sanitize.ts#isSafeLinkTarget, packages/server/src/http/sanitize.ts#sanitizeMarkdown, packages/server/src/http/query-list.ts#queryList, packages/server/src/http/validate.ts#parseQuery
 *
 * ```ts
 * isSafeLinkTarget("jav&#x61;script:alert(1)") // -> false
 * isSafeLinkTarget("/docs/foo:bar") // -> true (colon after slash)
 * sanitizeMarkdown("[x](java\tscript:alert(1)) <script>x</script>") // -> "[x](#) \\<script>x\\</script>"
 * sanitizeMarkdown(sanitizeMarkdown(md)) === sanitizeMarkdown(md) // idempotent
 * parseQuery(c, z.object({ tag: queryList(z.string()).default([]) })) // ?tag=a -> ["a"]; ?tag=a&tag=b -> ["a","b"]
 * ```
 *
 * Laws.
 * `isSafeLinkTarget scheme and obfuscation safety`: allows http, https, mailto, tel (case-insensitively),
 * relative paths, fragments, and colons appearing after `/`, `?`, or `#`; rejects dangerous schemes
 * (`javascript:`, `data:`, `vbscript:`, `file:`) even when obfuscated with mixed case, HTML entities,
 * percent-encoding, or embedded whitespace/control characters.
 * `sanitizeMarkdown XSS neutralization, preservation, and idempotency`: for every markdown document
 * combining prose, raw HTML, inline/reference links, mentions, code spans, fenced code blocks, and
 * control/bidi characters, `sanitizeMarkdown` is idempotent, escapes all raw `<` outside code,
 * rewrites unsafe inline and reference targets to `#`, preserves safe links, kit-db mention tokens,
 * code spans, and fenced code blocks, and strips control/bidi characters while normalizing CRLF.
 * `queryList and parseQuery single, repeated, missing, and invalid params`: via Hono `app.request`,
 * `queryList` wraps a single query string into a 1-element array, preserves order for repeated keys,
 * respects `.default([])` and `.optional()` when missing, and rejects missing required lists or
 * invalid coerced items with 400 `VALIDATION_FAILED` and dotted `fieldErrors` paths.
 *
 * Authority: `packages/server/src/http/sanitize.ts`, `packages/server/src/http/query-list.ts`, and
 * `packages/server/src/http/validate.ts` JSDoc.
 *
 * Limits: tests pure functions directly and `parseQuery`/`queryList` via Hono `app.request()`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import { errorHandler } from "../packages/server/src/http/errors.ts"
import { queryList } from "../packages/server/src/http/query-list.ts"
import { isSafeLinkTarget, sanitizeMarkdown } from "../packages/server/src/http/sanitize.ts"
import { parseQuery } from "../packages/server/src/http/validate.ts"

// ---- law 1: isSafeLinkTarget scheme and obfuscation safety ------------------------------------------

type LinkKind =
  | "safe-scheme"
  | "safe-relative"
  | "safe-colon-after-slash"
  | "unsafe-plain"
  | "unsafe-entity"
  | "unsafe-control"
  | "unsafe-percent"

type LinkHistory = {
  kind: LinkKind
  variant: 0 | 1 | 2 | 3
}

const LINK_CASES: Record<LinkKind, readonly string[]> = {
  "safe-scheme": [
    "https://example.com/a",
    "HTTP://EXAMPLE.COM",
    "mailto:user@example.com",
    "tel:+15551234567",
  ],
  "safe-relative": ["/docs/guide", "#section-1", "?page=2", "relative/path.html"],
  "safe-colon-after-slash": [
    "/wiki/Category:Security",
    "?next=javascript:alert(1)",
    "#note:123",
    "dir/file:v2",
  ],
  "unsafe-plain": [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
  ],
  "unsafe-entity": [
    "jav&#x61;script:alert(1)",
    "&#106;avascript:alert(1)",
    "javascript&colon;alert(1)",
    "java&tab;script:alert(1)",
  ],
  "unsafe-control": [
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0000javascript:alert(1)",
    "  java\rscript:alert(1)",
  ],
  "unsafe-percent": [
    "%6aavascript:alert(1)",
    "java%73cript:alert(1)",
    "data%3atext/html,hi",
    "%66ile:///etc/passwd",
  ],
}

oracleProperty({
  id: "server-sanitize-query/isSafeLinkTarget scheme and obfuscation safety",
  owns: ["packages/server/src/http/sanitize.ts#isSafeLinkTarget"],
  law: {
    statement:
      "isSafeLinkTarget accepts http/https/mailto/tel, relative URLs, and colons after / ? #, while rejecting dangerous schemes even when obfuscated with case, HTML entities, control/whitespace chars, or percent-encoding.",
    authority: "packages/server/src/http/sanitize.ts#isSafeLinkTarget JSDoc.",
    limits: "Evaluates representative safe and obfuscated dangerous URL payloads.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<LinkKind>(
        "safe-scheme",
        "safe-relative",
        "safe-colon-after-slash",
        "unsafe-plain",
        "unsafe-entity",
        "unsafe-control",
        "unsafe-percent",
      ),
      variant: fc.constantFrom(0 as const, 1 as const, 2 as const, 3 as const),
    }),
    states: [
      "safe-scheme",
      "safe-relative",
      "safe-colon-after-slash",
      "unsafe-plain",
      "unsafe-entity-obfuscated",
      "unsafe-control-obfuscated",
      "unsafe-percent-encoded",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "safe https scheme allowed",
        enters: ["safe-scheme"],
        build: (): LinkHistory => ({ kind: "safe-scheme", variant: 0 }),
      },
      {
        name: "relative path allowed",
        enters: ["safe-relative"],
        build: (): LinkHistory => ({ kind: "safe-relative", variant: 0 }),
      },
      {
        name: "colon after slash allowed",
        enters: ["safe-colon-after-slash"],
        build: (): LinkHistory => ({ kind: "safe-colon-after-slash", variant: 0 }),
      },
      {
        name: "plain javascript scheme rejected",
        enters: ["unsafe-plain"],
        build: (): LinkHistory => ({ kind: "unsafe-plain", variant: 0 }),
      },
      {
        name: "entity-obfuscated javascript scheme rejected",
        enters: ["unsafe-entity-obfuscated"],
        build: (): LinkHistory => ({ kind: "unsafe-entity", variant: 0 }),
      },
      {
        name: "control-char obfuscated javascript scheme rejected",
        enters: ["unsafe-control-obfuscated"],
        build: (): LinkHistory => ({ kind: "unsafe-control", variant: 0 }),
      },
      {
        name: "percent-encoded javascript scheme rejected",
        enters: ["unsafe-percent-encoded"],
        build: (): LinkHistory => ({ kind: "unsafe-percent", variant: 0 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): boolean => h.kind.startsWith("safe-"),
  reached: (h) => {
    switch (h.kind) {
      case "safe-scheme":
        return ["safe-scheme"]
      case "safe-relative":
        return ["safe-relative"]
      case "safe-colon-after-slash":
        return ["safe-colon-after-slash"]
      case "unsafe-plain":
        return ["unsafe-plain"]
      case "unsafe-entity":
        return ["unsafe-entity-obfuscated"]
      case "unsafe-control":
        return ["unsafe-control-obfuscated"]
      case "unsafe-percent":
        return ["unsafe-percent-encoded"]
    }
  },
  driver: async (h, observe) => {
    const url = LINK_CASES[h.kind][h.variant] ?? ""
    observe("safe", isSafeLinkTarget(url))
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "safe")?.value as boolean | undefined
    if (actual === undefined)
      return violation("safe", "missing observation", "isSafeLinkTarget safety")
    if (actual !== expected) {
      return violation("safe", "isSafeLinkTarget diverged from model", "isSafeLinkTarget safety", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allows entity-obfuscated javascript: URL",
      law: "isSafeLinkTarget safety",
      history: { constructed: "entity-obfuscated javascript scheme rejected" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "safe" ? { ...o, value: true } : o)),
    },
  ],
})

// ---- law 2: sanitizeMarkdown XSS neutralization, preservation, and idempotency ----------------------

type MdBlock =
  | "raw-html"
  | "unsafe-inline-link"
  | "unsafe-ref-link"
  | "safe-link"
  | "mention"
  | "code-span"
  | "fenced-code"
  | "control-bidi"

type MdHistory = {
  blocks: MdBlock[]
  useCrlf: boolean
}

type MdObs = {
  idempotent: boolean
  noUnescapedHtmlInProse: boolean
  noUnsafeSchemeOutsideCode: boolean
  mentionPreserved: boolean
  codeSpanPreserved: boolean
  fencedCodePreserved: boolean
  noControlOrBidi: boolean
  noCarriageReturn: boolean
}

const MD_SNIPPETS: Record<MdBlock, string> = {
  "raw-html": "Hello <script>alert(1)</script> and <img src=x onerror=alert(1)>",
  "unsafe-inline-link": "Click [here](jav&#x61;script:alert(1)) or ![x](data:text/html,boom)",
  "unsafe-ref-link": "[bad]: javascript:alert(1)",
  "safe-link": "Visit [docs](https://example.com/docs)",
  mention: "Hi @[Alice Smith](user:u_123-abc)!",
  "code-span": "Use `<script>keep</script>` inline",
  "fenced-code": "```html\n<script>fenced()</script>\n```",
  "control-bidi": "Text\u0000with\u202ebidi\u2066and\u0007bell",
}

const CONTROL_OR_BIDI_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: asserting control/bidi removal
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/

function stripCodeBlocksAndSpans(md: string): string {
  const withoutFences = md.replace(/```[\s\S]*?```/g, "")
  return withoutFences.replace(/`[^`]*`/g, "")
}

oracleProperty({
  id: "server-sanitize-query/sanitizeMarkdown XSS neutralization, preservation, and idempotency",
  owns: ["packages/server/src/http/sanitize.ts#sanitizeMarkdown"],
  law: {
    statement:
      "sanitizeMarkdown is idempotent, escapes all unescaped < outside code, rewrites unsafe inline and reference link targets to #, preserves mentions and code spans/fences verbatim, normalizes CRLF, and strips control and bidi override characters.",
    authority: "packages/server/src/http/sanitize.ts#sanitizeMarkdown JSDoc.",
    limits: "Composes documents from representative markdown blocks with optional CRLF endings.",
  },
  histories: {
    arbitrary: fc.record({
      blocks: fc.array(
        fc.constantFrom<MdBlock>(
          "raw-html",
          "unsafe-inline-link",
          "unsafe-ref-link",
          "safe-link",
          "mention",
          "code-span",
          "fenced-code",
          "control-bidi",
        ),
        { minLength: 1, maxLength: 6 },
      ),
      useCrlf: fc.boolean(),
    }),
    states: [
      "raw-html-escaped",
      "unsafe-inline-link",
      "unsafe-ref-link",
      "mention-preserved",
      "code-span-preserved",
      "fenced-code-preserved",
      "control-bidi-stripped",
    ],
    measured: [],
    runs: 200,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "raw HTML and unsafe inline/ref links neutralized",
        enters: ["raw-html-escaped", "unsafe-inline-link", "unsafe-ref-link"],
        build: (): MdHistory => ({
          blocks: ["raw-html", "unsafe-inline-link", "unsafe-ref-link"],
          useCrlf: true,
        }),
      },
      {
        name: "mentions, code spans, and fenced code preserved",
        enters: ["mention-preserved", "code-span-preserved", "fenced-code-preserved"],
        build: (): MdHistory => ({
          blocks: ["mention", "code-span", "fenced-code", "safe-link"],
          useCrlf: false,
        }),
      },
      {
        name: "control and bidi characters stripped",
        enters: ["control-bidi-stripped"],
        build: (): MdHistory => ({
          blocks: ["control-bidi"],
          useCrlf: true,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): MdObs => ({
    idempotent: true,
    noUnescapedHtmlInProse: true,
    noUnsafeSchemeOutsideCode: true,
    mentionPreserved: true,
    codeSpanPreserved: true,
    fencedCodePreserved: true,
    noControlOrBidi: true,
    noCarriageReturn: true,
  }),
  reached: (h) => {
    const out = new Set<string>()
    for (const b of h.blocks) {
      if (b === "raw-html") out.add("raw-html-escaped")
      else if (b === "unsafe-inline-link") out.add("unsafe-inline-link")
      else if (b === "unsafe-ref-link") out.add("unsafe-ref-link")
      else if (b === "mention") out.add("mention-preserved")
      else if (b === "code-span") out.add("code-span-preserved")
      else if (b === "fenced-code") out.add("fenced-code-preserved")
      else if (b === "control-bidi") out.add("control-bidi-stripped")
    }
    return [...out]
  },
  driver: async (h, observe) => {
    const sep = h.useCrlf ? "\r\n\r\n" : "\n\n"
    const input = h.blocks.map((b) => MD_SNIPPETS[b]).join(sep)
    const once = sanitizeMarkdown(input)
    const twice = sanitizeMarkdown(once)
    const proseOnly = stripCodeBlocksAndSpans(once)

    observe("md", {
      idempotent: once === twice,
      noUnescapedHtmlInProse: !/(?<!\\)</.test(proseOnly),
      noUnsafeSchemeOutsideCode:
        !proseOnly.includes("javascript:") &&
        !proseOnly.includes("jav&#x61;script:") &&
        !proseOnly.includes("data:text/html"),
      mentionPreserved:
        !h.blocks.includes("mention") || once.includes("@[Alice Smith](user:u_123-abc)"),
      codeSpanPreserved:
        !h.blocks.includes("code-span") || once.includes("`<script>keep</script>`"),
      fencedCodePreserved:
        !h.blocks.includes("fenced-code") ||
        once.includes("```html\n<script>fenced()</script>\n```"),
      noControlOrBidi: !CONTROL_OR_BIDI_RE.test(once),
      noCarriageReturn: !once.includes("\r"),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "md")?.value as MdObs | undefined
    if (!actual) return violation("md", "missing observation", "sanitizeMarkdown invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("md", "sanitizeMarkdown violated invariant", "sanitizeMarkdown invariants", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "fails to escape raw HTML in prose",
      law: "sanitizeMarkdown invariants",
      history: { constructed: "raw HTML and unsafe inline/ref links neutralized" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "md"
            ? { ...o, value: { ...(o.value as MdObs), noUnescapedHtmlInProse: false } }
            : o,
        ),
    },
  ],
})

// ---- law 3: queryList and parseQuery single, repeated, missing, and invalid params ------------------

type QueryMode = "default-empty" | "optional" | "required" | "numeric-coerced"

type QueryHistory = {
  mode: QueryMode
  values: string[]
}

type QueryObs = {
  status: number
  code: string | null
  parsed: string[] | number[] | null
  hasFieldError: boolean
}

oracleProperty({
  id: "server-sanitize-query/queryList and parseQuery single, repeated, missing, and invalid params",
  owns: [
    "packages/server/src/http/query-list.ts#queryList",
    "packages/server/src/http/validate.ts#parseQuery",
  ],
  law: {
    statement:
      "parseQuery with queryList wraps a single query param into a 1-element array, preserves repeated param order, applies .default([]) and .optional() when omitted, and throws 400 VALIDATION_FAILED with fieldErrors when a required list is missing or an item fails validation.",
    authority:
      "packages/server/src/http/query-list.ts and packages/server/src/http/validate.ts JSDoc.",
    limits: "Uses Hono app.request() with errorHandler({ isProduction: () => true }).",
  },
  histories: {
    arbitrary: fc.record({
      mode: fc.constantFrom<QueryMode>("default-empty", "optional", "required", "numeric-coerced"),
      values: fc.array(fc.constantFrom("1", "42", "100", "0", "abc"), {
        minLength: 0,
        maxLength: 4,
      }),
    }),
    states: [
      "missing-default",
      "missing-required-400",
      "single-value",
      "repeated-values",
      "item-validation-400",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "missing key with default([]) yields empty array",
        enters: ["missing-default"],
        build: (): QueryHistory => ({ mode: "default-empty", values: [] }),
      },
      {
        name: "missing required queryList yields 400 VALIDATION_FAILED",
        enters: ["missing-required-400"],
        build: (): QueryHistory => ({ mode: "required", values: [] }),
      },
      {
        name: "single query param wrapped into 1-element array",
        enters: ["single-value"],
        build: (): QueryHistory => ({ mode: "required", values: ["42"] }),
      },
      {
        name: "repeated query params preserved in order",
        enters: ["repeated-values"],
        build: (): QueryHistory => ({ mode: "default-empty", values: ["1", "42", "100"] }),
      },
      {
        name: "invalid item in numeric queryList yields 400 VALIDATION_FAILED",
        enters: ["item-validation-400"],
        build: (): QueryHistory => ({ mode: "numeric-coerced", values: ["1", "abc"] }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): QueryObs => {
    if (h.values.length === 0) {
      if (h.mode === "default-empty") {
        return { status: 200, code: null, parsed: [], hasFieldError: false }
      }
      if (h.mode === "optional") {
        return { status: 200, code: null, parsed: null, hasFieldError: false }
      }
      return { status: 400, code: "VALIDATION_FAILED", parsed: null, hasFieldError: true }
    }
    if (h.mode === "numeric-coerced") {
      const nums = h.values.map(Number)
      const valid = nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 100)
      if (!valid) {
        return { status: 400, code: "VALIDATION_FAILED", parsed: null, hasFieldError: true }
      }
      return { status: 200, code: null, parsed: nums, hasFieldError: false }
    }
    return { status: 200, code: null, parsed: h.values, hasFieldError: false }
  },
  reached: (h) => {
    if (h.values.length === 0) {
      return h.mode === "default-empty" || h.mode === "optional"
        ? ["missing-default"]
        : ["missing-required-400"]
    }
    if (h.mode === "numeric-coerced") {
      const valid = h.values.every((v) => {
        const n = Number(v)
        return Number.isInteger(n) && n >= 1 && n <= 100
      })
      if (!valid) return ["item-validation-400"]
    }
    return h.values.length === 1 ? ["single-value"] : ["repeated-values"]
  },
  driver: async (h, observe) => {
    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.get("/items", (c) => {
      if (h.mode === "default-empty") {
        const q = parseQuery(c, z.object({ tag: queryList(z.string()).default([]) }))
        return c.json({ parsed: q.tag })
      }
      if (h.mode === "optional") {
        const q = parseQuery(c, z.object({ tag: queryList(z.string()).optional() }))
        return c.json({ parsed: q.tag ?? null })
      }
      if (h.mode === "required") {
        const q = parseQuery(c, z.object({ tag: queryList(z.string()) }))
        return c.json({ parsed: q.tag })
      }
      const q = parseQuery(c, z.object({ tag: queryList(z.coerce.number().int().min(1).max(100)) }))
      return c.json({ parsed: q.tag })
    })

    const qs = h.values.map((v) => `tag=${encodeURIComponent(v)}`).join("&")
    const res = await app.request(qs ? `/items?${qs}` : "/items")
    const json = (await res.json()) as {
      code?: string
      parsed?: string[] | number[] | null
      details?: { fieldErrors?: Record<string, string[]> }
    }
    const fieldErrorKeys = Object.keys(json.details?.fieldErrors ?? {})

    observe("query", {
      status: res.status,
      code: json.code ?? null,
      parsed: res.status === 200 ? (json.parsed ?? null) : null,
      hasFieldError: fieldErrorKeys.some((k) => k === "tag" || k.startsWith("tag.")),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "query")?.value as QueryObs | undefined
    if (!actual) return violation("query", "missing observation", "queryList/parseQuery invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "query",
        "queryList/parseQuery diverged from model",
        "queryList/parseQuery invariants",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "fails to wrap single query param into an array",
      law: "queryList/parseQuery invariants",
      history: { constructed: "single query param wrapped into 1-element array" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "query"
            ? {
                ...o,
                value: {
                  status: 400,
                  code: "VALIDATION_FAILED",
                  parsed: null,
                  hasFieldError: true,
                },
              }
            : o,
        ),
    },
  ],
})
