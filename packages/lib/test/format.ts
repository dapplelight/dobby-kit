import {
  createCompactCurrencyFormatter,
  createCurrencyFormatter,
  createDateFormatter,
  createDateShortFormatter,
  createDateTimeFormatter,
  createRelativeTimeFormatter,
  formatMoneyDraft,
  formatPercent,
  parseMoney,
} from "../src/format"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const inr = createCurrencyFormatter("INR", "en-IN")
ok("INR whole units", inr(1234).replace(/ /g, " ").includes("1,234"))
ok("INR precise has decimals", inr(1234.5, true).includes(".50"))
ok("accepts string amounts", inr("1234") === inr(1234))
ok("non-finite falls back to zero", inr(Number.NaN).includes("0"))
ok("API decimal string is exact", inr("1234.5", true).includes("1,234.50"))
ok("comma string is junk, not 1", inr("1,234.50") === inr(0))
ok("trailing junk is junk, not the prefix", inr("12abc") === inr(0))

const usd = createCurrencyFormatter("USD", "en-US")
ok("USD formats with $", usd(1234).includes("$"))
ok("currency actually switches", usd(1) !== inr(1))

// Indian lakh/crore — Intl compact gives "1.2M" for 12 lakh, which is wrong here
const cInr = createCompactCurrencyFormatter("INR", "en-IN")
ok("12 lakh -> L", cInr(1_200_000).includes("12L"), cInr(1_200_000))
ok("3.5 crore -> Cr", cInr(35_000_000).includes("3.5Cr"), cInr(35_000_000))
ok("negative keeps sign", cInr(-1_200_000).startsWith("-"), cInr(-1_200_000))
ok("below a lakh is not compacted", !cInr(5000).includes("L"), cInr(5000))
ok("trims trailing zeros", cInr(10_000_000) === "₹1Cr", cInr(10_000_000))

// 0 decimals: trim must not eat the zeros of a whole number, and rounding must roll over tiers
const c0 = createCompactCurrencyFormatter("INR", "en-IN", 0)
ok("0 decimals: 10 lakh stays 10L", c0(1_000_000) === "₹10L", c0(1_000_000))
ok("0 decimals: 10 crore stays 10Cr", c0(100_000_000) === "₹10Cr", c0(100_000_000))
ok("0 decimals: 99.96 lakh rolls to 1Cr", c0(9_996_000) === "₹1Cr", c0(9_996_000))
ok("0 decimals: 99,999.6 rolls to 1L", c0(99_999.6) === "₹1L", c0(99_999.6))
ok("0 decimals: 99,999 stays whole", !c0(99_999).includes("L"), c0(99_999))
ok("1 decimal: 99.9996 lakh rolls to 1Cr", cInr(9_999_960) === "₹1Cr", cInr(9_999_960))

const cUsd = createCompactCurrencyFormatter("USD", "en-US")
ok("non-Indian locale uses Intl compact", /K|M/.test(cUsd(1_200_000)), cUsd(1_200_000))
ok("USD does NOT get lakh/crore", !cUsd(1_200_000).includes("L"), cUsd(1_200_000))

// Odia and Assamese use lakh/crore too
for (const loc of ["or-IN", "as-IN", "hi-IN", "bn-IN"]) {
  const c = createCompactCurrencyFormatter("INR", loc)(1_200_000)
  ok(`${loc} gets lakh/crore`, c.endsWith("12L"), c)
}
ok(
  "a locale that merely starts with the letters is not lakh/crore",
  !createCompactCurrencyFormatter("EUR", "ast")(1_200_000).endsWith("L"),
)

// Each currency's own fraction digits
ok(
  "JPY precise has 0 decimals",
  createCurrencyFormatter("JPY", "en-US")(1234.5, true) === "¥1,235",
  createCurrencyFormatter("JPY", "en-US")(1234.5, true),
)
ok(
  "KWD precise has 3 decimals",
  createCurrencyFormatter("KWD", "en-US")(1.2345, true).endsWith("1.235"),
  createCurrencyFormatter("KWD", "en-US")(1.2345, true),
)
ok(
  "BHD precise has 3 decimals",
  createCurrencyFormatter("BHD", "en-US")(2, true).endsWith("2.000"),
  createCurrencyFormatter("BHD", "en-US")(2, true),
)
ok("USD precise still has 2 decimals", usd(1.5, true).endsWith("1.50"), usd(1.5, true))

