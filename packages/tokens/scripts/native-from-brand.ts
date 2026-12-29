/**
 * Turn one brand colour into a phone theme: builds the same checked colours the
 * web gets, then prints a `defineNativeTheme` call and the type line that goes
 * with it, ready to paste.
 *
 *   bun run scripts/native-from-brand.ts "#0b6e99" [--name brand]
 *
 * The web names (`--primary`) are mapped to the phone names (`primary`) with the
 * same `--color-*: var(--*)` lines the theme CSS uses. A colour the builder does
 * not set is left out of the call (the phone then keeps the dobby value) and
 * listed at the end.
 */

import { readFileSync } from "node:fs"
import { buildTheme, normalizeHex } from "../src/theme"

const CSS = new URL("../src/themes/dobby.css", import.meta.url)
const camel = (s: string) => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())

/** `#rrggbb` stays; `#rrggbbaa` becomes `rgba(r, g, b, a)`, the form React Native reads. */
export function toNativeColor(value: string): string {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value)
  if (!m) throw new Error(`Unexpected colour "${value}".`)
  const h = m[1] as string
  if (!m[2]) return `#${h.toLowerCase()}`
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16))
  return `rgba(${r}, ${g}, ${b}, ${Math.round((Number.parseInt(m[2], 16) / 255) * 100) / 100})`
}

export function nativeFromBrand(brand: string) {
  const theme = buildTheme({ brand, base: "dobby" })
  const map = [...readFileSync(CSS, "utf8").matchAll(/--color-([\w-]+):\s*var\((--[\w-]+)\)/g)].map(
    ([, name, variable]) => [camel(name as string), variable as string] as const,
  )
  const skipped = new Set<string>()
  const pick = (vars: Record<string, string>) =>
    Object.fromEntries(
      map.flatMap(([key, variable]) => {
        const v = vars[variable]
        if (v === undefined) {
          skipped.add(key)
          return []
        }
        return [[key, toNativeColor(v)]]
      }),
    )
  return {
    brand: theme.brand,
    light: pick(theme.light ?? {}),
    dark: pick(theme.dark ?? {}),
    skipped: [...skipped],
    adjustments: theme.adjustments,
  }
}

export function render(brand: string, name: string): string {
  const r = nativeFromBrand(brand)
  const body = (c: Record<string, string>) =>
    Object.entries(c)
      .map(([k, v]) => `    ${k}: "${v}",`)
      .join("\n")
  return [
    `// Phone theme from ${r.brand}, with the contrast the web theme has.`,
    `defineNativeTheme(${JSON.stringify(name)}, {`,
    `  light: {\n${body(r.light)}\n  },`,
    `  dark: {\n${body(r.dark)}\n  },`,
    "})",
    "",
    `declare module "@dobbykit/tokens/native" {\n  interface CustomNativeThemes { ${JSON.stringify(name)}: true }\n}`,
    r.skipped.length ? `\n// Left out, so the dobby value stays: ${r.skipped.join(", ")}` : "",
    r.adjustments.length
      ? `// Moved to reach contrast: ${r.adjustments.map((a) => `${a.mode} ${a.token} ${a.from} -> ${a.to}`).join("; ")}`
      : "",
  ]
    .filter((s) => s !== "")
    .join("\n")
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const i = args.indexOf("--name")
  const name = i >= 0 ? (args.splice(i, 2)[1] ?? "") : "brand"
  const brand = args[0]
  if (!brand || !name) {
    console.error('Usage: bun run scripts/native-from-brand.ts "#0b6e99" [--name brand]')
    process.exit(1)
  }
  try {
    normalizeHex(brand)
  } catch {
    console.error("Brand colour must be a hex colour like #e11d48.")
    process.exit(1)
  }
  console.log(render(brand, name))
}
