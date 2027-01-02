// How a replica keeps a row it has seen. Most fields of a row were set at one moment, many are empty, and a
// guarded field usually has the one edit that made it. Written out in full that is about 2 KB for a row with
// 24 fields; written once it is a few hundred bytes.
import type { GuardedEdit, Hlc, Row, Value } from "../sync/index.js"

type Time = [wall: number, n: number, node: string]
type Packed = {
  v: 1
  /** Every distinct time once. The first is the one most fields have. */
  t: Time[]
  /** Values. A field with no entry in `s` was set at the first time. */
  f: Record<string, Value>
  /** Fields that are null, set at the first time. */
  z?: string[]
  s?: Record<string, number>
  d?: number
  /** Guarded fields whose only edit is the value they hold, set at the first time from nothing. */
  o?: string[]
  e?: Record<string, (Omit<GuardedEdit, "hlc"> & { hlc: number })[]>
}

export function packRow(row: Row): string {
  const key = (h: Hlc) => `${h.wall} ${h.n} ${h.node}`
  const counts = new Map<string, { h: Hlc; n: number }>()
  for (const h of Object.values(row.stamps)) {
    const c = counts.get(key(h)) ?? { h, n: 0 }
    c.n++
    counts.set(key(h), c)
  }
  const t: Time[] = []
  const place = new Map<string, number>()
  const put = (h: Hlc) => {
    const at = place.get(key(h)) ?? t.push([h.wall, h.n, h.node]) - 1
    place.set(key(h), at)
    return at
  }
  const [most] = [...counts.values()].sort((a, b) => b.n - a.n)
  if (most) put(most.h)

  const f: Packed["f"] = {}
  const z: string[] = []
  const s: Record<string, number> = {}
  for (const [name, value] of Object.entries(row.fields)) {
    const stamp = row.stamps[name]
    const at = stamp ? put(stamp) : -1
    if (at === 0 && value === null) z.push(name)
    else f[name] = value
    if (at !== 0) s[name] = at
  }
  // A time without its value: not made today, kept all the same.
  for (const [name, stamp] of Object.entries(row.stamps))
    if (!(name in row.fields)) s[name] = put(stamp)

  const o: string[] = []
  const e: NonNullable<Packed["e"]> = {}
  for (const [name, edits] of Object.entries(row.edits ?? {})) {
    const [only] = edits
    if (
      edits.length === 1 &&
      only &&
      only.base === null &&
      !only.resolve &&
      name in row.fields &&
      only.value === row.fields[name] &&
      put(only.hlc) === 0
    )
      o.push(name)
    else e[name] = edits.map((x) => ({ ...x, hlc: put(x.hlc) }))
  }
  const packed: Packed = {
    v: 1,
    t,
    f,
    ...(z.length && { z }),
    ...(Object.keys(s).length && { s }),
    ...(row.deleted && { d: put(row.deleted) }),
    ...(o.length && { o }),
    ...(Object.keys(e).length && { e }),
  }
  return JSON.stringify(packed)
}

/** Also reads rows written in full, by versions before this one. */
export function unpackRow(id: string, text: string): Row {
  const p = JSON.parse(text) as Packed | Row
  if (!("v" in p)) return p
  const time = (i: number): Hlc => {
    const [wall, n, node] = p.t[i] as Time
    return { wall, n, node }
  }
  const fields: Row["fields"] = { ...p.f }
  for (const name of p.z ?? []) fields[name] = null
  const stamps: Row["stamps"] = {}
  for (const name of new Set([...Object.keys(fields), ...Object.keys(p.s ?? {})])) {
    const at = p.s?.[name] ?? 0
    if (at >= 0) stamps[name] = time(at)
  }
  const edits: NonNullable<Row["edits"]> = {}
  for (const name of p.o ?? [])
    edits[name] = [{ value: fields[name] ?? null, base: null, hlc: time(0) }]
  for (const [name, list] of Object.entries(p.e ?? {}))
    edits[name] = list.map((x) => ({ ...x, hlc: time(x.hlc) }))
  return {
    id,
    fields,
    stamps,
    deleted: p.d === undefined ? null : time(p.d),
    ...(Object.keys(edits).length && { edits }),
  }
}
