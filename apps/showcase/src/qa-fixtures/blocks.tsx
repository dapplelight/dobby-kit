// QA fixtures: the page blocks, as whole pages. `?load=` is a block's own `state` prop and
// `?variant=` any other page its props can make; the rest is reached by pressing
// (scripts/qa/states.ts).
import { AnalyticsDashboard, SAMPLE_DASHBOARD } from "@dobbykit/kit-ui/blocks/analytics-dashboard"
import { Auth, SAMPLE_PROVIDERS } from "@dobbykit/kit-ui/blocks/auth-page"
import { CheckoutSummary } from "@dobbykit/kit-ui/blocks/checkout-summary"
import { EmptyPage } from "@dobbykit/kit-ui/blocks/empty-page"
import { ErrorPage } from "@dobbykit/kit-ui/blocks/error-page"
import { ListDetail, SAMPLE_ITEMS } from "@dobbykit/kit-ui/blocks/list-detail"
import { Onboarding } from "@dobbykit/kit-ui/blocks/onboarding"
import { Pricing } from "@dobbykit/kit-ui/blocks/pricing"
import { Settings } from "@dobbykit/kit-ui/blocks/settings"
import { Toaster } from "@dobbykit/kit-ui/components/toast"
import { answer, type Fixtures, QA_LOAD, QA_VARIANT } from "./shared"

const noop = () => {}
const ok = () => answer()
const state = QA_LOAD === "loading" || QA_LOAD === "error" ? QA_LOAD : "ready"
const frame = { state, onRetry: noop } as const
const empty = QA_VARIANT === "empty"

export const blocks = {
  "blocks/analytics-dashboard": () => (
    <AnalyticsDashboard {...frame} data={empty ? undefined : SAMPLE_DASHBOARD} />
  ),
  "blocks/auth-page": () => (
    <Auth
      {...frame}
      mode={QA_VARIANT === "sign-up" ? "sign-up" : undefined}
      step={QA_VARIANT === "verify" ? "verify" : undefined}
      to={QA_VARIANT === "verify" ? "asha@northwind.example" : undefined}
      providers={SAMPLE_PROVIDERS}
      onRequestCode={ok}
      onVerify={ok}
      onOAuth={noop}
      footer="By continuing you agree to the terms."
    />
  ),
  "blocks/checkout-summary": () => (
    <CheckoutSummary
      {...frame}
      items={empty ? [] : undefined}
      discount={500}
      tax={430}
      onPay={ok}
    />
  ),
  "blocks/empty-page": () => <EmptyPage {...frame} onAction={noop} />,
  "blocks/error-page": () => (
    <ErrorPage
      {...frame}
      code={QA_VARIANT === "500" ? 500 : 404}
      homeHref="#home"
      onTryAgain={noop}
    />
  ),
  "blocks/list-detail": () => (
    <ListDetail {...frame} items={empty ? [] : SAMPLE_ITEMS} pageSize={5} />
  ),
  "blocks/onboarding": () => <Onboarding {...frame} onNext={ok} onFinish={ok} onSkip={ok} />,
  "blocks/pricing": () => <Pricing {...frame} plans={empty ? [] : undefined} onSelect={ok} />,
  "blocks/settings": () => (
    <>
      <Settings {...frame} onSaveGeneral={ok} onSaveNotifications={ok} onDelete={ok} />
      <Toaster />
    </>
  ),
} satisfies Fixtures
