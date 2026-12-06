import { BillingScreen, plansFromEntitlements } from "@dobbykit/ui/screens/billing-screens"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { toast } from "sonner"
import { PLAN_DISPLAY, type PlanId, plans } from "../../../api/plans.ts" // @api
import { api } from "../../lib/api"
import { PLAN_DISPLAY, type PlanId, plans } from "../../lib/plans.ts" // @!api

export const Route = createFileRoute("/_app/billing")({
  component: Billing,
})

// What each plan allows (definePlans) comes from api/plans.ts, while prices, // @api
// currency and intervals come from GET /api/billing so the page stays in sync // @api
// with checkout. With BILLING=fake, checkout switches at once. // @api
// What each plan allows (definePlans) plus default display (PLAN_DISPLAY) come // @!api
// from src/lib/plans.ts, a copy of your API's; GET /api/billing supplies the // @!api
// live catalog, current plan and usage. // @!api

function Billing() {
  const qc = useQueryClient()
  const data = useQuery({
    queryKey: ["billing"],
    queryFn: async () => (await api.billing.$get()).json(),
  }).data
  if (!data) return null

  const billingPlans = plansFromEntitlements(plans, data.plans ?? PLAN_DISPLAY)

  return (
    <BillingScreen
      plans={billingPlans}
      subscription={data.subscription}
      usage={data.usage}
      onSubscribe={async (plan, interval) => {
        const billingInterval = interval === "year" ? "year" : "month"
        const res = await (
          await api.billing.checkout.$post({
            json: { plan: plan.key as PlanId, interval: billingInterval },
          })
        ).json()
        if (res.checkout?.url) {
          window.location.assign(res.checkout.url)
          return
        }
        await qc.invalidateQueries()
        if (res.cancelAtPeriodEnd) {
          toast.success(
            res.effectiveAt
              ? `Subscription will end on ${new Date(res.effectiveAt).toLocaleDateString()}`
              : "Subscription will end at the close of the current billing period",
          )
          return
        }
        toast.success(`You are on ${plan.name}`)
      }}
    />
  )
}
