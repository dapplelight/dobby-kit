/**
 * WCAG contrast for every theme, light and dark. Text pairs need 4.5:1 (AA),
 * focus rings 3:1 (1.4.11). Input borders only need to be visible here (1.3:1):
 * 3:1 borders would change every form, a design decision, not a fix.
 */
import { readFileSync } from "node:fs"
import { normalizeHex, oklchToHex } from "../src/theme"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d = "") => {
  c ? pass++ : (fail++, console.log("  FAIL", n, d))
}

type Vars = Record<string, string>

/** Custom properties of the first block whose selector matches. */
export function block(css: string, selector: RegExp): Vars {
  const m = selector.exec(css)
  if (!m) return {}
  let depth = 0
  let i = css.indexOf("{", m.index)
  const start = i + 1
  for (; i < css.length; i++) {
    if (css[i] === "{") depth++
    else if (css[i] === "}" && --depth === 0) break
  }
  const vars: Vars = {}
  // The last declaration of a block needs no semicolon.
  for (const d of css.slice(start, i).matchAll(/(--[\w-]+)\s*:\s*([^;]+)(?:;|$)/g))
    vars[d[1]] = d[2].trim()
  return vars
}

/** Follows `var()`; a variable that is not set stays as written, so it can be named. */
export function resolve(vars: Vars, value: string, seen = 0): string {
  const m = /^var\((--[\w-]+)\)$/.exec(value)
  const next = m ? vars[m[1]] : undefined
  if (next === undefined || seen > 10) return value
  return resolve(vars, next, seen + 1)
}

const NUMBER = /^[+-]?(\d*\.)?\d+(e[+-]?\d+)?$/
/** A number, or a percentage of `full`; NaN for anything else. */
const num = (s: string, full?: number): number => {
  if (full === undefined || !s.endsWith("%")) return NUMBER.test(s) ? Number(s) : Number.NaN
  return (num(s.slice(0, -1)) / 100) * full
}
const unit = (v: number) => Math.min(1, Math.max(0, v))

/**
 * An opaque colour as `#rrggbb`, from `#rgb`, `#rrggbb`, `oklch()` or `hsl()`.
 * Null for anything else, translucent colours included: their contrast depends
 * on what is behind them.
 */
