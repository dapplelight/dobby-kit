/**
 * Cron schedules for jobs: a 5-field matcher (UTC, or an IANA `timeZone`), `defineSchedule`, and `runDueSchedules` for a Cloudflare cron trigger or a Node/Bun interval.
 *
 * Fields: minute hour day-of-month month day-of-week, each `*`, a number, a
 * range `a-b`, a step `*\/n`, `a-b/n` or `a/n`, or a comma list of those.
 * Day-of-week is 0-7 (0 and 7 are Sunday). As in Vixie cron, when both
 * day-of-month and day-of-week are restricted, a day matching either runs.
 * No month or day names, no `@daily` shorthands.
 *
 * Fields read UTC unless a `timeZone` (IANA name) is given. In a zone with
 * daylight saving, a wall-clock time that is skipped (spring forward) does not
 * run that day; one that repeats (fall back) runs both times, once per instant.
 */

import type { Jobs } from "./jobs.js"

type Field = { set: Set<number>; star: boolean }
export type Cron = { minute: Field; hour: Field; dom: Field; month: Field; dow: Field }

const BOUNDS: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

function parseField(src: string, [min, max]: [number, number], expr: string): Field {
  const set = new Set<number>()
  const bad = () => new Error(`Invalid cron expression "${expr}": bad field "${src}".`)
  const num = (s: string) => {
    if (!/^\d+$/.test(s)) throw bad()
    const n = Number(s)
    if (n < min || n > max) throw bad()
    return n
  }
  for (const part of src.split(",")) {
    const [range, stepSrc, extra] = part.split("/")
    if (extra !== undefined || range === undefined) throw bad()
    const step = stepSrc === undefined ? 1 : num(stepSrc)
    if (step < 1) throw bad()
    let lo: number
    let hi: number
    if (range === "*") [lo, hi] = [min, max]
    else if (range.includes("-")) {
      const [a = "", b = ""] = range.split("-")
      ;[lo, hi] = [num(a), num(b)]
      if (lo > hi) throw bad()
    } else {
      lo = num(range)
      hi = stepSrc === undefined ? lo : max
    }
    for (let n = lo; n <= hi; n += step) set.add(n)
  }
  return { set, star: src === "*" }
}

/** Parse a 5-field expression. Throws with the offending field. */
export function parseCron(expr: string): Cron {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error(`Invalid cron expression "${expr}": need 5 fields.`)
  const [minute, hour, dom, month, dow] = parts.map((p, i) =>
    parseField(p, BOUNDS[i] as [number, number], expr),
  ) as [Field, Field, Field, Field, Field]
  if (dow.set.has(7)) dow.set.add(0)
  return { minute, hour, dom, month, dow }
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>()

/** minute, hour, day, month, weekday of `date` on the wall clock of `timeZone`. Throws on an unknown zone. */
function zoneParts(date: Date, timeZone: string) {
  let f = zoneFormats.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      minute: "numeric",
      hour: "numeric",
      day: "numeric",
      month: "numeric",
      weekday: "short",
    })
    zoneFormats.set(timeZone, f)
  }
  const p: Record<string, string> = {}
  for (const { type, value } of f.formatToParts(date)) p[type] = value
  return {
    minute: Number(p.minute),
    hour: Number(p.hour),
    day: Number(p.day),
    month: Number(p.month),
    dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday as string),
  }
}

/** Does `date`'s minute match, read in UTC or in `timeZone` (an IANA name)? */
export function cronMatches(cron: Cron | string, date: Date, timeZone?: string): boolean {
  const c = typeof cron === "string" ? parseCron(cron) : cron
  const t = timeZone
    ? zoneParts(date, timeZone)
    : {
        minute: date.getUTCMinutes(),
        hour: date.getUTCHours(),
        day: date.getUTCDate(),
        month: date.getUTCMonth() + 1,
        dow: date.getUTCDay(),
      }
  if (!c.minute.set.has(t.minute)) return false
  if (!c.hour.set.has(t.hour)) return false
  if (!c.month.set.has(t.month)) return false
  const domOk = c.dom.set.has(t.day)
  const dowOk = c.dow.set.has(t.dow)
  if (c.dom.star || c.dow.star) return domOk && dowOk
  return domOk || dowOk
}

export type Schedule = {
  name: string
  cron: string
  /** IANA zone the cron fields are read in; UTC when absent. */
  timeZone?: string
  parsed: Cron
  job: { name: string }
  input: unknown | (() => unknown)
}

/** A job to enqueue on a cron. `input` may be a function, called at each tick. */
export function defineSchedule(def: {
  name: string
  cron: string
  /** IANA zone (`"Asia/Kolkata"`) the cron fields are read in. Default UTC. */
  timeZone?: string
  job: { name: string }
  input?: unknown | (() => unknown)
}): Schedule {
  if (def.timeZone) zoneParts(new Date(0), def.timeZone) // fail at definition on a bad zone
  return { ...def, input: def.input ?? {}, parsed: parseCron(def.cron) }
}

/** How far back `runDueSchedules` looks for a run a missed tick left behind. */
const CATCH_UP_MINUTES = 60

/**
 * Enqueue every schedule due at `now`'s minute, or whose latest due minute in
 * the last hour has not run (a missed tick). Each enqueue is keyed by schedule
 * and due minute, so repeat ticks (or two instances) run it once when the
 * store has `incr` (approximately once without). A schedule runs at most once
 * per call, for its latest due minute. Returns the names enqueued.
 */
export async function runDueSchedules(
  jobs: Pick<Jobs, "enqueueByName">,
  schedules: readonly Schedule[],
  now: Date = new Date(),
): Promise<string[]> {
  const nowMinute = Math.floor(now.getTime() / 60_000) * 60_000
  const ran: string[] = []
  for (const s of schedules) {
    let due: number | undefined
    for (let i = 0; i <= CATCH_UP_MINUTES; i++) {
      const t = nowMinute - i * 60_000
      if (cronMatches(s.parsed, new Date(t), s.timeZone)) {
        due = t
        break
      }
    }
    if (due === undefined) continue
    const input = typeof s.input === "function" ? (s.input as () => unknown)() : s.input
    const key = `schedule:${s.name}:${new Date(due).toISOString()}`
    const r = await jobs.enqueueByName(s.job.name, input, { key })
    if (r.enqueued) ran.push(s.name)
  }
  return ran
}

/**
 * Cloudflare `scheduled` handler. Add one `* * * * *` cron trigger in
 * wrangler and let the schedules decide; `waitUntil` keeps the enqueue alive.
 */
export function cloudflareScheduled(jobs: Pick<Jobs, "runDueSchedules">) {
  return (
    event: { scheduledTime: number },
    _env?: unknown,
    ctx?: { waitUntil(p: Promise<unknown>): void },
  ): Promise<string[]> => {
    const work = jobs.runDueSchedules(new Date(event.scheduledTime))
    ctx?.waitUntil(work)
    return work
  }
}

/**
 * Node/Bun: check schedules at the top of every minute. Returns a stop function.
 * Errors go to `onError` (default console.error); the loop keeps going.
 */
export function startScheduler(
  jobs: Pick<Jobs, "runDueSchedules">,
  onError: (err: unknown) => void = console.error,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const tick = () => {
    if (stopped) return
    jobs.runDueSchedules(new Date()).catch(onError)
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50)
  }
  timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
