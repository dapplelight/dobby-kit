### cli: the payments module retries failed webhooks

- `add payments` now sets `paymentsCron` as the Worker's `scheduled` handler and adds a one-minute cron trigger to `wrangler.jsonc`. Before, a webhook that failed to apply was never retried.
- If you already added `payments`, run `dobby-kit upgrade` to get the handler and the trigger, then deploy. Lines it cannot place are printed for you to add by hand.
