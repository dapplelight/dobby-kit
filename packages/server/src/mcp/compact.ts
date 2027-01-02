/**
 * Fewer tokens for the model: smaller tool schemas in `tools/list`, smaller
 * results. None of it changes what a tool accepts.
 *
 *   withCompactJsonSchema(schema)  a tool's `input` / `output`, advertised compactly
 *   compactJsonSchema(json)        the same, on a plain JSON Schema
 *   omitNulls(value)               a result without its empty keys
 *   toTabular(rows)                a list with its column names said once
 */

import type { StandardSchemaV1, StandardSchemaWithJSON } from "@modelcontextprotocol/server"

export type CompactJsonSchemaOptions = {
  /**
   * Also drop `additionalProperties: false`. Default false: it tells the model
   * not to invent arguments, which a strict schema would then reject.
   */
  stripAdditionalProperties?: boolean
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v)

// Keywords holding a map of name → schema: the names are the author's, not
// keywords, so a property called "pattern" or "$schema" must survive.
const SCHEMA_MAPS = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
])
// Keywords holding data, not schemas: copied as they are.
const DATA = new Set(["const", "enum", "default", "example", "examples"])

/**
 * A copy of a JSON Schema without what a model does not need: the root
 * `$schema`, and the long `pattern` beside `format: "uuid"`. For advertising
 * only; keep validating with the original.
 */
export function compactJsonSchema<T>(schema: T, opts: CompactJsonSchemaOptions = {}): T {
  const walk = (node: unknown, root = false): unknown => {
    if (Array.isArray(node)) return node.map((n) => walk(n))
    if (!isRecord(node)) return node
    return Object.fromEntries(
      Object.entries(node).flatMap(([k, v]): Array<[string, unknown]> => {
        if (root && k === "$schema") return []
        if (k === "pattern" && node.format === "uuid") return []
        if (opts.stripAdditionalProperties && k === "additionalProperties" && v === false) return []
        if (DATA.has(k)) return [[k, v]]
        if (SCHEMA_MAPS.has(k) && isRecord(v))
          return [[k, Object.fromEntries(Object.entries(v).map(([name, s]) => [name, walk(s)]))]]
        return [[k, walk(v)]]
      }),
    )
  }
  return walk(schema, true) as T
}

type JsonSchemaOf = StandardSchemaWithJSON["~standard"]["jsonSchema"]
type JsonSchemaArgs = Parameters<JsonSchemaOf["input"]>

const COMPACT = Symbol.for("dobbykit.mcp.compactJsonSchema")

/**
 * Make a schema (zod, or any Standard Schema) describe itself compactly in
 * `tools/list`. Validation is untouched. Changes `schema` itself and returns
 * it; a second call does nothing, so the first call's options stand.
 *
 *   input: withCompactJsonSchema(z.object({ id: z.uuid() }))
 *
 * Call it last: `.extend()`, `.describe()` and the like return a new schema
 * without it. A schema with no `~standard.jsonSchema` is returned unchanged.
 */
export function withCompactJsonSchema<S extends StandardSchemaV1>(
  schema: S,
  opts?: CompactJsonSchemaOptions,
): S {
  const std: StandardSchemaV1["~standard"] & { jsonSchema?: JsonSchemaOf } = schema["~standard"]
  const json = std.jsonSchema
  if (!json || COMPACT in json) return schema
  // Redefined on the schema, not assigned on `std`: some libraries build `~standard` on every read.
  Object.defineProperty(schema, "~standard", {
    configurable: true,
    enumerable: false,
    writable: true,
    value: {
      ...std,
      jsonSchema: {
        input: (...args: JsonSchemaArgs) => compactJsonSchema(json.input(...args), opts),
        output: (...args: JsonSchemaArgs) => compactJsonSchema(json.output(...args), opts),
        [COMPACT]: true,
      },
    },
  })
  return schema
}

type Nullish<T> = null extends T ? true : undefined extends T ? true : false

/** `T` after `omitNulls`: a key that could be null or undefined may be missing instead. */
export type OmitNulls<T> = T extends
  | Date
  | ReadonlyMap<unknown, unknown>
  | ReadonlySet<unknown>
  | ((...args: never[]) => unknown)
  ? T
  : T extends readonly unknown[]
    ? { [K in keyof T]: OmitNulls<T[K]> }
    : T extends object
      ? { [K in keyof T as Nullish<T[K]> extends true ? never : K]: OmitNulls<T[K]> } & {
          [K in keyof T as Nullish<T[K]> extends true ? K : never]?: OmitNulls<NonNullable<T[K]>>
        }
      : T

/**
 * A copy without the object keys whose value is null or undefined, at any
 * depth. Array items stay, nulls included, since their position means
 * something. Dates, Maps and other class instances pass through as they are.
 *
 * For a tool with an `output` schema, those keys must be `.optional()` there.
 */
export function omitNulls<T>(value: T): OmitNulls<T> {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (!isRecord(v)) return v
    const proto = Object.getPrototypeOf(v)
    if (proto !== null && proto !== Object.prototype) return v
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => (x == null ? [] : [[k, walk(x)]])),
    )
  }
  return walk(value) as OmitNulls<T>
}

export type Tabular = { cols: string[]; rows: unknown[][] }

/**
 * Objects as one header and a row of values each, so the keys are not repeated
 * for every item. `cols` picks and orders the columns; by default every key any
 * row has, in the order first seen. A missing value is null.
 */
export function toTabular<T extends object>(
  rows: readonly T[],
  cols?: ReadonlyArray<keyof T & string>,
): Tabular {
  if (!rows.length) return { cols: [], rows: [] }
  const names = cols ? [...cols] : [...new Set(rows.flatMap((r) => Object.keys(r)))]
  return {
    cols: names,
    rows: rows.map((r) =>
      names.map((n) => (Object.hasOwn(r, n) ? ((r as Record<string, unknown>)[n] ?? null) : null)),
    ),
  }
}
