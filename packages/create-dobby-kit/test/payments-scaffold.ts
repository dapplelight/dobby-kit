/**
 * Payments scaffold checks: real checkout wiring (#3117) and periodic
 * processInbox scheduling (#3134) are present when the payments part is
 * included, and absent when it is left out.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { $ } from "bun"

const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "")
const CLI = `${ROOT}/packages/create-dobby-kit/src/index.ts`

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const tmp = mkdtempSync(join(tmpdir(), "cdk-payments-"))
try {
  const withPay = join(tmp, "with-payments")
  const noPay = join(tmp, "no-payments")

  const r1 = await $`bun run ${CLI} ${withPay} --api --with payments --no-mcp`
    .cwd(tmp)
    .nothrow()
    .quiet()
  ok("scaffolds API with payments", r1.exitCode === 0, r1.stderr.toString())

  const r2 = await $`bun run ${CLI} ${noPay} --api --starter blank --no-mcp`
    .cwd(tmp)
    .nothrow()
    .quiet()
  ok("scaffolds blank API without payments", r2.exitCode === 0, r2.stderr.toString())

  const billingTs = readFileSync(join(withPay, "api/routes/billing.ts"), "utf8")
  const servicesTs = readFileSync(join(withPay, "api/services.ts"), "utf8")
  const serverTs = readFileSync(join(withPay, "api/server.ts"), "utf8")
  const appTs = readFileSync(join(withPay, "api/app.ts"), "utf8")
  const envTs = readFileSync(join(withPay, "api/env.ts"), "utf8")

  ok(
    "billing route serves shared catalog, deduplicates checkout, and cancels all active subscriptions",
    billingTs.includes('"/subscriptions"') &&
      billingTs.includes('"/checkout/sessions"') &&
      billingTs.includes("cancelSubscription(") &&
      billingTs.includes("s.billingCatalog.publicPlans") &&
      billingTs.includes("ALREADY_SUBSCRIBED"),
  )
  ok("billing route has no NOT_IMPLEMENTED stub", !billingTs.includes("NOT_IMPLEMENTED"))
  ok("billing route keeps BILLING=fake fast path", billingTs.includes('s.billingMode === "fake"'))
  ok(
    "env requires real BILLING_PRO_MONTHLY_ID in live modes and supports legacy/catalog config",
    envTs.includes('"razorpay", "stripe"') &&
      envTs.includes("BILLING_PRO_MONTHLY_ID") &&
      !envTs.includes('.default("plan_pro_monthly")') &&
      envTs.includes("BILLING_PRO_LEGACY_IDS") &&
      envTs.includes("BILLING_CURRENCY"),
  )
  ok(
    "services requires webhook secrets and wires razorpay, stripe, billingCatalog, and startPaymentInbox",
    servicesTs.includes("RAZORPAY_WEBHOOK_SECRET") &&
      servicesTs.includes("STRIPE_WEBHOOK_SECRET") &&
      servicesTs.includes("billingCatalog") &&
      servicesTs.includes("razorpay(") &&
      servicesTs.includes("stripe(") &&
      servicesTs.includes("export function startPaymentInbox"),
  )
  ok(
    "services surfaces unknown_plan and no_subject entitlement outcomes for inbox retry",
    servicesTs.includes('result.reason === "unknown_plan"') &&
      servicesTs.includes('result.reason === "no_subject"'),
  )
  ok(
    "server schedules startPaymentInbox(services.payments)",
    serverTs.includes("startPaymentInbox(services.payments)"),
  )
  ok(
    "app mounts /api/webhooks and exempts it from CSRF",
    appTs.includes('.route("/api/webhooks", billingWebhooks(s))') &&
      appTs.includes('c.req.path.startsWith("/api/webhooks/")'),
  )

  const blankServerTs = readFileSync(join(noPay, "api/server.ts"), "utf8")
  const blankAppTs = readFileSync(join(noPay, "api/app.ts"), "utf8")
  ok("blank server has no startPaymentInbox", !blankServerTs.includes("startPaymentInbox"))
  ok("blank app has no billingWebhooks", !blankAppTs.includes("billingWebhooks"))
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
