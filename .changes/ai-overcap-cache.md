### signet-ai: a call over its `maxCostUsd` cap is cached before it is refused

- `extract` still throws `BUDGET_EXCEEDED` when a call's real cost passes `budget.maxCostUsd`, but a valid answer is now cached first. Before, the call was paid for and the answer thrown away, so every retry paid again. The repeat is served from the cache (it is a hit, costing 0), including for a caller whose cap is the same. No migration; callers that catch `BUDGET_EXCEEDED` see no change.
