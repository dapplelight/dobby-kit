/**
 * `./native` and `./ansi`: the committed data matches a fresh generation from
 * the theme CSS, and every theme resolves every CONTRACT.md colour in both
 * modes to a value React Native and a terminal can use.
 */

import { readFileSync } from "node:fs"
import { render, themeNames } from "../scripts/gen-native"
import { ansi, ansiCode, nearest256, RESET } from "../src/ansi"
import { NATIVE_THEMES, nativeTheme, THEME_NAMES, type ThemeName } from "../src/native"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, detail = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, detail))
}

const ROOT = new URL("..", import.meta.url).pathname
ok(
  "native-themes.ts is up to date (run `bun run gen:native`)",
  readFileSync(`${ROOT}src/native-themes.ts`, "utf8") === render(),
)
ok("every theme file is exported", THEME_NAMES.join() === themeNames().join(), THEME_NAMES.join())

// CONTRACT.md's required colours, as the camelCase keys ./native uses.
const contract = readFileSync(`${ROOT}CONTRACT.md`, "utf8")
const colorSection = contract.slice(
  contract.indexOf("## Required — color"),
  contract.indexOf("## Required — form"),
)
const required = [
  ...new Set([...colorSection.matchAll(/--color-([a-z0-9-]+)/g)].map(([, n]) => n as string)),
].map((n) => n.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase()))
ok("contract colours parsed", required.length > 30, String(required.length))

const COLOR = /^#[0-9a-f]{6}$|^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\)$/
for (const name of THEME_NAMES) {
  for (const mode of ["light", "dark"] as const) {
    const { colors } = nativeTheme(name, mode)
    const missing = required.filter((k) => !COLOR.test((colors as Record<string, string>)[k] ?? ""))
    ok(`${name} ${mode}: every contract colour resolves`, missing.length === 0, missing.join())
  }
  const t = NATIVE_THEMES[name]
  const nums = [...Object.values(t.radius), t.spacing, ...Object.values(t.fontSize)]
  ok(
    `${name}: radii, spacing, font sizes are positive numbers`,
    nums.every((n) => n > 0),
  )
  const { duration, distance, stagger } = t.motion
  ok(
    `${name}: motion is three ordered durations, a distance and a stagger`,
    duration.fast > 0 &&
      duration.fast < duration.base &&
      duration.base < duration.slow &&
      distance > 0 &&
      stagger > 0,
  )
  ok(`${name}: light and dark differ`, t.light.background !== t.dark.background)

  for (const depth of ["truecolor", "256"] as const) {
    const a = ansi(name, { depth })
    const keys = Object.keys(a.fg)
    const allOpaque = Object.values(a.hex).every((h) => /^#[0-9a-f]{6}$/.test(h))
    ok(
      `${name} ${depth}: every colour flattens to hex`,
      allOpaque && keys.length >= required.length,
    )
    const s = (a.fg.primary?.("x") ?? "").replaceAll("\x1b", "ESC")
    const shape =
      depth === "truecolor" ? /^ESC\[38;2;\d+;\d+;\d+mxESC\[0m$/ : /^ESC\[38;5;\d+mxESC\[0m$/
    ok(`${name} ${depth}: fg wraps text and resets`, shape.test(s), JSON.stringify(s))
  }
}

// Spot values, so a parser change cannot quietly shift every colour.
ok("dobby light background", NATIVE_THEMES.dobby.light.background === "#f6f5f1")
ok("dobby dark bg-base", NATIVE_THEMES.dobby.dark.bgBase === "#0a0a09")
ok("dobby radius md = 8px", NATIVE_THEMES.dobby.radius.md === 8)
ok("dobby spacing = 4px", NATIVE_THEMES.dobby.spacing === 4)
ok(
  "color-mix resolves to rgba",
  NATIVE_THEMES.dobby.light.accentPrimarySubtle === "rgba(13, 123, 67, 0.1)",
  NATIVE_THEMES.dobby.light.accentPrimarySubtle,
)
ok(
  "dobby omits finance-only numeric/density",
  !nativeTheme("dobby", "light").numeric && !nativeTheme("dobby", "light").density,
)

const finLight = nativeTheme("finance", "light")
const finDark = nativeTheme("finance", "dark")
ok("finance light background", finLight.colors.background === "#f3f5f2")
ok("finance dark background", finDark.colors.background === "#0a0f0c")
ok("finance light moneyCredit", finLight.colors.moneyCredit === "#0a7254")
ok("finance light moneyDebit is text-primary (not red)", finLight.colors.moneyDebit === "#0f1512")
ok("finance dark moneyRefund", finDark.colors.moneyRefund === "#5cd1db")
ok(
  "finance numeric scale & tabular",
  finLight.numeric?.tabular.fontVariant[0] === "tabular-nums" &&
    finLight.numeric?.decimalScale === 0.72 &&
    finLight.numeric?.sizes.hero === 48 &&
    finLight.numeric?.sizes.stat === 28 &&
    finLight.numeric?.sizes.lg === 18 &&
    finLight.numeric?.sizes.md === 14 &&
    finLight.numeric?.sizes.sm === 13,
  JSON.stringify(finLight.numeric),
)
ok(
  "finance density presets (touch & compact)",
  finLight.density?.touch.rowMin === 56 &&
    finLight.density?.touch.touchMin === 48 &&
    finLight.density?.touch.keypadKey === 56 &&
    finLight.density?.touch.gutter === 20 &&
    finLight.density?.touch.cardPad === 16 &&
    finLight.density?.touch.rowGap === 10 &&
    finLight.density?.compact.rowMin === 48 &&
    finLight.density?.compact.touchMin === 48 &&
    finLight.density?.compact.keypadKey === 56 &&
    finLight.density?.compact.gutter === 16 &&
    finLight.density?.compact.cardPad === 12 &&
    finLight.density?.compact.rowGap === 6,
  JSON.stringify(finLight.density),
)

ok("nearest256 pure red", nearest256("#ff0000") === 196)
ok("nearest256 white", nearest256("#ffffff") === 231)
ok("nearest256 mid grey uses the ramp", nearest256("#808080") === 244)
ok("ansiCode truecolor bg", ansiCode("#0a0b0c", "bg") === "\x1b[48;2;10;11;12m")
ok("RESET", RESET === "\x1b[0m")
ok(
  "RN useColorScheme values: dark is dark, null/unspecified/undefined are light",
  nativeTheme("dobby", "dark").colors.background === NATIVE_THEMES.dobby.dark.background &&
    ([null, "unspecified", undefined] as const).every(
      (v) => nativeTheme("dobby", v).colors.background === NATIVE_THEMES.dobby.light.background,
    ),
)
let threw = false
try {
  nativeTheme("nope" as ThemeName)
} catch {
  threw = true
}
ok("unknown theme throws", threw)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
