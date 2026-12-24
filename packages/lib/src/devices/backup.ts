/**
 * A backup in one text file that is safe to keep anywhere: a cloud drive, a mail to oneself. Without the
 * key it shows only the app's name and when it was made.
 *
 * ```ts
 * const file = await sealBackup({ app: "notes", key, parts: replica.snapshot().map(packRows) })
 * const { parts } = await openBackup(file, { app: "notes", key })
 * for (const p of parts) await replica.merge(unpackRows(p as PackedRows))
 * ```
 *
 * `key` is at least 16 random bytes, for example the entropy behind a recovery phrase. It is not
 * stretched, so never pass a password somebody chose.
 *
 * Opening gives back exactly what was sealed or throws: a file that is cut short, edited, or put together
 * from two backups never opens in part.
 */
import type { GuardedEdit, Hlc, Value } from "../sync/index.js"
import { hkdf, open, randomId, seal } from "./crypto.js"
import type { RowOp } from "./replica.js"

export type BackupInfo = { app: string; at: number }

export class BackupError extends Error {
  constructor(
    readonly code:
      | "not_a_backup"
      /** Made by a newer version of the app. */
      | "too_new"
      | "wrong_key"
      | "damaged",
  ) {
    super(code)
    this.name = "BackupError"
  }
}

type Header = BackupInfo & { dkBackup: number; id: string; parts: number }
const VERSION = 1

const keyFor = (key: Uint8Array, id: string) => {
  if (key.length < 16) throw new RangeError("backup key is too short")
  // A key of its own per file.
  return hkdf(new Uint8Array(key), `dk1 backup ${id}`)
}

export async function sealBackup(input: {
  app: string
  key: Uint8Array
  parts: readonly unknown[]
  at?: number
}): Promise<string> {
  const header = JSON.stringify({
    dkBackup: VERSION,
    app: input.app,
    at: input.at ?? Date.now(),
    id: randomId(),
    parts: input.parts.length,
  } satisfies Header)
  const key = await keyFor(input.key, JSON.parse(header).id)
  // Every line is bound to the header (so to this file and its number of parts) and to its place.
  const lines = [header, await seal(key, "", `${header}\nkey`)]
  for (const [i, part] of input.parts.entries())
    lines.push(await seal(key, JSON.stringify(part), `${header}\n${i}`))
  return `${lines.join("\n")}\n`
}

/** What a file says about itself, without the key. Not proven until it is opened. */
export function readBackupInfo(file: string): BackupInfo {
  const { app, at } = parse(file).header
  return { app, at }
}

export async function openBackup(
  file: string,
  input: { app: string; key: Uint8Array },
): Promise<BackupInfo & { parts: unknown[] }> {
  const { raw, header, check, sealed } = parse(file)
  if (header.app !== input.app) throw new BackupError("not_a_backup")
  if (sealed.length !== header.parts) throw new BackupError("damaged")
  const key = await keyFor(input.key, header.id)
  try {
    await open(key, check, `${raw}\nkey`)
  } catch {
    // An edited header fails here too, and cannot be told from another key.
    throw new BackupError("wrong_key")
  }
  try {
    const parts: unknown[] = []
    for (const [i, line] of sealed.entries())
      parts.push(JSON.parse(await open(key, line, `${raw}\n${i}`)))
    return { app: header.app, at: header.at, parts }
  } catch {
    throw new BackupError("damaged")
  }
}

function parse(file: string) {
  // Mail and editors may change line ends or add blank lines.
  const [raw = "", check = "", ...sealed] = file.split(/\r?\n/).filter((l) => l !== "")
  let header: Header
  try {
    header = JSON.parse(raw)
  } catch {
    throw new BackupError("not_a_backup")
  }
  if (
    typeof header?.dkBackup !== "number" ||
    typeof header.app !== "string" ||
    typeof header.at !== "number"
  )
    throw new BackupError("not_a_backup")
  if (header.dkBackup > VERSION) throw new BackupError("too_new")
  if (typeof header.id !== "string" || !Number.isInteger(header.parts))
    throw new BackupError("damaged")
  return { raw, header, check, sealed }
}

/** Rows with each distinct time written once. Most fields of a row share one, and it is longer than the value. */
export type PackedRows = {
  times: Hlc[]
  rows: (Omit<RowOp, "f" | "g" | "d"> & {
    f?: Record<string, [Value, number]>
    g?: Record<string, (Omit<GuardedEdit, "hlc"> & { hlc: number })[]>
    d?: number
  })[]
}

const mapValues = <A, B>(o: Record<string, A>, f: (a: A) => B): Record<string, B> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]))

export function packRows(ops: readonly RowOp[]): PackedRows {
  const times: Hlc[] = []
  const known = new Map<string, number>()
  const put = (h: Hlc): number => {
    const key = `${h.wall} ${h.n} ${h.node}`
    const i = known.get(key) ?? times.push(h) - 1
    known.set(key, i)
    return i
  }
  const rows = ops.map(({ f, g, d, ...rest }) => ({
    ...rest,
    ...(f && { f: mapValues(f, ([v, h]): [Value, number] => [v, put(h)]) }),
    ...(g && { g: mapValues(g, (list) => list.map((e) => ({ ...e, hlc: put(e.hlc) }))) }),
    ...(d && { d: put(d) }),
  }))
  return { times, rows }
}

export function unpackRows({ times, rows }: PackedRows): RowOp[] {
  const at = (i: number): Hlc => {
    const h = times[i]
    if (!h) throw new BackupError("damaged")
    return h
  }
  return rows.map(({ f, g, d, ...rest }) => ({
    ...rest,
    ...(f && { f: mapValues(f, ([v, i]): [Value, Hlc] => [v, at(i)]) }),
    ...(g && { g: mapValues(g, (list) => list.map((e) => ({ ...e, hlc: at(e.hlc) }))) }),
    ...(d !== undefined && { d: at(d) }),
  }))
}
