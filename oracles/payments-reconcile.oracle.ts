/**
 * This oracle owns `@dobbykit/payments`'s settlement reconciliation (`reconcile`, `reconcileJob`)
 * and AI agent payment tools (`paymentTools` — especially `refund_payment` approval gating,
 * idempotency key forwarding, capability checks, and cross-user isolation).
 * Owns: packages/payments/src/reconcile.ts#reconcile, packages/payments/src/reconcile.ts#reconcileJob, packages/payments/src/agent.ts#paymentTools
 *
 * ```ts
 * await reconcile(store, gw, { date: "2026-12-06" }) // → exact { checked, mismatches: missing | amount_differs | extra }
 * await refundTool.run({ gateway, id, reason, idempotencyKey }) // → APPROVAL_REQUIRED without approve; never refunds
 * ```
 *
 * The obvious reconciliation loop checks only gateway-to-ledger (missing `extra` ledger entries),
 * ignores fees, or forgets to filter `capture:approximate`. The obvious agent refund tool refunds
 * when `approve` is omitted, derives idempotency keys from mutable totals, or leaks another user's
 * payment.
 *
 * Laws. `settlement reconciliation diff`: for every combination of gateway settlement lines
 * (payments with optional fees, refunds, non-reconciled adjustments) and ledger postings (matching,
 * missing, differing amount/fee, extra in-window, extra out-of-window, approximate), `reconcile`
 * reports the exact `checked` count and exact mismatch set (`missing`, `amount_differs`, `extra`),
 * rejects malformed dates with `BAD_INPUT`, and `reconcileJob` invokes `onMismatch` iff
 * `mismatches.length > 0`. `agent refund approval & idempotency`: `refund_payment` never invokes
 * the gateway without `approve` returning `undefined`, rejects unsupported gateways (`UNSUPPORTED`),
 * over-refunds (`BAD_INPUT`), and other users' payments (`NOT_FOUND`) before calling `approve`,
 * and forwards a stable idempotency key so retries never double-refund.
 *
 * Authority: `packages/payments/src/reconcile.ts` and `packages/payments/src/agent.ts` JSDoc.
 *
 * Limits: exercises `memoryStore()` and in-memory mock gateways.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { paymentTools } from "../packages/payments/src/agent.ts"
import { PaymentsError } from "../packages/payments/src/errors.ts"
import { defineGateway } from "../packages/payments/src/http.ts"
import { post, postings } from "../packages/payments/src/ledger.ts"
import { createPayments } from "../packages/payments/src/payments.ts"
import { type Mismatch, reconcileJob } from "../packages/payments/src/reconcile.ts"
import { memoryStore } from "../packages/payments/src/store.ts"
import type { SettlementLine } from "../packages/payments/src/types.ts"

// ---------------------------------------------------------------- Property 1: reconciliation diff invariants

type PayScenario = "match" | "missing" | "amount-differs" | "fee-differs"
type RefScenario = "match" | "missing" | "amount-differs"

type ReconcileHistory = {
  badDate: boolean
  payments: Array<{ scenario: PayScenario; amount: number; fee: number; delta: number }>
  refunds: Array<{ scenario: RefScenario; amount: number; delta: number }>
  extraPayment: boolean
  extraRefund: boolean
  includeApproximate: boolean
  includeAdjustment: boolean
}

const GW_NAME = "stripe"
const BASE_TS = Date.UTC(2026, 11, 6, 10, 0, 0)

function sortMismatches(ms: Mismatch[]): Mismatch[] {
  return [...ms].sort((a, b) =>
    `${a.kind}:${a.line}:${a.paymentId}:${a.gatewayId ?? ""}`.localeCompare(
      `${b.kind}:${b.line}:${b.paymentId}:${b.gatewayId ?? ""}`,
    ),
  )
}

oracleProperty({
  id: "payments-reconcile/settlement reconciliation diff invariants",
  owns: [
    "packages/payments/src/reconcile.ts#reconcile",
    "packages/payments/src/reconcile.ts#reconcileJob",
  ],
  law: {
    statement:
      "reconcile computes exact checked counts and exact missing / amount_differs / extra mismatches for payment and refund lines, ignores adjustment and approximate entries, rejects bad dates with BAD_INPUT, and reconcileJob calls onMismatch iff mismatches is non-empty.",
    authority: "packages/payments/src/reconcile.ts JSDoc and implementation.",
    limits: "Single-day settlements over memoryStore() in INR.",
  },
  histories: {
    arbitrary: fc.record({
      badDate: fc.boolean(),
      payments: fc.array(
        fc.record({
          scenario: fc.constantFrom<PayScenario>(
            "match",
            "missing",
            "amount-differs",
            "fee-differs",
          ),
          amount: fc.integer({ min: 500, max: 50_000 }),
          fee: fc.integer({ min: 10, max: 200 }),
          delta: fc.integer({ min: 1, max: 99 }),
        }),
        { minLength: 1, maxLength: 4 },
      ),
      refunds: fc.array(
        fc.record({
          scenario: fc.constantFrom<RefScenario>("match", "missing", "amount-differs"),
          amount: fc.integer({ min: 100, max: 5_000 }),
          delta: fc.integer({ min: 1, max: 99 }),
        }),
        { minLength: 0, maxLength: 3 },
      ),
      extraPayment: fc.boolean(),
      extraRefund: fc.boolean(),
      includeApproximate: fc.boolean(),
      includeAdjustment: fc.boolean(),
    }),
    states: [
      "clean",
      "missing-payment",
      "amount-differs-payment",
      "fee-differs-payment",
      "missing-refund",
      "amount-differs-refund",
      "extra-payment",
      "extra-refund",
      "bad-date",
    ],
    measured: [],
    runs: 200,
    fixedSeeds: [20261210],
    constructed: [
      {
        name: "clean reconciliation",
        enters: ["clean"],
        build: (): ReconcileHistory => ({
          badDate: false,
          payments: [{ scenario: "match", amount: 1000, fee: 20, delta: 5 }],
          refunds: [{ scenario: "match", amount: 300, delta: 5 }],
          extraPayment: false,
          extraRefund: false,
          includeApproximate: true,
          includeAdjustment: true,
        }),
      },
      {
        name: "missing payment and refund",
        enters: ["missing-payment", "missing-refund"],
        build: (): ReconcileHistory => ({
          badDate: false,
          payments: [{ scenario: "missing", amount: 2000, fee: 30, delta: 5 }],
          refunds: [{ scenario: "missing", amount: 500, delta: 5 }],
          extraPayment: false,
          extraRefund: false,
          includeApproximate: false,
          includeAdjustment: false,
        }),
      },
      {
        name: "amount and fee differs",
        enters: ["amount-differs-payment", "fee-differs-payment", "amount-differs-refund"],
        build: (): ReconcileHistory => ({
          badDate: false,
          payments: [
            { scenario: "amount-differs", amount: 1500, fee: 25, delta: 10 },
            { scenario: "fee-differs", amount: 2500, fee: 40, delta: 7 },
          ],
          refunds: [{ scenario: "amount-differs", amount: 400, delta: 15 }],
          extraPayment: false,
          extraRefund: false,
          includeApproximate: false,
          includeAdjustment: false,
        }),
      },
      {
        name: "extra payment and refund in window",
        enters: ["extra-payment", "extra-refund"],
        build: (): ReconcileHistory => ({
          badDate: false,
          payments: [{ scenario: "match", amount: 1000, fee: 20, delta: 5 }],
          refunds: [],
          extraPayment: true,
          extraRefund: true,
          includeApproximate: false,
          includeAdjustment: false,
        }),
      },
      {
        name: "malformed date rejected",
        enters: ["bad-date"],
        build: (): ReconcileHistory => ({
          badDate: true,
          payments: [{ scenario: "match", amount: 1000, fee: 20, delta: 5 }],
          refunds: [],
          extraPayment: false,
          extraRefund: false,
          includeApproximate: false,
          includeAdjustment: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.badDate) {
      return { ...h, expectBadDate: true, expectedChecked: 0, expectedMismatches: [] as Mismatch[] }
    }
    const mismatches: Mismatch[] = []
    h.payments.forEach((p, i) => {
      const pid = `pay_${i}`
      if (p.scenario === "missing") {
        mismatches.push({
          kind: "missing",
          line: "payment",
          paymentId: pid,
          currency: "INR",
          gatewayAmount: p.amount,
        })
      } else if (p.scenario === "amount-differs") {
        mismatches.push({
          kind: "amount_differs",
          line: "payment",
          paymentId: pid,
          currency: "INR",
          gatewayAmount: p.amount,
          ledgerAmount: p.amount + p.delta,
          gatewayFee: p.fee,
          ledgerFee: p.fee,
        })
      } else if (p.scenario === "fee-differs") {
        mismatches.push({
          kind: "amount_differs",
          line: "payment",
          paymentId: pid,
          currency: "INR",
          gatewayAmount: p.amount,
          ledgerAmount: p.amount,
          gatewayFee: p.fee,
          ledgerFee: p.fee + p.delta,
        })
      }
    })
    h.refunds.forEach((r, i) => {
      const pid = `pay_ref_${i}`
      const rid = `ref_${i}`
      if (r.scenario === "missing") {
        mismatches.push({
          kind: "missing",
          line: "refund",
          paymentId: pid,
          gatewayId: rid,
          currency: "INR",
          gatewayAmount: r.amount,
        })
      } else if (r.scenario === "amount-differs") {
        mismatches.push({
          kind: "amount_differs",
          line: "refund",
          paymentId: pid,
          gatewayId: rid,
          currency: "INR",
          gatewayAmount: r.amount,
          ledgerAmount: r.amount + r.delta,
        })
      }
    })
    if (h.extraPayment) {
      mismatches.push({
        kind: "extra",
        line: "payment",
        paymentId: "pay_extra",
        currency: "INR",
        ledgerAmount: 777,
      })
    }
    if (h.extraRefund) {
      mismatches.push({
        kind: "extra",
        line: "refund",
        paymentId: "pay_extra_ref",
        gatewayId: "ref_extra",
        currency: "INR",
        ledgerAmount: 333,
      })
    }
    return {
      ...h,
      expectBadDate: false,
      expectedChecked: h.payments.length + h.refunds.length,
      expectedMismatches: sortMismatches(mismatches),
    }
  },
  reached: (h) => {
    if (h.badDate) return ["bad-date"]
    const out: string[] = []
    for (const p of h.payments) {
      if (p.scenario === "missing") out.push("missing-payment")
      if (p.scenario === "amount-differs") out.push("amount-differs-payment")
      if (p.scenario === "fee-differs") out.push("fee-differs-payment")
    }
    for (const r of h.refunds) {
      if (r.scenario === "missing") out.push("missing-refund")
      if (r.scenario === "amount-differs") out.push("amount-differs-refund")
    }
    if (h.extraPayment) out.push("extra-payment")
    if (h.extraRefund) out.push("extra-refund")
    if (out.length === 0) out.push("clean")
    return [...new Set(out)]
  },
  driver: async (h, observe) => {
    const store = memoryStore()
    const lines: SettlementLine[] = []
    let t = BASE_TS

    for (let i = 0; i < h.payments.length; i++) {
      const p = h.payments[i]
      if (!p) continue
      const pid = `pay_${i}`
      const at = new Date(t)
      t += 60_000
      lines.push({
        kind: "payment",
        gatewayId: pid,
        paymentId: pid,
        amount: p.amount,
        currency: "INR",
        fee: p.fee,
        createdAt: at,
        raw: {},
      })
      if (p.scenario !== "missing") {
        const ledgerAmount = p.scenario === "amount-differs" ? p.amount + p.delta : p.amount
        const ledgerFee = p.scenario === "fee-differs" ? p.fee + p.delta : p.fee
        await post(
          store,
          postings.capture({
            gateway: GW_NAME,
            paymentId: pid,
            amount: ledgerAmount,
            currency: "INR",
            at,
          }),
        )
        await post(
          store,
          postings.fee({
            gateway: GW_NAME,
            paymentId: pid,
            amount: ledgerFee,
            currency: "INR",
            at,
          }),
        )
      }
    }

    for (let i = 0; i < h.refunds.length; i++) {
      const r = h.refunds[i]
      if (!r) continue
      const pid = `pay_ref_${i}`
      const rid = `ref_${i}`
      const at = new Date(t)
      t += 60_000
      lines.push({
        kind: "refund",
        gatewayId: rid,
        paymentId: pid,
        amount: r.amount,
        currency: "INR",
        createdAt: at,
        raw: {},
      })
      if (r.scenario !== "missing") {
        const ledgerAmount = r.scenario === "amount-differs" ? r.amount + r.delta : r.amount
        await post(
          store,
          postings.refund({
            gateway: GW_NAME,
            paymentId: pid,
            refundId: rid,
            amount: ledgerAmount,
            currency: "INR",
            at,
          }),
        )
      }
    }

    if (h.includeAdjustment) {
      lines.push({
        kind: "adjustment",
        gatewayId: "adj_1",
        amount: 50,
        currency: "INR",
        createdAt: new Date(BASE_TS),
        raw: {},
      })
    }

    if (h.extraPayment) {
      await post(
        store,
        postings.capture({
          gateway: GW_NAME,
          paymentId: "pay_extra",
          amount: 777,
          currency: "INR",
          at: new Date(BASE_TS),
        }),
      )
    }
    if (h.extraRefund) {
      await post(
        store,
        postings.refund({
          gateway: GW_NAME,
          paymentId: "pay_extra_ref",
          refundId: "ref_extra",
          amount: 333,
          currency: "INR",
          at: new Date(BASE_TS),
        }),
      )
    }
    if (h.includeApproximate) {
      await post(
        store,
        postings.capture({
          gateway: GW_NAME,
          paymentId: "pay_approx",
          amount: 999,
          currency: "INR",
          at: new Date(BASE_TS),
          approximate: true,
        }),
      )
    }
    // Out-of-window extra entry should never be flagged
    await post(
      store,
      postings.capture({
        gateway: GW_NAME,
        paymentId: "pay_outside_window",
        amount: 888,
        currency: "INR",
        at: new Date(BASE_TS - 86_400_000),
      }),
    )

    const gw = defineGateway(
      GW_NAME,
      { methods: ["card"], features: ["settlements"] },
      {
        raw: async () => null,
        listSettlements: async ({ date }) => [{ gateway: GW_NAME, date, lines, raw: [] }],
      },
    )

    const date = h.badDate ? "2026/12/06" : "2026-12-06"
    let callbackCount = 0
    const job = reconcileJob(store, gw, {
      onMismatch: () => {
        callbackCount++
      },
    })
    try {
      const res = await job(date)
      observe("reconcile", {
        ok: true,
        checked: res.checked,
        mismatches: sortMismatches(res.mismatches),
        callbackCount,
      })
    } catch (err) {
      observe("reconcile", {
        ok: false,
        code: err instanceof PaymentsError ? err.code : String(err),
        callbackCount,
      })
    }
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "reconcile")?.value as {
      ok: boolean
      code?: string
      checked?: number
      mismatches?: Mismatch[]
      callbackCount: number
    }
    if (m.expectBadDate) {
      if (res.ok || res.code !== "BAD_INPUT") {
        return violation(
          "reconcile",
          `expected BAD_INPUT for malformed date, got ${JSON.stringify(res)}`,
          "reconcile date validation",
        )
      }
      return pass
    }
    if (!res.ok) {
      return violation("reconcile", `unexpected error: ${JSON.stringify(res)}`, "reconcile diff")
    }
    if (res.checked !== m.expectedChecked) {
      return violation(
        "reconcile",
        `checked=${res.checked}, expected ${m.expectedChecked}`,
        "reconcile diff",
      )
    }
    if (JSON.stringify(res.mismatches) !== JSON.stringify(m.expectedMismatches)) {
      return violation("reconcile", `mismatches mismatch`, "reconcile diff", {
        expected: m.expectedMismatches,
        actual: res.mismatches,
      })
    }
    const wantCallback = m.expectedMismatches.length > 0 ? 1 : 0
    if (res.callbackCount !== wantCallback) {
      return violation(
        "reconcile",
        `onMismatch called ${res.callbackCount} times, expected ${wantCallback}`,
        "reconcileJob callback",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "drops missing payment mismatch",
      law: "reconcile diff",
      history: { constructed: "missing payment and refund" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "reconcile"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), mismatches: [] } }
            : o,
        ),
    },
    {
      name: "counts adjustment in checked",
      law: "reconcile diff",
      history: { constructed: "clean reconciliation" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "reconcile"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), checked: 3 } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: agent refund approval & idempotency

type AgentRefundCase =
  | "no-approver"
  | "approval-denied"
  | "approved-full"
  | "approved-partial"
  | "approved-replay-idempotent"
  | "unsupported-gateway"
  | "other-user-denied"
  | "over-refund-rejected"

type AgentRefundHistory = {
  kind: AgentRefundCase
  paymentAmount: number
  partialAmount: number
  keySuffix: number
}

oracleProperty({
  id: "payments-reconcile/agent refund approval gate and idempotency",
  owns: ["packages/payments/src/agent.ts#paymentTools"],
  law: {
    statement:
      "paymentTools refund_payment always gates refunds on approval (returning APPROVAL_REQUIRED when no approve callback is configured), rejects unsupported gateways, over-refunds, and cross-user access before calling approve, and uses a stable caller idempotencyKey so retries never double-refund.",
    authority: "packages/payments/src/agent.ts#paymentTools JSDoc.",
    limits: "Exercises refund_payment tool with memoryStore() and an in-memory idempotency cache.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<AgentRefundCase>(
        "no-approver",
        "approval-denied",
        "approved-full",
        "approved-partial",
        "approved-replay-idempotent",
        "unsupported-gateway",
        "other-user-denied",
        "over-refund-rejected",
      ),
      paymentAmount: fc.integer({ min: 1000, max: 50_000 }),
      partialAmount: fc.integer({ min: 1, max: 499 }),
      keySuffix: fc.integer({ min: 1, max: 999 }),
    }),
    states: [
      "no-approver",
      "approval-denied",
      "approved-full",
      "approved-partial",
      "approved-replay-idempotent",
      "unsupported-gateway",
      "other-user-denied",
      "over-refund-rejected",
    ],
    measured: [],
    runs: 160,
    fixedSeeds: [20261211],
    constructed: [
      {
        name: "no approver returns APPROVAL_REQUIRED",
        enters: ["no-approver"],
        build: (): AgentRefundHistory => ({
          kind: "no-approver",
          paymentAmount: 1000,
          partialAmount: 200,
          keySuffix: 1,
        }),
      },
      {
        name: "approver denies refund",
        enters: ["approval-denied"],
        build: (): AgentRefundHistory => ({
          kind: "approval-denied",
          paymentAmount: 1000,
          partialAmount: 200,
          keySuffix: 2,
        }),
      },
      {
        name: "approved full refund",
        enters: ["approved-full"],
        build: (): AgentRefundHistory => ({
          kind: "approved-full",
          paymentAmount: 1000,
          partialAmount: 200,
          keySuffix: 3,
        }),
      },
      {
        name: "approved partial refund",
        enters: ["approved-partial"],
        build: (): AgentRefundHistory => ({
          kind: "approved-partial",
          paymentAmount: 1000,
          partialAmount: 250,
          keySuffix: 4,
        }),
      },
      {
        name: "approved replay is idempotent",
        enters: ["approved-replay-idempotent"],
        build: (): AgentRefundHistory => ({
          kind: "approved-replay-idempotent",
          paymentAmount: 1000,
          partialAmount: 300,
          keySuffix: 5,
        }),
      },
      {
        name: "unsupported gateway rejected before approve",
        enters: ["unsupported-gateway"],
        build: (): AgentRefundHistory => ({
          kind: "unsupported-gateway",
          paymentAmount: 1000,
          partialAmount: 200,
          keySuffix: 6,
        }),
      },
      {
        name: "other user payment returns NOT_FOUND",
        enters: ["other-user-denied"],
        build: (): AgentRefundHistory => ({
          kind: "other-user-denied",
          paymentAmount: 1000,
          partialAmount: 200,
          keySuffix: 7,
        }),
      },
      {
        name: "over-refund rejected before approve",
        enters: ["over-refund-rejected"],
        build: (): AgentRefundHistory => ({
          kind: "over-refund-rejected",
          paymentAmount: 1000,
          partialAmount: 200,
          keySuffix: 8,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const expectGatewayRefunds =
      h.kind === "approved-full" ||
      h.kind === "approved-partial" ||
      h.kind === "approved-replay-idempotent"
        ? 1
        : 0
    const expectApproveCalls =
      h.kind === "approval-denied" || h.kind === "approved-full" || h.kind === "approved-partial"
        ? 1
        : h.kind === "approved-replay-idempotent"
          ? 2
          : 0
    return {
      ...h,
      expectGatewayRefunds,
      expectApproveCalls,
      expectedAmount:
        h.kind === "approved-partial" || h.kind === "approved-replay-idempotent"
          ? h.partialAmount
          : h.paymentAmount,
    }
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    const store = memoryStore()
    const gwName = h.kind === "unsupported-gateway" ? "appstore" : "stripe"
    let gatewayRefundCalls = 0
    let approveCalls = 0
    let seenIdemKey: string | undefined

    const gw = defineGateway(
      gwName,
      {
        methods: ["card"],
        features: h.kind === "unsupported-gateway" ? [] : ["refunds", "partialRefunds"],
      },
      {
        raw: async () => null,
        ...(h.kind === "unsupported-gateway"
          ? {}
          : {
              refund: async (paymentId, opts) => {
                gatewayRefundCalls++
                seenIdemKey = opts.idempotencyKey
                return {
                  gateway: gwName,
                  gatewayId: `ref_${gatewayRefundCalls}`,
                  paymentId,
                  amount: opts.amount ?? h.paymentAmount,
                  currency: "INR",
                  status: "processed" as const,
                  createdAt: new Date(0),
                  raw: {},
                }
              },
            }),
      },
    )

    const idemCache = new Map<string, unknown>()
    const payments = createPayments({
      gateways: [gw],
      db: store,
      idempotency: async (key, scope, fn) => {
        const k = `${scope}:${key}`
        if (idemCache.has(k)) return idemCache.get(k) as never
        const v = await fn()
        idemCache.set(k, v)
        return v
      },
    })

    const owner = h.kind === "other-user-denied" ? "u_other" : "u_alice"
    await store.savePayment({
      gateway: gwName,
      gatewayId: "pay_1",
      status: "captured",
      amount: h.paymentAmount,
      currency: "INR",
      amountRefunded: 0,
      userId: owner,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    })

    const tools = paymentTools(payments, {
      userId: "u_alice",
      ...(h.kind === "no-approver"
        ? {}
        : {
            approve: async () => {
              approveCalls++
              if (h.kind === "approval-denied") {
                return { isError: true, structuredContent: { code: "APPROVAL_DECLINED" } }
              }
              return undefined
            },
          }),
    })

    const refundTool = tools.find((t) => t.name === "refund_payment")
    if (!refundTool) throw new Error("refund_payment tool missing")

    const key = `req_${h.keySuffix}`
    const input: Record<string, unknown> = {
      gateway: gwName,
      id: "pay_1",
      reason: "customer request",
      idempotencyKey: key,
      ...(h.kind === "approved-partial" || h.kind === "approved-replay-idempotent"
        ? { amount: h.partialAmount }
        : h.kind === "over-refund-rejected"
          ? { amount: h.paymentAmount + 1 }
          : {}),
    }

    try {
      const first = await refundTool.run(input)
      let second: unknown
      if (h.kind === "approved-replay-idempotent") {
        second = await refundTool.run(input)
      }
      observe("refund", {
        ok: true,
        first,
        second,
        gatewayRefundCalls,
        approveCalls,
        seenIdemKey,
      })
    } catch (err) {
      observe("refund", {
        ok: false,
        code: err instanceof PaymentsError ? err.code : String(err),
        gatewayRefundCalls,
        approveCalls,
      })
    }
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "refund")?.value as {
      ok: boolean
      code?: string
      first?: Record<string, unknown>
      second?: Record<string, unknown>
      gatewayRefundCalls: number
      approveCalls: number
      seenIdemKey?: string
    }

    if (res.gatewayRefundCalls !== m.expectGatewayRefunds) {
      return violation(
        "refund",
        `gatewayRefundCalls=${res.gatewayRefundCalls}, expected ${m.expectGatewayRefunds} for ${m.kind}`,
        "agent refund approval & idempotency",
      )
    }
    if (res.approveCalls !== m.expectApproveCalls) {
      return violation(
        "refund",
        `approveCalls=${res.approveCalls}, expected ${m.expectApproveCalls} for ${m.kind}`,
        "agent refund approval & idempotency",
      )
    }

    if (m.kind === "no-approver") {
      const sc = res.first?.structuredContent as Record<string, unknown> | undefined
      if (!res.ok || res.first?.isError !== true || sc?.code !== "APPROVAL_REQUIRED") {
        return violation(
          "refund",
          `no-approver must return APPROVAL_REQUIRED, got ${JSON.stringify(res.first)}`,
          "agent refund approval & idempotency",
        )
      }
      return pass
    }
    if (m.kind === "approval-denied") {
      const sc = res.first?.structuredContent as Record<string, unknown> | undefined
      if (!res.ok || sc?.code !== "APPROVAL_DECLINED") {
        return violation(
          "refund",
          `approval-denied must return approver result, got ${JSON.stringify(res.first)}`,
          "agent refund approval & idempotency",
        )
      }
      return pass
    }
    if (m.kind === "unsupported-gateway") {
      if (res.ok || res.code !== "UNSUPPORTED") {
        return violation(
          "refund",
          `expected UNSUPPORTED, got ${JSON.stringify(res)}`,
          "agent refund approval & idempotency",
        )
      }
      return pass
    }
    if (m.kind === "other-user-denied") {
      if (res.ok || res.code !== "NOT_FOUND") {
        return violation(
          "refund",
          `expected NOT_FOUND, got ${JSON.stringify(res)}`,
          "agent refund approval & idempotency",
        )
      }
      return pass
    }
    if (m.kind === "over-refund-rejected") {
      if (res.ok || res.code !== "BAD_INPUT") {
        return violation(
          "refund",
          `expected BAD_INPUT, got ${JSON.stringify(res)}`,
          "agent refund approval & idempotency",
        )
      }
      return pass
    }

    // Approved cases
    const expectedKey = `agent-refund-stripe-pay_1-req_${m.keySuffix}`
    if (!res.ok || res.first?.refunded !== true || res.first?.amount !== m.expectedAmount) {
      return violation(
        "refund",
        `approved refund mismatch: ${JSON.stringify(res.first)}`,
        "agent refund approval & idempotency",
      )
    }
    if (res.seenIdemKey !== expectedKey) {
      return violation(
        "refund",
        `expected idempotencyKey ${expectedKey}, got ${String(res.seenIdemKey)}`,
        "agent refund approval & idempotency",
      )
    }
    if (m.kind === "approved-replay-idempotent" && res.second?.refundId !== res.first?.refundId) {
      return violation(
        "refund",
        `replay returned different refundId: ${JSON.stringify(res.first)} vs ${JSON.stringify(res.second)}`,
        "agent refund approval & idempotency",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "refunds without approver",
      law: "agent refund approval & idempotency",
      history: { constructed: "no approver returns APPROVAL_REQUIRED" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "refund"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), gatewayRefundCalls: 1 } }
            : o,
        ),
    },
    {
      name: "replay double-refunds gateway",
      law: "agent refund approval & idempotency",
      history: { constructed: "approved replay is idempotent" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "refund"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), gatewayRefundCalls: 2 } }
            : o,
        ),
    },
  ],
})
