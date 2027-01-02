/**
 * `json(c, value)`: `c.json(value)` for the generic route factories.
 *
 * Since hono 4.13.19, `c.json()` of a type parameter cannot be written into a
 * .d.ts: the type it infers goes through helpers hono does not export, so tsc
 * writes them out until TS7056 (https://github.com/honojs/hono/issues/5682).
 * This is the same response, typed with a copy of hono 5's `JSONParsed` whose
 * helpers are exported, so the .d.ts can name them. Clients built with `hc`
 * see the same types. Go back to `c.json()` once that issue ships a fix.
 */
import type { Context, TypedResponse } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"
import type { InvalidJSONValue, JSONPrimitive, JSONValue } from "hono/utils/types"

export function json<T, S extends ContentfulStatusCode = ContentfulStatusCode>(
  c: Context,
  value: T,
  status?: S,
): Response & TypedResponse<Parsed<T>, S, "json"> {
  return c.json(value as never, status) as never
}

// Copied from hono 5.0.0 src/utils/types.ts (JSONParsed and its helpers), exported.

export type Parsed<T> = ParsedInner<T, bigint | ReadonlyArray<bigint>, never>

export type ParsedJSONValue = JSONPrimitive | { [key: string]: ParsedJSONValue } | ParsedJSONValue[]
export type InvalidToNull<T> = T extends InvalidJSONValue ? null : T
export type IsInvalid<T> = T extends InvalidJSONValue ? true : false
export type OmitSymbolKeys<T> = { [K in keyof T as K extends symbol ? never : K]: T[K] }
export type IsSeen<T, TSeen> = TSeen extends unknown
  ? (<G>() => G extends [T] ? 1 : 2) extends <G>() => G extends TSeen ? 1 : 2
    ? true
    : never
  : never
export type ParsedInner<T, TError, TSeen> = [IsSeen<T, TSeen>] extends [never]
  ? ParsedStep<T, TError, TSeen | [T]>
  : ParsedJSONValue
export type ParsedStep<T, TError, TSeen> = T extends { toJSON(): infer J }
  ? (() => J) extends () => JSONPrimitive
    ? J
    : (() => J) extends () => { toJSON(): unknown }
      ? {}
      : ParsedInner<J, TError, TSeen>
  : T extends JSONPrimitive
    ? T
    : T extends InvalidJSONValue
      ? never
      : T extends ReadonlyArray<unknown>
        ? { [K in keyof T]: ParsedInner<InvalidToNull<T[K]>, TError, TSeen> } extends infer A
          ? A extends ReadonlyArray<unknown>
            ? A
            : ParsedInner<InvalidToNull<T[number]>, TError, TSeen>[]
          : never
        : T extends Set<unknown> | Map<unknown, unknown> | Record<string, never>
          ? {}
          : T extends object
            ? T[keyof T] extends TError
              ? never
              : {
                  [K in keyof OmitSymbolKeys<T> as IsInvalid<T[K]> extends true
                    ? never
                    : K]: boolean extends IsInvalid<T[K]>
                    ? T extends Record<K, unknown>
                      ? ParsedInner<T[K], TError, never> | undefined
                      : ParsedInner<T[K], TError, never>
                    : ParsedInner<T[K], TError, never>
                }
            : T extends unknown
              ? T extends TError
                ? never
                : JSONValue
              : never