export function toHexColour(value: string): string | null {
  const v = value.trim().toLowerCase()
  if (/^#([0-9a-f]{3}){1,2}$/.test(v)) return normalizeHex(v)
  const m = /^(oklch|hsla?)\(([^()]*)\)$/.exec(v)
  if (!m) return null
  const oklch = m[1] === "oklch"
  const args = (m[2] as string).trim()
  // hsl also has a comma form, where alpha is a fourth item rather than after a slash.
  const parts = args.split(!oklch && args.includes(",") ? /\s*,\s*/ : /\s*\/\s*|\s+/)
  if (parts.length < 3 || parts.length > 4) return null
  if (parts[3] !== undefined && !(num(parts[3], 1) >= 1)) return null
  const [x, y, z] = parts as [string, string, string]
  if (oklch) {
    const lch: [number, number, number] = [num(x, 1), num(y, 0.4), num(z.replace(/deg$/, ""))]
    if (lch.some(Number.isNaN)) return null
    return oklchToHex([lch[0], Math.max(0, lch[1]), lch[2]])
  }
  const h = ((num(x.replace(/deg$/, "")) % 360) + 360) % 360
  const s = y.endsWith("%") ? unit(num(y, 1)) : Number.NaN
  const l = z.endsWith("%") ? unit(num(z, 1)) : Number.NaN
  if ([h, s, l].some(Number.isNaN)) return null
  const a = s * Math.min(l, 1 - l)
  return `#${[0, 8, 4]
    .map((n) => {
      const k = (n + h / 30) % 12
      return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255)
        .toString(16)
        .padStart(2, "0")
    })
    .join("")}`
}

function rgb(value: string): [number, number, number] | null {
  const h = toHexColour(value)?.slice(1)
  return h
    ? ([0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number])
    : null
}

const lum = ([r, g, b]: [number, number, number]) => {
  const c = [r, g, b].map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

export function ratio(a: string, b: string): number | null {
  const x = rgb(a)
  const y = rgb(b)
  if (!x || !y) return null
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}

const TEXT = 4.5
export const PAIRS: [fg: string, bg: string, min: number][] = [
  ["--text-primary", "--bg-base", TEXT],
  ["--text-secondary", "--bg-base", TEXT],
  ["--text-muted", "--bg-base", TEXT],
  ["--text-muted", "--bg-surface", TEXT],
  ["--text-hint", "--bg-base", TEXT],
  ["--primary-fg", "--primary", TEXT],
  ["--muted-fg", "--muted", TEXT],
  ["--accent-fg", "--accent", TEXT],
  ["--accent-green", "--bg-base", TEXT],
  // Green text sits on cards (stat-strip, trend-chip, amount's credit tone).
  ["--accent-green", "--bg-surface", TEXT],
  ["--accent-green", "--card", TEXT],
  ["--accent-amber", "--bg-surface", TEXT],
  ["--accent-amber", "--card", TEXT],
  // `text-primary` links and labels sit on cards too.
  ["--primary", "--bg-surface", TEXT],
  ["--primary", "--card", TEXT],
  ["--accent-amber", "--bg-base", TEXT],
  ["--accent-red", "--bg-base", TEXT],
  ["--accent-blue", "--bg-base", TEXT],
  // Optional money slots (finance.css only; themes without them are skipped).
  ["--money-credit", "--bg-base", TEXT],
  ["--money-credit", "--card", TEXT],
  ["--money-debit", "--bg-base", TEXT],
  ["--money-debit", "--card", TEXT],
  ["--money-transfer", "--bg-base", TEXT],
  ["--money-transfer", "--card", TEXT],
  ["--money-refund", "--bg-base", TEXT],
  ["--money-refund", "--card", TEXT],
  ["--ring", "--bg-base", 3],
  ["--input", "--bg-base", 1.3],
]

/** Domain contrast pairs for finance.css (status, chart, selection, red-fg). */
export const FINANCE_PAIRS: [fg: string, bg: string, min: number][] = [
  ["--accent-red-fg", "--accent-red", TEXT],
  ["--status-ok", "--bg-base", TEXT],
  ["--status-ok", "--card", TEXT],
  ["--status-warn", "--bg-base", TEXT],
  ["--status-warn", "--card", TEXT],
  ["--status-danger", "--bg-base", TEXT],
  ["--status-danger", "--card", TEXT],
  ["--status-offline", "--bg-base", TEXT],
  ["--status-offline", "--card", TEXT],
  ["--focus-ring", "--bg-base", 3],
  ["--border-selected", "--bg-base", 3],
  ["--chart-positive", "--bg-base", 3],
  ["--chart-positive", "--card", 3],
  ["--chart-negative", "--bg-base", 3],
  ["--chart-negative", "--card", 3],
  ["--chart-projected", "--bg-base", 3],
  ["--chart-projected", "--card", 3],
  ["--chart-reference", "--bg-base", 3],
  ["--chart-reference", "--card", 3],
  ["--chart-1", "--bg-base", 3],
  ["--chart-2", "--bg-base", 3],
  ["--chart-3", "--bg-base", 3],
  ["--chart-4", "--bg-base", 3],
  ["--chart-5", "--bg-base", 3],
  ["--chart-6", "--bg-base", 3],
]

/**
 * `fg` at `alpha` over `bg`: what a Tailwind `/NN` opacity modifier paints.
 * An unreadable input is returned as it is, so `ratio` with it is null.
 */
export function over(fg: string, bg: string, alpha: number): string {
  const a = rgb(fg)
  const b = rgb(bg)
  if (!a) return fg
  if (!b) return bg
  return `#${a
    .map((v, i) =>
      Math.round(v * alpha + (b[i] as number) * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`
}

// Text that components paint with an opacity modifier. The alphas are read
// from the component source, so a class change is checked as well as a token.
const ui = (f: string) =>
  readFileSync(new URL(`../../ui/src/components/ui/${f}`, import.meta.url), "utf8")
const alphaOf = (src: string, re: RegExp, name: string): number => {
  const m = re.exec(src)
  if (!m) throw new Error(`contrast: ${name} no longer matches ${re}`)
  return Number(m[1]) / 100
}
type Tinted = {
  name: string
  light: number
  dark: number
  text: string
  /** Each alpha applies to the text (tint false) or to a tint of the text colour behind it (tint true). */
  tint: boolean
  on: string[]
}
// Called from check() only: kit-mcp copies this file and must not read ui/.
export const tinted = (): Tinted[] => [
  {
    name: "inactive TabsTrigger",
    light: alphaOf(ui("tabs.tsx"), /\stext-text-primary\/(\d+)\s/, "tabs"),
    dark: alphaOf(ui("tabs.tsx"), /\sdark:text-text-primary\/(\d+)\s/, "tabs"),
    text: "--text-primary",
    tint: false,
    on: ["--bg-elevated"],
  },
  ...(["badge.tsx", "button.tsx", "alert.tsx"] as const).map((f) => ({
    name: `destructive ${f.replace(".tsx", "")}`,
    light: alphaOf(ui(f), /\bbg-accent-red\/(\d+) text-accent-red/, f),
    dark: /dark:bg-accent-red\/(\d+)/.test(ui(f))
      ? alphaOf(ui(f), /\bdark:bg-accent-red\/(\d+)/, f)
      : alphaOf(ui(f), /\bbg-accent-red\/(\d+) text-accent-red/, f),
    text: "--accent-red",
    tint: true,
    on: ["--bg-base", "--bg-surface"],
  })),
]

// DecisionCallout: text-primary and text-secondary over bg-accent-primary-subtle,
// a tint of --primary. Themes use 10-14% (theme.ts, cinematic.css); 14% is the worst case.
export const CALLOUT_TINT = 0.14
export const CALLOUT_TEXT = ["--text-primary", "--text-secondary"]

const dir = new URL("../src/themes/", import.meta.url)
if (import.meta.main) check()

function check() {
  const TINTED = tinted()
  for (const [file, darkSel, base] of [
    ["dobby.css", /\.dark,\s*\[data-theme="dobby"\]\s*\{/],
    ["finance.css", /\.dark,\s*\[data-theme="finance"\]\s*\{/],
  ] as readonly [string, RegExp, string?][]) {
    const css = readFileSync(new URL(file, dir), "utf8")
    const baseCss = base ? readFileSync(new URL(base, dir), "utf8") : ""
    const light = { ...block(baseCss, /:root\s*\{/), ...block(css, /:root\s*\{/) }
    const modes: [string, Vars][] = [
      ["light", light],
      ["dark", { ...light, ...block(baseCss, darkSel), ...block(css, darkSel) }],
    ]
    for (const [mode, vars] of modes) {
      for (const [fg, bg, min] of file === "finance.css" ? [...PAIRS, ...FINANCE_PAIRS] : PAIRS) {
        const a = resolve(vars, vars[fg] ?? "")
        const b = resolve(vars, vars[bg] ?? "")
        if (!a || !b) continue // an optional slot this theme does not set
        const r = ratio(a, b)
        ok(
          `${file} ${mode} ${fg} on ${bg} >= ${min}`,
          r !== null && r >= min,
          `${a} on ${b} = ${r?.toFixed(2) ?? "unreadable colour"}`,
        )
      }
      for (const t of TINTED) {
        const alpha = mode === "light" ? t.light : t.dark
        const text = resolve(vars, vars[t.text] ?? "")
        for (const on of t.on) {
          const base = resolve(vars, vars[on] ?? "")
          const [fgc, bgc] = t.tint
            ? [text, over(text, base, alpha)]
            : [over(text, base, alpha), base]
          const r = ratio(fgc, bgc)
          ok(
            `${file} ${mode} ${t.name} on ${on} >= ${TEXT}`,
            r !== null && r >= TEXT,
            `${fgc} on ${bgc} = ${r?.toFixed(2) ?? "unreadable colour"}`,
          )
        }
      }
      for (const fg of CALLOUT_TEXT)
        for (const on of ["--bg-base", "--bg-surface"]) {
          const bg = over(
            resolve(vars, vars["--primary"] ?? ""),
            resolve(vars, vars[on] ?? ""),
            CALLOUT_TINT,
          )
          const a = resolve(vars, vars[fg] ?? "")
          const r = ratio(a, bg)
          ok(
            `${file} ${mode} DecisionCallout ${fg} on tinted ${on} >= ${TEXT}`,
            r !== null && r >= TEXT,
            `${a} on ${bg} = ${r?.toFixed(2) ?? "unreadable colour"}`,
          )
        }
      if (file === "finance.css") {
        const pillAlpha = mode === "light" ? 0.1 : 0.12
        const primaryHex = resolve(vars, vars["--primary"] ?? "")
        const baseHex = resolve(vars, vars["--bg-base"] ?? "")
        const pillBg = over(primaryHex, baseHex, pillAlpha)
        const r = ratio(primaryHex, pillBg)
        ok(
          `${file} ${mode} --primary on ${pillAlpha * 100}% pill over --bg-base >= ${TEXT}`,
          r !== null && r >= TEXT,
          `${primaryHex} on ${pillBg} = ${r?.toFixed(2) ?? "unreadable colour"}`,
        )
      }
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}
