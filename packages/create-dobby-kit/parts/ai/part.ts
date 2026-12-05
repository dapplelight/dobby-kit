import type { Part } from "../../src/compose.js"

export default {
  description: "AI spend caps per user and app, and a sample /api/ai route on kit-ai",
  needs: ["auth"],
  apiOnly: true,
  // kit-ai's main entry needs kit-lib (its error type) as a peer.
  api: { deps: { "@dobbykit/kit-ai": "^0.6.6", "@dobbykit/kit-lib": "^0.4.0" } },
  env: () => [
    "# AI spend caps in cost units (1000000 = one US dollar); a cap stored in ai_spend_caps wins.",
    "AI_CAP_USER_DAY=200000",
    "AI_CAP_GLOBAL_MONTH=50000000",
  ],
  // usage_counters is payments' table too: it stays when either part is chosen.
  tables: ["usage_counters", "ai_spend_caps"],
} satisfies Part
