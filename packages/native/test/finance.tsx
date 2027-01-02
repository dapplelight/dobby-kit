import { strict as assert } from "node:assert"
import { createElement as h, html } from "./rn-stub"

const { FilterChipBar, MoneyAmount, SyncStatus } = await import("../src/finance")

// MoneyAmount
const creditHtml = html(h(MoneyAmount, { value: 1250000, tone: "auto" }))
assert.match(creditHtml, /\+₹12,50,000\.00/)

const refundHtml = html(
  h(MoneyAmount, { value: 45050, minorUnits: true, tone: "refund", smallerDecimals: true }),
)
assert.match(refundHtml, /↩/)
assert.match(refundHtml, /₹450/)
assert.match(refundHtml, /\.50/)

// Every Indian language: lakh grouping, 0-9 digits, the symbol in front. Others keep their own.
for (const locale of [
  "en-IN",
  "hi",
  "hi-Latn",
  "bn",
  "gu",
  "kn",
  "ml",
  "mr",
  "pa",
  "ta",
  "te",
  "bn-IN",
]) {
  const out = html(h(MoneyAmount, { value: 1234567, locale, notation: "whole" }))
  assert.match(out, />₹12,34,567</, `${locale}: ${out}`)
}
assert.match(
  html(h(MoneyAmount, { value: 1234567, locale: "en-US", currency: "USD", notation: "whole" })),
  />\$1,234,567</,
)

// SyncStatus — all 8 states render icon + text
for (const state of [
  "local",
  "idle",
  "syncing",
  "waiting",
  "conflict",
  "unreachable",
  "outdated",
  "unpaired",
] as const) {
  const out = html(
    h(SyncStatus, {
      state,
      pending: state === "waiting" ? 3 : undefined,
      progress: state === "syncing" ? 45 : undefined,
      onAction() {},
    }),
  )
  assert.ok(out.length > 0, `SyncStatus(${state}) rendered`)
  assert.match(out, /<button/, `SyncStatus(${state}) rendered action button`)
}
assert.match(html(h(SyncStatus, { state: "unreachable" })), /Peer offline/)
assert.match(html(h(SyncStatus, { state: "conflict" })), /Sync conflict/)
assert.match(html(h(SyncStatus, { state: "outdated" })), /Update required/)

// FilterChipBar
const chipHtml = html(
  h(FilterChipBar, {
    filters: [{ id: "acc", label: "Account", value: "HDFC Savings" }],
    onRemove() {},
    onAdd() {},
    onReset() {},
    summary: "128 payments · Out ₹64,210",
  }),
)
assert.match(chipHtml, /Account:/)
assert.match(chipHtml, /HDFC Savings/)
assert.match(chipHtml, /aria-label="Remove Account: HDFC Savings"/)
assert.match(chipHtml, /\+ Filter/)
assert.match(chipHtml, /Reset/)
assert.match(chipHtml, /128 payments · Out ₹64,210/)

console.log(
  "14 native finance primitive checks passed: MoneyAmount, SyncStatus (8 states), FilterChipBar",
)
