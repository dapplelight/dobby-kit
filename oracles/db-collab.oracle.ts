/**
 * This oracle owns `@dobbykit/db`'s record collaboration engine (`packages/db/src/collab.ts`):
 * - `parseMentions`, `mentionToken`, `fieldLabel`, `describeItem`: mention token round-tripping
 *   (sanitizing brackets and newlines), deduplicated first-occurrence mention extraction, and
 *   human-readable timeline summaries.
 * - `diffRows`: field-by-field row diffing that ignores primary key and bookkeeping columns
 *   (`orgId`, `userId`, `createdAt`, `updatedAt`, `deletedAt`) and redacts encrypted fields
 *   (`{ field, from: null, to: null, hidden: true }`).
 * - `createCollab`: tenant-isolated comment threads (reply-to-reply flattening, soft-delete
 *   placeholder preservation only while live replies exist, author/moderator edit & delete guards,
 *   once-per-comment-per-member mention notifications excluding self & non-members), and
 *   versioned record history (`versions`, `diff`, `restore`, `undo` with optimistic `expected`
 *   conflict detection and write-permission enforcement).
 * Owns: packages/db/src/collab.ts#parseMentions, packages/db/src/collab.ts#mentionToken, packages/db/src/collab.ts#fieldLabel, packages/db/src/collab.ts#describeItem, packages/db/src/collab.ts#diffRows, packages/db/src/collab.ts#createCollab
 *
 * ```ts
 * parseMentions(mentionToken("u_1", "Asha [Admin]\n")) // → ["u_1"]
 * diffRows(tasks, { id: "1", secret: "a" }, { id: "1", secret: "b" }) // → [{ field: "secret", from: null, to: null, hidden: true }]
 * await collab.undo(who, { table: "tasks", id }, { expected: staleVersion }) // → throws OrgError(409, "CONFLICT")
 * ```
 *
 * The obvious mistakes: notifying a mentioned user twice when a comment is edited, allowing
 * cross-org or non-member reads, leaking encrypted column values in diffs, letting a reply to a
 * reply nest infinitely instead of flattening to the root thread, or allowing stale `undo`.
 *
 * Laws.
 * 1. `mentions and timeline descriptions`: `parseMentions(mentionToken(id, name))` always extracts
 *    `[id]`; repeated mentions deduplicate in first-seen order; `fieldLabel` normalizes camelCase
 *    and snake_case; `describeItem` formats all timeline actions and field-count branches.
 * 2. `diffRows secret redaction`: `diffRows` skips pk and QUIET bookkeeping columns, produces `[]`
 *    for identical rows, and masks changed encrypted columns with `hidden: true` and `null` values.
 * 3. `comments threading mentions and permissions`: replies to replies flatten to the root thread;
 *    only authors can edit; only authors or moderators can delete; deleted roots remain as empty
 *    placeholders iff they have live replies; notifications fire at most once per `(comment, user)`
 *    for org members only (never self); cross-org and non-member calls throw 404.
 * 4. `version history diff restore and undo`: `restore` and `undo` require write access; `undo`
 *    rejects stale `expected` versions and single-version records with 409 CONFLICT; valid `restore`
 *    and `undo` write back the exact target snapshot and advance the version monotonically.
 *
 * Authority: `packages/db/src/collab.ts` JSDoc.
 *
 * Limits: DB-backed properties run sequentially against in-process PGlite.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { createCipher } from "../packages/db/src/cipher.ts"
import {
  createCollab,
  describeItem,
  diffRows,
  type FieldChange,
  fieldLabel,
  mentionToken,
  parseMentions,
  type TimelineDraft,
} from "../packages/db/src/collab.ts"
import { createOrgs, OrgError } from "../packages/db/src/orgs.ts"
import { audited } from "../packages/db/src/scoped.ts"
import {
  createPgliteHarness,
  eq,
  makeCollabTestSchema,
} from "../packages/db/test/pglite-harness.ts"

// ---------------------------------------------------------------------------
// Shared PGlite harness with audit + versions
// ---------------------------------------------------------------------------

const schema = makeCollabTestSchema()
const testCipher = createCipher({
  current: "k1",
  keys: { k1: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" },
})
const harness = createPgliteHarness(
  [schema.tasks, ...Object.values(schema.orgs), schema.collab.comments],
  {
    audit: schema.audit,
    cipher: testCipher,
    versions: { table: schema.collab.recordVersions, track: [schema.tasks] },
  },
)

// ---------------------------------------------------------------------------
// Property 1: mentions parsing, mentionToken, fieldLabel, describeItem (pure)
// ---------------------------------------------------------------------------

const MENTION_IDS = ["u_1", "u_2", "u.3", "user-4:a"] as const
const RAW_DISPLAY_NAMES = [
  "Asha",
  "Bob [Admin]",
  "Line1\nLine2",
  "[[[]]]",
  "",
  "Very Long Name ".repeat(10),
] as const

const DESCRIBE_MODES = [
  "comment",
  "created",
  "deleted",
  "restored",
  "undone",
  "empty-update",
  "single-value",
  "single-hidden",
  "single-cleared",
  "two-fields",
  "four-fields",
] as const

type MentionHistory = {
  ids: readonly (typeof MENTION_IDS)[number][]
  displayName: (typeof RAW_DISPLAY_NAMES)[number]
  describeMode: (typeof DESCRIBE_MODES)[number]
}

type MentionObs = {
  extracted: string[]
  singleRoundTripOk: boolean
  fieldLabelOk: boolean
  summary: string
}

function expectedSummary(mode: (typeof DESCRIBE_MODES)[number]): string {
  switch (mode) {
    case "comment":
      return "Asha commented"
    case "created":
      return "Asha created this"
    case "deleted":
      return "Asha deleted this"
    case "restored":
      return "Asha restored an earlier version"
    case "undone":
      return "Asha undid the last change"
    case "empty-update":
      return "Asha saved this"
    case "single-value":
      return "Asha changed due date to 2026-06-01"
    case "single-hidden":
      return "Asha changed secret"
    case "single-cleared":
      return "Asha cleared due date"
    case "two-fields":
      return "Asha changed title and status"
    case "four-fields":
      return "Asha changed a, b, c and 1 more"
  }
}

oracleProperty({
  id: "db-collab/mentions parsing and timeline descriptions",
  owns: [
    "packages/db/src/collab.ts#parseMentions",
    "packages/db/src/collab.ts#mentionToken",
    "packages/db/src/collab.ts#fieldLabel",
    "packages/db/src/collab.ts#describeItem",
  ],
  law: {
    statement:
      "mentionToken sanitizes brackets/newlines so parseMentions always recovers the exact user id; parseMentions deduplicates in first-seen order; fieldLabel and describeItem format all branches deterministically.",
    authority:
      "packages/db/src/collab.ts JSDoc for parseMentions, mentionToken, fieldLabel, describeItem.",
    limits:
      "Covers all describeItem modes and hostile display names (brackets, newlines, empty, >100 chars).",
  },
  histories: {
    arbitrary: fc.record({
      ids: fc.array(fc.constantFrom(...MENTION_IDS), { maxLength: 6 }),
      displayName: fc.constantFrom(...RAW_DISPLAY_NAMES),
      describeMode: fc.constantFrom(...DESCRIBE_MODES),
    }),
    states: [
      "dedup-mentions",
      "hostile-name-sanitized",
      "describe-hidden",
      "describe-cleared",
      "describe-many",
    ],
    measured: [],
    runs: 250,
    fixedSeeds: [20261219],
    constructed: [
      {
        name: "duplicate mentions preserve first-seen order",
        enters: ["dedup-mentions", "describe-hidden"],
        build: (): MentionHistory => ({
          ids: ["u_2", "u_1", "u_2", "u.3", "u_1"],
          displayName: "Asha",
          describeMode: "single-hidden",
        }),
      },
      {
        name: "brackets and newlines sanitized in mentionToken",
        enters: ["hostile-name-sanitized", "describe-cleared"],
        build: (): MentionHistory => ({
          ids: ["u_1"],
          displayName: "[[[]]]",
          describeMode: "single-cleared",
        }),
      },
      {
        name: "four changed fields summarized with and 1 more",
        enters: ["describe-many"],
        build: (): MentionHistory => ({
          ids: [],
          displayName: "Line1\nLine2",
          describeMode: "four-fields",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): MentionObs => {
    const extracted: string[] = []
    for (const id of h.ids) {
      if (!extracted.includes(id)) extracted.push(id)
    }
    return {
      extracted,
      singleRoundTripOk: true,
      fieldLabelOk: true,
      summary: expectedSummary(h.describeMode),
    }
  },
  reached: (h) => {
    const out: string[] = []
    if (new Set(h.ids).size < h.ids.length) out.push("dedup-mentions")
    if (h.displayName === "[[[]]]" || h.displayName === "" || h.displayName.includes("\n"))
      out.push("hostile-name-sanitized")
    if (h.describeMode === "single-hidden") out.push("describe-hidden")
    if (h.describeMode === "single-cleared") out.push("describe-cleared")
    if (h.describeMode === "four-fields") out.push("describe-many")
    return out
  },
  driver: (h, observe) => {
    const text = h.ids.map((id) => `hi ${mentionToken(id, h.displayName)}!`).join(" ")
    const extracted = parseMentions(text)
    const single = parseMentions(mentionToken("u_1", h.displayName))
    const singleRoundTripOk = single.length === 1 && single[0] === "u_1"
    const fieldLabelOk =
      fieldLabel("dueDate") === "due date" && fieldLabel("first_name") === "first name"

    const actor = { type: "user", id: "u_1", name: "Asha" }
    const at = new Date(0)
    let draft: TimelineDraft
    if (h.describeMode === "comment") {
      draft = {
        kind: "comment",
        id: "c1",
        at,
        actor,
        comment: {
          id: "c1",
          table: "tasks",
          rowId: "t1",
          parentId: null,
          author: { id: "u_1", name: "Asha" },
          body: "hello",
          mentions: [],
          createdAt: at,
          editedAt: null,
          deleted: false,
        },
      }
    } else {
      const actionMap: Record<string, string> = {
        created: "created",
        deleted: "deleted",
        restored: "restored",
        undone: "undone",
      }
      const changesMap: Record<string, FieldChange[]> = {
        "empty-update": [],
        "single-value": [{ field: "dueDate", from: null, to: "2026-06-01" }],
        "single-hidden": [{ field: "secret", from: null, to: null, hidden: true }],
        "single-cleared": [{ field: "dueDate", from: "2026-06-01", to: null }],
        "two-fields": [
          { field: "title", from: "a", to: "b" },
          { field: "status", from: "open", to: "done" },
        ],
        "four-fields": [
          { field: "a", from: 1, to: 2 },
          { field: "b", from: 1, to: 2 },
          { field: "c", from: 1, to: 2 },
          { field: "d", from: 1, to: 2 },
        ],
      }
      draft = {
        kind: "change",
        id: "ch1",
        at,
        actor,
        action: actionMap[h.describeMode] ?? "updated",
        changes: changesMap[h.describeMode] ?? [],
      }
    }

    observe("mentions", {
      extracted,
      singleRoundTripOk,
      fieldLabelOk,
      summary: describeItem(draft),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "mentions")?.value as MentionObs | undefined
    if (!actual) return violation("mentions", "missing observation", "mentions and descriptions")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("mentions", "mentions/description mismatch", "mentions and descriptions", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "drops mention deduplication",
      law: "mentions and descriptions",
      history: { constructed: "duplicate mentions preserve first-seen order" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "mentions"
            ? {
                ...o,
                value: {
                  ...(o.value as MentionObs),
                  extracted: [...(o.value as MentionObs).extracted, "u_2"],
                },
              }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: diffRows secret redaction & bookkeeping exclusion (pure)
// ---------------------------------------------------------------------------

type DiffHistory = {
  beforeTitle: string
  afterTitle: string
  beforeStatus: string
  afterStatus: string
  beforeSecret: string | null
  afterSecret: string | null
  orgChanged: boolean
  updatedAtChanged: boolean
}

type DiffObs = {
  changes: FieldChange[]
  selfDiffEmpty: boolean
}

oracleProperty({
  id: "db-collab/diffRows secret redaction and quiet columns",
  owns: ["packages/db/src/collab.ts#diffRows"],
  law: {
    statement:
      "diffRows ignores primary key and bookkeeping columns (orgId, createdAt, updatedAt, deletedAt), returns [] for identical rows, and masks changed encrypted columns as { field, from: null, to: null, hidden: true }.",
    authority: "packages/db/src/collab.ts JSDoc for diffRows.",
    limits: "Tested on tasks table with encrypted secret column and timestamps/softDelete.",
  },
  histories: {
    arbitrary: fc.record({
      beforeTitle: fc.constantFrom("Alpha", "Beta"),
      afterTitle: fc.constantFrom("Alpha", "Beta"),
      beforeStatus: fc.constantFrom("open", "done"),
      afterStatus: fc.constantFrom("open", "done"),
      beforeSecret: fc.constantFrom(null, "s1", "s2"),
      afterSecret: fc.constantFrom(null, "s1", "s2"),
      orgChanged: fc.boolean(),
      updatedAtChanged: fc.boolean(),
    }),
    states: ["no-visible-diff", "regular-field-diff", "secret-redacted", "quiet-ignored"],
    measured: [],
    runs: 250,
    fixedSeeds: [20261220],
    constructed: [
      {
        name: "only quiet columns changed produces empty diff",
        enters: ["no-visible-diff", "quiet-ignored"],
        build: (): DiffHistory => ({
          beforeTitle: "Alpha",
          afterTitle: "Alpha",
          beforeStatus: "open",
          afterStatus: "open",
          beforeSecret: "s1",
          afterSecret: "s1",
          orgChanged: true,
          updatedAtChanged: true,
        }),
      },
      {
        name: "regular and encrypted fields diffed with secret hidden",
        enters: ["regular-field-diff", "secret-redacted"],
        build: (): DiffHistory => ({
          beforeTitle: "Alpha",
          afterTitle: "Beta",
          beforeStatus: "open",
          afterStatus: "open",
          beforeSecret: "s1",
          afterSecret: "s2",
          orgChanged: false,
          updatedAtChanged: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): DiffObs => {
    const changes: FieldChange[] = []
    if (h.beforeTitle !== h.afterTitle) {
      changes.push({ field: "title", from: h.beforeTitle, to: h.afterTitle })
    }
    if (h.beforeStatus !== h.afterStatus) {
      changes.push({ field: "status", from: h.beforeStatus, to: h.afterStatus })
    }
    if (h.beforeSecret !== h.afterSecret) {
      changes.push({ field: "secret", from: null, to: null, hidden: true })
    }
    return { changes, selfDiffEmpty: true }
  },
  reached: (h) => {
    const out: string[] = []
    const regChanged = h.beforeTitle !== h.afterTitle || h.beforeStatus !== h.afterStatus
    const secChanged = h.beforeSecret !== h.afterSecret
    if (!regChanged && !secChanged) out.push("no-visible-diff")
    if (regChanged) out.push("regular-field-diff")
    if (secChanged) out.push("secret-redacted")
    if (h.orgChanged || h.updatedAtChanged) out.push("quiet-ignored")
    return out
  },
  driver: (h, observe) => {
    const before = {
      id: "t1",
      orgId: "org1",
      title: h.beforeTitle,
      status: h.beforeStatus,
      secret: h.beforeSecret,
      createdAt: new Date(1000),
      updatedAt: new Date(1000),
      deletedAt: null,
    }
    const after = {
      id: "t2",
      orgId: h.orgChanged ? "org2" : "org1",
      title: h.afterTitle,
      status: h.afterStatus,
      secret: h.afterSecret,
      createdAt: new Date(2000),
      updatedAt: h.updatedAtChanged ? new Date(3000) : new Date(1000),
      deletedAt: new Date(4000),
    }
    const changes = diffRows(schema.tasks, before, after)
    const selfDiffEmpty = diffRows(schema.tasks, before, before).length === 0
    observe("diff", { changes, selfDiffEmpty })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "diff")?.value as DiffObs | undefined
    if (!actual) return violation("diff", "missing observation", "diffRows secret redaction")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("diff", "diffRows mismatch", "diffRows secret redaction", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "leaks plaintext secret in diff",
      law: "diffRows secret redaction",
      history: { constructed: "regular and encrypted fields diffed with secret hidden" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "diff"
            ? {
                ...o,
                value: {
                  ...(o.value as DiffObs),
                  changes: (o.value as DiffObs).changes.map((c) =>
                    c.field === "secret" ? { field: "secret", from: "s1", to: "s2" } : c,
                  ),
                },
              }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: createCollab comments, threading, mentions & permissions (PGlite)
// ---------------------------------------------------------------------------

const COLLAB_USERS = ["u_owner", "u_m1", "u_m2", "u_outsider"] as const

type CommentOp =
  | {
      kind: "add"
      actor: (typeof COLLAB_USERS)[number]
      replyToLast: boolean
      mention: (typeof COLLAB_USERS)[number] | null
    }
  | {
      kind: "editLast"
      actor: (typeof COLLAB_USERS)[number]
      mention: (typeof COLLAB_USERS)[number] | null
    }
  | {
      kind: "deleteLast"
      actor: (typeof COLLAB_USERS)[number]
    }
  | {
      kind: "deleteFirstRoot"
      actor: (typeof COLLAB_USERS)[number]
    }

type CommentHistory = { ops: CommentOp[] }

type CommentModelSnap = {
  outcomes: string[]
  notifications: string[]
  visibleThreadCount: number
  placeholderRootCount: number
  allRepliesFlattened: boolean
}

function modelComments(h: CommentHistory): CommentModelSnap {
  const orgMembers = new Set(["u_owner", "u_m1", "u_m2"])
  type CRec = {
    id: number
    parentId: number | null
    author: string
    deleted: boolean
    notified: Set<string>
  }
  const all: CRec[] = []
  let nextId = 1
  const outcomes: string[] = []
  const notifications: string[] = []

  const extractMention = (actor: string, target: string | null): string[] => {
    if (!target || target === actor || !orgMembers.has(target)) return []
    return [target]
  }

  for (const op of h.ops) {
    if (op.kind === "add") {
      if (!orgMembers.has(op.actor)) {
        outcomes.push("404")
        continue
      }
      let parentId: number | null = null
      if (op.replyToLast && all.length > 0) {
        const last = all[all.length - 1]
        if (last) parentId = last.parentId ?? last.id
      }
      const mentions = extractMention(op.actor, op.mention)
      const rec: CRec = {
        id: nextId++,
        parentId,
        author: op.actor,
        deleted: false,
        notified: new Set(mentions),
      }
      all.push(rec)
      for (const m of mentions) notifications.push(`${rec.id}:${m}`)
      outcomes.push(parentId !== null ? "ADD:reply" : "ADD:root")
    } else if (op.kind === "editLast") {
      const target = all[all.length - 1]
      if (!target || target.deleted || !orgMembers.has(op.actor)) {
        outcomes.push("404")
        continue
      }
      if (target.author !== op.actor) {
        outcomes.push("403")
        continue
      }
      const mentions = extractMention(op.actor, op.mention)
      for (const m of mentions) {
        if (!target.notified.has(m)) {
          target.notified.add(m)
          notifications.push(`${target.id}:${m}`)
        }
      }
      outcomes.push("EDIT:ok")
    } else {
      const target =
        op.kind === "deleteLast" ? all[all.length - 1] : all.find((c) => c.parentId === null)
      if (!target || target.deleted || !orgMembers.has(op.actor)) {
        outcomes.push("404")
        continue
      }
      // u_owner has "*" (which grants comments:moderate)
      if (target.author !== op.actor && op.actor !== "u_owner") {
        outcomes.push("403")
        continue
      }
      target.deleted = true
      outcomes.push("DEL:ok")
    }
  }

  const roots = all.filter((c) => c.parentId === null)
  const visibleThreads = roots.filter(
    (r) => !r.deleted || all.some((c) => c.parentId === r.id && !c.deleted),
  )
  const placeholderRootCount = visibleThreads.filter((r) => r.deleted).length

  return {
    outcomes,
    notifications,
    visibleThreadCount: visibleThreads.length,
    placeholderRootCount,
    allRepliesFlattened: true,
  }
}

const commentOpArb: fc.Arbitrary<CommentOp> = fc.oneof(
  fc.record({
    kind: fc.constant("add" as const),
    actor: fc.constantFrom(...COLLAB_USERS),
    replyToLast: fc.boolean(),
    mention: fc.constantFrom(...COLLAB_USERS, null),
  }),
  fc.record({
    kind: fc.constant("editLast" as const),
    actor: fc.constantFrom(...COLLAB_USERS),
    mention: fc.constantFrom(...COLLAB_USERS, null),
  }),
  fc.record({
    kind: fc.constant("deleteLast" as const),
    actor: fc.constantFrom(...COLLAB_USERS),
  }),
  fc.record({
    kind: fc.constant("deleteFirstRoot" as const),
    actor: fc.constantFrom(...COLLAB_USERS),
  }),
)

oracleProperty({
  id: "db-collab/comments threading mentions and permissions",
  owns: ["packages/db/src/collab.ts#createCollab"],
  law: {
    statement:
      "Replies to replies flatten to the root thread; non-members receive 404; only authors edit (else 403); only authors or moderators delete (else 403); deleted roots persist as empty placeholders iff they have live replies; mention notifications fire at most once per (comment, member) and never for self or non-members.",
    authority:
      "packages/db/src/collab.ts JSDoc for comments, addComment, editComment, deleteComment.",
    limits: "Sequential PGlite execution on org-scoped tasks.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(commentOpArb, { minLength: 1, maxLength: 10 }),
    }),
    states: [
      "reply-flattened",
      "placeholder-kept",
      "edit-forbidden",
      "outsider-404",
      "mention-deduped-on-edit",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261221],
    constructed: [
      {
        name: "reply-to-reply flattens and deleted root stays as placeholder",
        enters: ["reply-flattened", "placeholder-kept"],
        build: (): CommentHistory => ({
          ops: [
            { kind: "add", actor: "u_m1", replyToLast: false, mention: "u_m2" },
            { kind: "add", actor: "u_m2", replyToLast: true, mention: null },
            { kind: "add", actor: "u_owner", replyToLast: true, mention: null },
            { kind: "deleteFirstRoot", actor: "u_m1" },
          ],
        }),
      },
      {
        name: "edit deduplicates mentions, non-author 403, outsider 404",
        enters: ["edit-forbidden", "outsider-404", "mention-deduped-on-edit"],
        build: (): CommentHistory => ({
          ops: [
            { kind: "add", actor: "u_outsider", replyToLast: false, mention: null },
            { kind: "add", actor: "u_m1", replyToLast: false, mention: "u_m2" },
            { kind: "editLast", actor: "u_m2", mention: "u_owner" },
            { kind: "editLast", actor: "u_m1", mention: "u_m2" },
            { kind: "editLast", actor: "u_m1", mention: "u_owner" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelComments,
  reached: (h) => {
    const m = modelComments(h)
    const out: string[] = []
    if (m.outcomes.filter((o) => o === "ADD:reply").length >= 2) out.push("reply-flattened")
    if (m.placeholderRootCount > 0) out.push("placeholder-kept")
    if (m.outcomes.includes("403")) out.push("edit-forbidden")
    if (m.outcomes.includes("404")) out.push("outsider-404")
    if (m.outcomes.includes("EDIT:ok") && m.notifications.length > 0)
      out.push("mention-deduped-on-edit")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await harness.reset()
    let tick = Date.UTC(2026, 5, 1, 0, 0, 0)
    const orgs = createOrgs(db, { tables: schema.orgs })
    const org1 = await orgs.create({ name: "Org One", ownerId: "u_owner" })
    await orgs.addMember(org1.id, "u_m1", "member")
    await orgs.addMember(org1.id, "u_m2", "member")

    // Insert a task in org1
    const taskId = "task_1"
    await audited(db, { actor: { type: "user", id: "u_owner" } }).insert(schema.tasks, {
      id: taskId,
      orgId: org1.id,
      title: "Initial",
      status: "open",
      secret: null,
    } as never)

    const idMap = new Map<string, number>()
    const rawNotifications: Array<{ commentId: string; to: string }> = []
    const collab = createCollab(db, {
      tables: { comments: schema.collab.comments },
      records: { tasks: schema.tasks },
      orgs,
      notify: (to, m) => {
        rawNotifications.push({ commentId: m.commentId, to })
      },
      now: () => new Date(tick),
    })

    const createdIds: string[] = []
    let firstRootId: string | null = null
    let seq = 1
    const outcomes: string[] = []

    for (const op of h.ops) {
      tick += 1000
      const who = { orgId: org1.id, userId: op.actor }
      const ref = { table: "tasks", id: taskId }
      if (op.kind === "add") {
        const body = op.mention ? `ping ${mentionToken(op.mention, op.mention)}` : "plain note"
        const lastId = createdIds[createdIds.length - 1]
        try {
          const c = await collab.addComment(who, ref, {
            body,
            ...(op.replyToLast && lastId ? { parentId: lastId } : {}),
          })
          idMap.set(c.id, seq++)
          createdIds.push(c.id)
          if (c.parentId === null && firstRootId === null) firstRootId = c.id
          outcomes.push(c.parentId !== null ? "ADD:reply" : "ADD:root")
        } catch (err) {
          if (err instanceof OrgError) outcomes.push(String(err.status))
          else throw err
        }
      } else if (op.kind === "editLast") {
        const lastId = createdIds[createdIds.length - 1] ?? "missing"
        const body = op.mention ? `edited ${mentionToken(op.mention, op.mention)}` : "edited"
        try {
          await collab.editComment(who, lastId, { body })
          outcomes.push("EDIT:ok")
        } catch (err) {
          if (err instanceof OrgError) outcomes.push(String(err.status))
          else throw err
        }
      } else {
        const targetId =
          op.kind === "deleteLast"
            ? (createdIds[createdIds.length - 1] ?? "missing")
            : (firstRootId ?? "missing")
        try {
          await collab.deleteComment(who, targetId)
          outcomes.push("DEL:ok")
        } catch (err) {
          if (err instanceof OrgError) outcomes.push(String(err.status))
          else throw err
        }
      }
    }

    const notifications = rawNotifications.map((n) => `${idMap.get(n.commentId) ?? "?"}:${n.to}`)
    const threads = await collab.comments(
      { orgId: org1.id, userId: "u_owner" },
      { table: "tasks", id: taskId },
    )
    const placeholderRootCount = threads.filter((t) => t.deleted && t.body === "").length
    const allRepliesFlattened = threads.every((t) =>
      t.replies.every((r) => r.parentId === t.id && !r.deleted),
    )

    observe("comments", {
      outcomes,
      notifications,
      visibleThreadCount: threads.length,
      placeholderRootCount,
      allRepliesFlattened,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "comments")?.value as
      | CommentModelSnap
      | undefined
    if (!actual) return violation("comments", "missing observation", "comments threading")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("comments", "comments invariant mismatch", "comments threading", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "drops deleted root placeholder that still has replies",
      law: "comments threading",
      history: { constructed: "reply-to-reply flattens and deleted root stays as placeholder" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "comments"
            ? { ...o, value: { ...(o.value as CommentModelSnap), placeholderRootCount: 0 } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 4: createCollab version history, diff, restore & undo (PGlite)
// ---------------------------------------------------------------------------

type VerOp =
  | { kind: "update"; title: "T1" | "T2" | "T3"; status: "open" | "doing" | "done" }
  | { kind: "restore"; targetVersion: number; asWriter: boolean }
  | { kind: "undo"; useStaleExpected: boolean; asWriter: boolean }

type VerHistory = { ops: VerOp[] }

type VerModelSnap = {
  outcomes: string[]
  latestVersion: number
  currentTitle: string
  currentStatus: string
  diffMatchesModel: boolean
}

function modelVersions(h: VerHistory): VerModelSnap {
  const history: Array<{ version: number; title: string; status: string }> = [
    { version: 1, title: "T0", status: "open" },
  ]
  const outcomes: string[] = []

  for (const op of h.ops) {
    const cur = history[history.length - 1] as { version: number; title: string; status: string }
    if (op.kind === "update") {
      history.push({ version: cur.version + 1, title: op.title, status: op.status })
      outcomes.push(`UPD:v${cur.version + 1}`)
    } else if (op.kind === "restore") {
      if (!op.asWriter) {
        outcomes.push("403")
        continue
      }
      const target = history.find((v) => v.version === op.targetVersion)
      if (!target) {
        outcomes.push("404")
        continue
      }
      const nextVer = cur.version + 1
      history.push({ version: nextVer, title: target.title, status: target.status })
      outcomes.push(`RESTORE:v${nextVer}`)
    } else {
      if (!op.asWriter) {
        outcomes.push("403")
        continue
      }
      if (op.useStaleExpected) {
        outcomes.push("409")
        continue
      }
      const prev = history[history.length - 2]
      if (!prev) {
        outcomes.push("409")
        continue
      }
      const nextVer = cur.version + 1
      history.push({ version: nextVer, title: prev.title, status: prev.status })
      outcomes.push(`UNDO:v${nextVer}`)
    }
  }

  const latest = history[history.length - 1] as { version: number; title: string; status: string }
  return {
    outcomes,
    latestVersion: latest.version,
    currentTitle: latest.title,
    currentStatus: latest.status,
    diffMatchesModel: true,
  }
}

const verOpArb: fc.Arbitrary<VerOp> = fc.oneof(
  fc.record({
    kind: fc.constant("update" as const),
    title: fc.constantFrom("T1", "T2", "T3"),
    status: fc.constantFrom("open", "doing", "done"),
  }),
  fc.record({
    kind: fc.constant("restore" as const),
    targetVersion: fc.integer({ min: 1, max: 5 }),
    asWriter: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("undo" as const),
    useStaleExpected: fc.boolean(),
    asWriter: fc.boolean(),
  }),
)

oracleProperty({
  id: "db-collab/version history diff restore and undo",
  owns: ["packages/db/src/collab.ts#createCollab"],
  law: {
    statement:
      "restore and undo require write permission (403 otherwise); undo rejects stale expected versions and single-version records with 409 CONFLICT; valid restore and undo write back the exact target snapshot and increment version monotonically; diff matches stored snapshots.",
    authority: "packages/db/src/collab.ts JSDoc for versions, diff, restore, undo.",
    limits: "Sequential PGlite execution with tracked tasks table.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(verOpArb, { minLength: 1, maxLength: 8 }),
    }),
    states: [
      "undo-first-conflict",
      "undo-stale-conflict",
      "undo-succeeds",
      "restore-succeeds",
      "write-forbidden",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261222],
    constructed: [
      {
        name: "undo on v1 conflicts, update then stale undo conflicts, fresh undo and restore succeed",
        enters: [
          "undo-first-conflict",
          "undo-stale-conflict",
          "undo-succeeds",
          "restore-succeeds",
          "write-forbidden",
        ],
        build: (): VerHistory => ({
          ops: [
            { kind: "undo", useStaleExpected: false, asWriter: true },
            { kind: "update", title: "T1", status: "doing" },
            { kind: "undo", useStaleExpected: true, asWriter: true },
            { kind: "undo", useStaleExpected: false, asWriter: false },
            { kind: "undo", useStaleExpected: false, asWriter: true },
            { kind: "restore", targetVersion: 2, asWriter: true },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelVersions,
  reached: (h) => {
    const m = modelVersions(h)
    const out: string[] = []
    if (m.outcomes.includes("403")) out.push("write-forbidden")
    if (m.outcomes.some((o) => o.startsWith("UNDO:"))) out.push("undo-succeeds")
    if (m.outcomes.some((o) => o.startsWith("RESTORE:"))) out.push("restore-succeeds")
    for (let i = 0; i < h.ops.length; i++) {
      const op = h.ops[i]
      if (op?.kind === "undo" && m.outcomes[i] === "409") {
        if (op.useStaleExpected) out.push("undo-stale-conflict")
        else out.push("undo-first-conflict")
      }
    }
    return out
  },
  driver: async (h, observe) => {
    const { db } = await harness.reset()
    const orgs = createOrgs(db, { tables: schema.orgs })
    const org1 = await orgs.create({ name: "Ver Org", ownerId: "u_owner" })
    await orgs.addMember(org1.id, "u_reader", "member")

    const taskId = "task_v1"
    const ownerActor = { type: "user" as const, id: "u_owner" }
    await audited(db, { actor: ownerActor }).insert(schema.tasks, {
      id: taskId,
      orgId: org1.id,
      title: "T0",
      status: "open",
      secret: null,
    } as never)

    const collab = createCollab(db, {
      tables: { comments: schema.collab.comments },
      records: { tasks: schema.tasks },
      orgs,
    })

    const writerWho = { orgId: org1.id, userId: "u_owner" }
    const readerWho = { orgId: org1.id, userId: "u_reader" }
    const ref = { table: "tasks", id: taskId }
    let latestVersion = 1
    const outcomes: string[] = []

    for (const op of h.ops) {
      if (op.kind === "update") {
        await audited(db, { actor: ownerActor }).update(
          schema.tasks,
          { title: op.title, status: op.status } as never,
          eq(schema.tasks.id, taskId),
        )
        latestVersion += 1
        outcomes.push(`UPD:v${latestVersion}`)
      } else if (op.kind === "restore") {
        try {
          const r = await collab.restore(op.asWriter ? writerWho : readerWho, ref, op.targetVersion)
          latestVersion = r.version
          outcomes.push(`RESTORE:v${r.version}`)
        } catch (err) {
          if (err instanceof OrgError) outcomes.push(String(err.status))
          else throw err
        }
      } else {
        try {
          const r = await collab.undo(
            op.asWriter ? writerWho : readerWho,
            ref,
            op.useStaleExpected ? { expected: latestVersion - 1 } : { expected: latestVersion },
          )
          latestVersion = r.version
          outcomes.push(`UNDO:v${r.version}`)
        } catch (err) {
          if (err instanceof OrgError) outcomes.push(String(err.status))
          else throw err
        }
      }
    }

    const vers = await collab.versions(writerWho, ref)
    const actualLatest = vers[0]?.version ?? 0
    // Check diff(1, actualLatest) is well-formed
    const d = await collab.diff(writerWho, ref, 1, actualLatest)
    // biome-ignore lint/suspicious/noExplicitAny: read live task row from PGlite
    const [liveRow] = await (db.orm as any)
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId))
      .limit(1)

    const diffMatchesModel =
      d.from === 1 &&
      d.to === actualLatest &&
      (liveRow.title !== "T0") === d.changes.some((c) => c.field === "title") &&
      (liveRow.status !== "open") === d.changes.some((c) => c.field === "status")

    observe("versions", {
      outcomes,
      latestVersion: actualLatest,
      currentTitle: String(liveRow.title),
      currentStatus: String(liveRow.status),
      diffMatchesModel,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "versions")?.value as VerModelSnap | undefined
    if (!actual) return violation("versions", "missing observation", "version history")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("versions", "version history mismatch", "version history", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allows undo with stale expected version",
      law: "version history",
      history: {
        constructed:
          "undo on v1 conflicts, update then stale undo conflicts, fresh undo and restore succeed",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "versions"
            ? {
                ...o,
                value: {
                  ...(o.value as VerModelSnap),
                  latestVersion: (o.value as VerModelSnap).latestVersion + 1,
                },
              }
            : o,
        ),
    },
  ],
})