// Minor units and bigint
const usdMinor = createCurrencyFormatter("USD", "en-US", { minorUnits: true })
ok("minor units: 12345 cents", usdMinor(12345, true) === "$123.45", usdMinor(12345, true))
ok("minor units: string input", usdMinor("12345", true) === "$123.45")
ok("minor units: negative", usdMinor(-5, true) === "-$0.05", usdMinor(-5, true))
ok(
  "minor units: JPY has no minor unit",
  createCurrencyFormatter("JPY", "en-US", { minorUnits: true })(1234) === "¥1,234",
)
ok(
  "minor units: KWD 1234 fils",
  createCurrencyFormatter("KWD", "en-US", { minorUnits: true })(1234, true).endsWith("1.234"),
)
ok("bigint major units", usd(12n, true) === "$12.00", usd(12n, true))
ok(
  "bigint minor units beyond 2^53 stay exact",
  usdMinor(900719925474099312345n, true) === "$9,007,199,254,740,993,123.45",
  usdMinor(900719925474099312345n, true),
)
ok("bigint minor negative", usdMinor(-5n, true) === "-$0.05", usdMinor(-5n, true))
ok(
  "compact takes minor units",
  createCompactCurrencyFormatter("INR", "en-IN", 1, { minorUnits: true })(120_000_000n) === "₹12L",
)
ok("compact takes bigint", cInr(35_000_000n) === "₹3.5Cr", cInr(35_000_000n))
ok("percent takes bigint", formatPercent(5n) === "+5.0%")

ok("percent signs positive", formatPercent(4.25) === "+4.3%") // rounds
ok("percent signs negative", formatPercent(-2) === "-2.0%")
ok("percent handles junk", formatPercent("abc") === "0%")
ok("percent comma string is junk, not 1", formatPercent("1,234") === "0%")

const df = createDateFormatter("en-IN")
ok("formats a date", df("2026-03-15").includes("2026"))
ok("invalid date -> empty", df("nonsense") === "")
ok("short format omits year", !createDateShortFormatter("en-IN")("2026-03-15").includes("2026"))

// timeZone: the same instant, shown in the zone asked for
const instant = "2026-03-15T20:00:00Z" // 01:30 on 16 Mar in Kolkata, 16:00 on 15 Mar in New York
ok(
  "timeZone shifts the day (Kolkata)",
  createDateFormatter("en-US", { timeZone: "Asia/Kolkata" })(instant) === "Mar 16, 2026",
  createDateFormatter("en-US", { timeZone: "Asia/Kolkata" })(instant),
)
ok(
  "timeZone shifts the day (New York)",
  createDateFormatter("en-US", { timeZone: "America/New_York" })(instant) === "Mar 15, 2026",
)
ok(
  "timeZone on the short formatter",
  createDateShortFormatter("en-US", { timeZone: "Asia/Kolkata" })(instant) === "Mar 16",
)
const dtKolkata = createDateTimeFormatter("en-US", { timeZone: "Asia/Kolkata" })(instant)
ok("timeZone on the date-time formatter", /1:30\sAM/.test(dtKolkata), dtKolkata)
ok(
  "date-only string is not shifted by timeZone",
  ["Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC"].every(
    (timeZone) => createDateFormatter("en-US", { timeZone })("2026-03-15") === "Mar 15, 2026",
  ),
)
ok(
  "timeZone with an invalid date -> empty",
  createDateFormatter("en-US", { timeZone: "Asia/Kolkata" })("nonsense") === "",
)

const rel = createRelativeTimeFormatter("en-US")
const now = new Date("2026-03-15T12:00:00Z")
ok(
  "past day",
  rel("2026-03-12T12:00:00Z", now).includes("3 days ago"),
  rel("2026-03-12T12:00:00Z", now),
)
ok(
  "future hours",
  rel("2026-03-15T15:00:00Z", now).includes("3 hours"),
  rel("2026-03-15T15:00:00Z", now),
)
ok("relative invalid -> empty", rel("junk", now) === "")

