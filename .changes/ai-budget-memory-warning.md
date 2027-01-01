### ai: warn when the budget ledger has no store in production

- `createBudgetLedger` now logs one `console.warn` per process when it is created without a `store` and `NODE_ENV` is `production`: the default in-memory store resets the spending limit on every restart. Pass `kvBudgetStore` or `durableObjectBudgetStore` to silence it.
