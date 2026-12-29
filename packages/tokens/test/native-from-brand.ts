/**
 * scripts/native-from-brand.ts: every printed key exists in the dobby phone
 * theme, every printed value is the web theme's value for that token (only the
 * alpha form differs), and the printed call parses.
 */

import { nativeFromBrand, render, toNativeColor } from "../scripts/native-from-brand"
import { NATIVE_THEMES } from "../src/native"
import { buildTheme, toCss } from "../src/theme"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, detail = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, detail))
}

const BRAND = "#0b6e99"
const r = nativeFromBrand(BRAND)
const dobby = NATIVE_THEMES.dobby
const web = buildTheme({ brand: BRAND })
const css = toCss(web)

for (const mode of ["light", "dark"] as const) {
  const keys = Object.keys(r[mode])
  ok(
    `${mode}: every key exists in the dobby theme`,
    keys.every((k) => k in dobby[mode]),
  )
  ok(
    `${mode}: nothing dropped silently`,
    Object.keys(dobby[mode]).every((k) => k in r[mode] || r.skipped.includes(k)),
  )
  ok(
    `${mode}: values are #rrggbb or rgba()`,
    Object.values(r[mode]).every((v) => /^#[0-9a-f]{6}$|^rgba\(\d+, \d+, \d+, [\d.]+\)$/.test(v)),
  )
  const vars = web[mode] ?? {}
  ok(
    `${mode}: foreground and background pairs are the web pairs`,
    r[mode].primary === vars["--primary"] &&
      r[mode].primaryForeground === vars["--primary-fg"] &&
      r[mode].background === vars["--background"] &&
      r[mode].foreground === vars["--foreground"] &&
      css.includes(`--primary: ${vars["--primary"]};`),
  )
}
ok("primary is the web primary", r.light.primary === web.light?.["--primary"])
ok("alpha hex converts", toNativeColor("#0b6e991a") === "rgba(11, 110, 153, 0.1)")

const out = render(BRAND, "brand")
ok("prints a defineNativeTheme call", out.includes('defineNativeTheme("brand", {'))
ok("prints the module type line", out.includes("interface CustomNativeThemes"))
const name = 'my "brand"\\theme\n'
const quoted = render(BRAND, name)
const js = new Bun.Transpiler({ loader: "ts" }).transformSync(quoted)
ok(
  "quoted names parse and match the module augmentation",
  quoted.includes(`defineNativeTheme(${JSON.stringify(name)}, {`) &&
    quoted.includes(`interface CustomNativeThemes { ${JSON.stringify(name)}: true }`) &&
    js.includes("defineNativeTheme("),
)
try {
  render("nope", "brand")
  ok("a bad colour throws", false)
} catch {
  ok("a bad colour throws", true)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