// Hermes on Android has no Intl.RelativeTimeFormat: creating one must not throw.
{
  const real = Intl.RelativeTimeFormat
  delete (Intl as any).RelativeTimeFormat
  try {
    const plain = createRelativeTimeFormatter("en-US")
    ok("no Intl.RelativeTimeFormat: past", plain("2026-03-12T12:00:00Z", now) === "3 days ago")
    ok("no Intl.RelativeTimeFormat: future", plain("2026-03-15T15:00:00Z", now) === "in 3 hours")
    ok("no Intl.RelativeTimeFormat: one", plain("2026-03-14T12:00:00Z", now) === "1 day ago")
    ok("no Intl.RelativeTimeFormat: now", plain(now, now) === "now")
  } finally {
    ;(Intl as any).RelativeTimeFormat = real
  }
}

// --- parseMoney & formatMoneyDraft ---
{
  // Indian grouping tiers: ₹0, ₹99,999, ₹12,00,000, ₹1,25,00,000
  const z = parseMoney("₹0")
  ok("parseMoney ₹0", z.ok && z.decimal === "0" && z.minor === 0n && z.value === 0)

  const k99 = parseMoney("₹99,999")
  ok("parseMoney ₹99,999", k99.ok && k99.decimal === "99999" && k99.minor === 9_999_900n)

  const l12 = parseMoney("₹12,00,000")
  ok("parseMoney ₹12,00,000", l12.ok && l12.decimal === "1200000" && l12.minor === 120_000_000n)

  const cr125 = parseMoney("₹1,25,00,000")
  ok(
    "parseMoney ₹1,25,00,000",
    cr125.ok && cr125.decimal === "12500000" && cr125.minor === 1_250_000_000n,
  )

  // Pasted currency string with spaces and decimals
  const pasted = parseMoney("₹ 12,00,000.50")
  ok(
    "parseMoney pasted ₹ 12,00,000.50",
    pasted.ok &&
      pasted.decimal === "1200000.50" &&
      pasted.value === 1200000.5 &&
      pasted.minor === 120_000_050n,
  )
  const pastedMinor = parseMoney("₹ 12,00,000.50", { minorUnits: true })
  ok(
    "parseMoney minorUnits returns minor value",
    pastedMinor.ok && pastedMinor.value === 120_000_050 && pastedMinor.minor === 120_000_050n,
  )
  const rsPrefix = parseMoney("Rs. 1,25,000.25")
  ok("parseMoney strips Rs. prefix", rsPrefix.ok && rsPrefix.minor === 12_500_025n)

  // Exact minor-unit math without float drift (19.99 * 100 in float is 1998.9999999999998)
  const exactFloatTrap = parseMoney("19.99", { minorUnits: true })
  ok("parseMoney avoids float drift on 19.99", exactFloatTrap.ok && exactFloatTrap.minor === 1999n)

  // Negative values (ASCII minus, unicode minus, sign before or after symbol)
  const neg1 = parseMoney("-₹12,00,000.50")
  ok("parseMoney -₹12,00,000.50", neg1.ok && neg1.negative && neg1.minor === -120_000_050n)
  const neg2 = parseMoney("₹ -99,999")
  ok("parseMoney ₹ -99,999", neg2.ok && neg2.negative && neg2.minor === -9_999_900n)
  const neg3 = parseMoney("−1,25,00,000")
  ok("parseMoney unicode minus", neg3.ok && neg3.negative && neg3.minor === -1_250_000_000n)
  const negZero = parseMoney("-0.00")
  ok(
    "parseMoney -0.00 normalizes to non-negative zero",
    negZero.ok && !negZero.negative && negZero.minor === 0n,
  )

  // Disallowed negatives
  const noNeg = parseMoney("-500", { allowNegative: false })
  ok(
    "parseMoney rejects negative when allowNegative=false",
    !noNeg.ok && !noNeg.incomplete && noNeg.reason === "negative-not-allowed",
  )
  const noNegDraft = parseMoney("-", { allowNegative: false })
  ok(
    "parseMoney rejects bare minus when allowNegative=false",
    !noNegDraft.ok && !noNegDraft.incomplete && noNegDraft.reason === "negative-not-allowed",
  )

  // Incomplete editing drafts (NOT errors, NOT coerced to 0)
  for (const [label, sample, expectedDraft] of [
    ["empty", "", ""],
    ["bare minus", "-", "-"],
    ["trailing decimal", "12.", "12."],
    ["negative trailing decimal", "-12.", "-12."],
    ["leading decimal only", ".", "."],
  ] as const) {
    const r = parseMoney(sample)
    ok(
      `parseMoney incomplete: ${label}`,
      !r.ok &&
        r.status === "incomplete" &&
        r.incomplete &&
        r.minor === null &&
        r.draft === expectedDraft,
      JSON.stringify(r),
    )
  }

  // Partial fractional digit is valid and preserves exactness
  const half = parseMoney("1,20,000.5")
  ok("parseMoney 1,20,000.5", half.ok && half.decimal === "120000.5" && half.minor === 12_000_050n)

  // Precision rejection (NEVER silently rounds or truncates)
  const tooMany = parseMoney("12.345")
  ok(
    "parseMoney rejects >2 decimals for INR",
    !tooMany.ok && !tooMany.incomplete && tooMany.reason === "too-many-decimals",
  )
  const allow3 = parseMoney("12.345", { maxFractionDigits: 3 })
  ok("parseMoney respects maxFractionDigits=3", allow3.ok && allow3.minor === 12345n)
  const noDec = parseMoney("12.5", { maxFractionDigits: 0 })
  ok(
    "parseMoney rejects decimals when maxFractionDigits=0",
    !noDec.ok && !noDec.incomplete && noDec.reason === "too-many-decimals",
  )
  const noDecTrailing = parseMoney("12.", { maxFractionDigits: 0 })
  ok(
    "parseMoney rejects trailing decimal when maxFractionDigits=0",
    !noDecTrailing.ok && !noDecTrailing.incomplete && noDecTrailing.reason === "too-many-decimals",
  )

  // Garbage rejection (NEVER silently converts to 0)
  for (const bad of ["abc", "12abc", "12.3.4", "12,,000", ",100", "100,", "--5", "12.3,4"]) {
    const r = parseMoney(bad)
    ok(
      `parseMoney rejects garbage "${bad}"`,
      !r.ok && r.status === "invalid" && r.reason === "invalid-format" && r.value === null,
      JSON.stringify(r),
    )
  }

  // formatMoneyDraft: Indian & standard grouping while preserving incomplete states
  ok("formatMoneyDraft empty", formatMoneyDraft("") === "")
  ok("formatMoneyDraft minus", formatMoneyDraft("-") === "-")
  ok("formatMoneyDraft ₹0", formatMoneyDraft("0", { currency: "INR" }) === "₹0")
  ok("formatMoneyDraft ₹99,999", formatMoneyDraft("99999", { currency: "INR" }) === "₹99,999")
  ok(
    "formatMoneyDraft ₹12,00,000",
    formatMoneyDraft("1200000", { currency: "INR" }) === "₹12,00,000",
  )
  ok(
    "formatMoneyDraft ₹1,25,00,000",
    formatMoneyDraft("12500000", { currency: "INR" }) === "₹1,25,00,000",
  )
  ok(
    "formatMoneyDraft negative with currency",
    formatMoneyDraft("-12500000", { currency: "INR" }) === "-₹1,25,00,000",
  )
  ok("formatMoneyDraft preserves trailing decimal", formatMoneyDraft("12.") === "12.")
  ok(
    "formatMoneyDraft groups before trailing decimal",
    formatMoneyDraft("1200000.") === "12,00,000.",
  )
  ok("formatMoneyDraft preserves trailing zero", formatMoneyDraft("12.0") === "12.0")
  ok("formatMoneyDraft preserves two trailing zeros", formatMoneyDraft("12.00") === "12.00")
  ok(
    "formatMoneyDraft preserves single decimal digit",
    formatMoneyDraft("1,20,000.5") === "1,20,000.5",
  )
  ok(
    "formatMoneyDraft pasted ₹ 12,00,000.50",
    formatMoneyDraft("₹ 12,00,000.50") === "12,00,000.50",
  )
  ok(
    "formatMoneyDraft standard en-US grouping",
    formatMoneyDraft("12500000.50", { locale: "en-US" }) === "12,500,000.50",
  )
  ok(
    "formatMoneyDraft grouping=false",
    formatMoneyDraft("12,50,000.50", { grouping: false }) === "1250000.50",
  )
  ok("formatMoneyDraft leaves invalid garbage intact", formatMoneyDraft("abc") === "abc")
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
