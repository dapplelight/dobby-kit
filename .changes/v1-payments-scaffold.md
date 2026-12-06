### create-dobby-kit: wire real payment checkout and schedule webhook inbox retries

- `POST /api/billing/checkout` in the `payments` part now calls `payments.checkout(...)` and returns the gateway checkout session when `BILLING` is `razorpay` or `stripe` (while keeping `BILLING=fake` and free plans switching immediately), exempts `/api/webhooks/*` from CSRF, and wires `subjectOf` for Razorpay and Stripe subscription webhooks (#3117).
- `api/server.ts` now schedules `startPaymentInbox(services.payments)` to run `payments.processInbox()` on startup and every minute so pending or failed webhook inbox events are retried automatically (#3134).
