/**
 * A device joins while another member's message is on its way, and mail can expire.
 * Mirrors `approve`, `collect` and `catchUp` in packages/lib/src/devices/group.ts, and the
 * sweep and `missed` in packages/server/src/mailbox/index.ts.
 *
 * b sent one message. a lets n in. Whatever order things happen in, n ends up with the message.
 */
let message: "waiting" | "swept" | "expired" = "waiting"
let aHas = false
let nIn = false
let nHas = false
let nRead = false
/** What a's copy for n holds: nothing yet, a copy without the message, or one with it. */
let copy: "none" | "without" | "with" = "none"
let asked = false

/** @fair */
export const aCollects = () => {
  if (message !== "waiting" || aHas) return
  aHas = true
}

/** a approves n: the mailbox adds n first, and the copy is taken after that. */
/** @fair */
export const aApproves = () => {
  if (nIn) return
  nIn = true
  copy = aHas ? "with" : "without"
}

/** @fair */
export const nCollects = () => {
  if (!nIn || nRead) return
  nRead = true
  if (message === "waiting" || copy === "with") nHas = true
  if (message === "expired") asked = true
}

/** The mailbox deletes a message once everybody it knows has it. */
export const sweep = () => {
  if (message !== "waiting" || !aHas || (nIn && !nRead)) return
  message = "swept"
}

/** Nobody may have collected it. b, who sent it, always still has it. */
export const expire = () => {
  if (message !== "waiting") return
  message = "expired"
}

/** Any member answers a request for a copy; b's holds everything b sent. */
/** @fair */
export const bAnswers = () => {
  if (!asked) return
  asked = false
  nHas = true
}

/** @eventually */
export const newDeviceHasTheMessage = () => nHas
