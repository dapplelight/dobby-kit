import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { packRow, unpackRow } from "../packages/lib/src/devices/rows"
import { apply, type Change, type Row } from "../packages/lib/src/sync/index"

const GUARDED = ["amount", "date"]
const FIELDS = [...GUARDED, "note", "shop", "__proto__x", "v"]
type Edit = {
  field: string
  value: string | number | boolean | null
  base: string | null
  wall: number
  node: string
  gone: boolean
  resolve: boolean
}

/** Rows as the real merge makes them, from edits in any order. */
const build = (edits: Edit[]): Row =>
  edits.reduce<Row>(
    (row, e) => {
      const hlc = { wall: e.wall, n: 0, node: e.node }
      const change: Change = e.gone
        ? { kind: "delete", rowId: "r", hlc }
        : {
            kind: "set",
            rowId: "r",
            field: e.field,
            value: e.value,
            base: e.base,
            hlc,
            ...(e.resolve && { resolve: [e.value, "x"] }),
          }
      return apply(row, change, { guarded: GUARDED }).row
    },
    { id: "r", fields: {}, stamps: {}, deleted: null },
  )
/** Text with keys in order and nothing undefined: what JSON storage promised before. */
const plain = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  )

const LAW = "the same row comes back"
oracleProperty({
  id: "devices-stored-row",
  law: {
    statement:
      "A row a replica stores comes back exactly as it went in, and so does one stored in full by an older version.",
    authority: "Plain JSON, which is how rows were stored before.",
    limits: "Rows built by the real merge from up to 14 edits by two devices.",
  },
  owns: ["packages/lib/src/devices/rows.ts#packRow", "packages/lib/src/devices/rows.ts#unpackRow"],
  histories: {
    arbitrary: fc.array(
      fc.record({
        field: fc.constantFrom(...FIELDS),
        value: fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
        base: fc.constantFrom(null, "x"),
        wall: fc.nat(3),
        node: fc.constantFrom("a", "b"),
        gone: fc.boolean(),
        resolve: fc.boolean(),
      }),
      { maxLength: 14 },
    ),
    runs: 500,
    fixedSeeds: [2512],
    fixed: [
      {
        name: "one guarded edit",
        history: [
          {
            field: "amount",
            value: "5",
            base: null,
            wall: 1,
            node: "a",
            gone: false,
            resolve: false,
          },
        ],
      },
    ],
  },
  model: (edits) => plain(build(edits)),
  driver: (edits, observe) => {
    const row = build(edits)
    observe("back", [
      plain(unpackRow("r", packRow(row))),
      plain(unpackRow("r", JSON.stringify(row))),
    ])
  },
  check: (_, trace, expected) => {
    const back = (trace[0]?.value ?? []) as string[]
    return back.length === 2 && back.every((b) => b === expected)
      ? pass
      : violation("back", `${back.join("\n")}\nnot ${expected}`, LAW)
  },
  calibrations: [
    {
      name: "nothing came back",
      law: LAW,
      corrupt: () => [],
      history: { fixed: "one guarded edit" },
    },
  ],
})
