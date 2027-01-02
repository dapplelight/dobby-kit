/**
 * This oracle owns what a sealed backup file promises.
 * Owns: packages/lib/src/devices/backup.ts#sealBackup, packages/lib/src/devices/backup.ts#openBackup
 *
 * ```ts
 * await openBackup(await sealBackup({ app, key, parts }), { app, key }) // → the same parts
 * await openBackup(fileWithoutItsLastLine, { app, key })                // → throws "damaged"
 * ```
 *
 * The obvious format seals each part alone. Then a copy that stopped halfway through an upload opens
 * without complaint, and the person restores half their data and never learns of it.
 *
 * Laws. `all or nothing`: an untouched file (line ends and blank lines aside) opens to exactly the parts
 * that were sealed; any other file, or any other key, throws; the file never shows a part's text. (The
 * last letter of a base64 line can hold spare bits: changing only those leaves the same bytes, and opens
 * to the same parts.)
 *
 * Authority: the JSDoc of `packages/lib/src/devices/backup.ts`.
 *
 * Limits: one change per file. Strength of AES-GCM and HKDF is assumed.
 */
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { BackupError, openBackup, sealBackup } from "../packages/lib/src/devices/index.ts"

const HARM = [
  "none",
  "line ends",
  "cut short",
  "part dropped",
  "parts swapped",
  "part repeated",
  "part from another backup",
  "letter changed",
  "count edited",
  "date edited",
  "other key",
  "other app",
] as const
type Harm = (typeof HARM)[number]
type History = { parts: string[]; harm: Harm; at: number }
const HARMLESS: Harm[] = ["none", "line ends"]
const SECRET = "SECRET-"

type Seen = { opened: unknown[] | null; error: string | null; leaked: boolean; changed: boolean }

oracleProperty({
  id: "devices-backup/all or nothing",
  owns: [
    "packages/lib/src/devices/backup.ts#sealBackup",
    "packages/lib/src/devices/backup.ts#openBackup",
  ],
  law: {
    statement:
      "An untouched backup opens to exactly its parts; a changed, shortened or mixed one, or another key, throws a BackupError; the file never shows a part's text.",
    authority: "packages/lib/src/devices/backup.ts JSDoc.",
    limits: "One change per file.",
  },
  histories: {
    arbitrary: fc.record({
      parts: fc.array(fc.string({ maxLength: 12 }), { minLength: 0, maxLength: 5 }),
      harm: fc.constantFrom(...HARM),
      at: fc.nat({ max: 1000 }),
    }),
    states: ["opens", "refused", "empty"],
    measured: [],
    runs: 400,
    fixedSeeds: [20261224],
    constructed: [
      {
        name: "untouched",
        enters: ["opens"],
        build: (): History => ({ parts: ["a", "b"], harm: "none", at: 0 }),
      },
      {
        name: "upload stopped before the last part",
        enters: ["refused"],
        build: (): History => ({ parts: ["a", "b"], harm: "part dropped", at: 1 }),
      },
      {
        name: "nothing in it",
        enters: ["opens", "empty"],
        build: (): History => ({ parts: [], harm: "none", at: 0 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ opens: HARMLESS.includes(h.harm), parts: h.parts.map((p) => SECRET + p) }),
  reached: (h) => [
    HARMLESS.includes(h.harm) ? "opens" : "refused",
    ...(h.parts.length ? [] : ["empty"]),
  ],
  driver: async (h, observe) => {
    const key = new Uint8Array(16).fill(7)
    const parts = h.parts.map((p) => SECRET + p)
    const file = await sealBackup({ app: "a", key, parts, at: 1000 })
    const other = await sealBackup({ app: "a", key, parts, at: 1000 })
    const lines = file.split("\n").slice(0, -1)
    const first = 2
    const pick = first + (h.parts.length ? h.at % h.parts.length : 0)
    const edit = (change: (l: string[]) => void) => {
      const l = [...lines]
      change(l)
      return `${l.join("\n")}\n`
    }
    const harmed: Record<Harm, () => string> = {
      none: () => file,
      "line ends": () => `${lines.join("\r\n\r\n")}\r\n`,
      "cut short": () => file.slice(0, h.at % (file.length - 1)),
      "part dropped": () => edit((l) => l.splice(pick, 1)),
      "parts swapped": () =>
        edit((l) => {
          if (l.length > first + 1) l.push(l.splice(first, 1)[0] as string)
        }),
      "part repeated": () => edit((l) => l.splice(pick, 0, l[pick] ?? (l[1] as string))),
      "part from another backup": () =>
        edit((l) => {
          if (l[pick]) l[pick] = other.split("\n")[pick] as string
        }),
      "letter changed": () =>
        edit((l) => {
          const i = 1 + (h.at % (l.length - 1))
          const line = l[i] as string
          const at = h.at % line.length
          l[i] = line.slice(0, at) + (line[at] === "A" ? "B" : "A") + line.slice(at + 1)
        }),
      "count edited": () =>
        edit((l) => {
          l[0] = (l[0] as string).replace(/"parts":\d+/, `"parts":${h.parts.length + 1}`)
          l.push(l[1] as string)
        }),
      "date edited": () =>
        edit((l) => {
          l[0] = (l[0] as string).replace('"at":1000', '"at":2000')
        }),
      "other key": () => file,
      "other app": () => file,
    }
    const given = harmed[h.harm]()
    const seen: Seen = {
      opened: null,
      error: null,
      leaked: file.includes(SECRET),
      // Some changes come out as the same file (swapping one part, dropping from none).
      changed: given !== file || h.harm === "other key" || h.harm === "other app",
    }
    try {
      const out = await openBackup(given, {
        app: h.harm === "other app" ? "b" : "a",
        key: h.harm === "other key" ? new Uint8Array(16).fill(8) : key,
      })
      seen.opened = out.parts
    } catch (e) {
      seen.error = e instanceof BackupError ? e.code : `not a BackupError: ${e}`
    }
    observe("file", seen)
  },
  check: (h, obs, want) => {
    const law = "all or nothing"
    const got = obs.find((o) => o.checkpoint === "file")?.value as Seen | undefined
    if (!got) return violation("file", "nothing observed", law)
    const bad = (why: string) => violation("file", why, law, { actual: got, expected: want })
    if (got.leaked) return bad("the file shows a part's text")
    if (want.opens || !got.changed)
      return JSON.stringify(got.opened) === JSON.stringify(want.parts)
        ? pass
        : bad("an untouched backup did not open to its parts")
    const sameBytes =
      h.harm === "letter changed" && JSON.stringify(got.opened) === JSON.stringify(want.parts)
    if (got.opened && !sameBytes) return bad("a changed file opened")
    if (got.error?.startsWith("not a BackupError")) return bad("it broke instead of refusing")
    return pass
  },
  calibrations: [
    {
      name: "half a backup opens",
      law: "all or nothing",
      history: { constructed: "upload stopped before the last part" },
      corrupt: (t) =>
        t.map((o) => ({
          ...o,
          value: { ...(o.value as Seen), opened: ["SECRET-a"], error: null },
        })),
    },
    {
      name: "a part is lost",
      law: "all or nothing",
      history: { constructed: "untouched" },
      corrupt: (t) =>
        t.map((o) => ({ ...o, value: { ...(o.value as Seen), opened: ["SECRET-a"] } })),
    },
  ],
})
