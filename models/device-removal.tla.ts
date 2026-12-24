/**
 * Two members each put out a different device at the same moment, and hear of each other's removal late.
 * Mirrors `remove`, `tendKeys`, `boxKeyFor` and `tendDevices` in packages/lib/src/devices/group.ts, and
 * the removed list in packages/server/src/mailbox/index.ts.
 *
 * a removes x, b removes y. A key is an epoch and its maker; the newest one is what members send under.
 */
type Maker = "a" | "b"
type Out = "x" | "y"
type Key = { epoch: number; by: Maker }

const key: { a: Key; b: Key } = { a: { epoch: 0, by: "a" }, b: { epoch: 0, by: "a" } }
/** Who each member knows is out. */
const out = { a: { x: false, y: false }, b: { x: false, y: false } }
/** The newest epoch from each maker that each removed device was ever given. */
const given = { x: { a: 0, b: -1 }, y: { a: 0, b: -1 } }
/** The mailbox: members now, and ids refused for good. */
const box = { x: true, y: true }
const refused = { x: false, y: false }

const newer = (p: Key, q: Key) => p.epoch > q.epoch || (p.epoch === q.epoch && p.by > q.by)

const makeKey = (who: Maker) => {
  const k: Key = { epoch: key[who].epoch + 1, by: who }
  key[who] = k
  // Handed to everybody this member still believes is in.
  if (!out[who].x) given.x[who] = k.epoch
  if (!out[who].y) given.y[who] = k.epoch
}

/** @fair */
export const remove = (who: Maker) => {
  const target: Out = who === "a" ? "x" : "y"
  if (out[who][target]) return
  out[who][target] = true
  makeKey(who)
}

/** The key box names who is out, so the key and the news arrive together. */
/** @fair */
export const hear = (who: Maker) => {
  const from: Maker = who === "a" ? "b" : "a"
  if (out[from].x) out[who].x = true
  if (out[from].y) out[who].y = true
  if (newer(key[from], key[who])) key[who] = key[from]
}

/** The maker of the newest key replaces it when it learns that a device which has it is out. */
/** @fair */
export const tendKey = (who: Maker) => {
  const k = key[who]
  if (k.by !== who || k.epoch === 0) return
  if ((out[who].x && given.x[who] >= k.epoch) || (out[who].y && given.y[who] >= k.epoch))
    makeKey(who)
}

/** Make the mailbox match: put out who is out, add back who seems to be missing. */
/** @fair */
export const tendBox = (who: Maker, d: Out) => {
  if (out[who][d]) {
    box[d] = false
    refused[d] = true
  } else if (!box[d] && !refused[d]) box[d] = true
}

/** @constraint */
export const bounded = () => key.a.epoch <= 4 && key.b.epoch <= 4

/** Once a member put a device out of the mailbox, it stays out. */
export const removalIsFinal = () => !(refused.x && box.x) && !(refused.y && box.y)

const settledKeyIsSafe = () => {
  const k = key.a
  return (
    k.epoch === key.b.epoch &&
    k.by === key.b.by &&
    given.x[k.by] < k.epoch &&
    given.y[k.by] < k.epoch
  )
}

/** Members end on one key, and neither removed device has it. */
/** @eventuallyAlways */
export const endsOnASafeKey = () => settledKeyIsSafe()

/** @eventuallyAlways */
export const endsWithBothOut = () => !box.x && !box.y
