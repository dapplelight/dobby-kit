/**
 * Exact money parsing and live-editing draft formatting.
 *
 * Uses string/BigInt math throughout so fractional amounts like "19.99" or
 * "1,25,00,000.50" never suffer floating-point drift, incomplete editing drafts
 * ("", "-", "12.", "1,20,000.5") stay distinct from errors, and invalid input
 * or excess decimal precision is rejected explicitly (never silently coerced
 * to 0).
 */

export type MoneyParseError = "invalid-format" | "negative-not-allowed" | "too-many-decimals"

export type ParseMoneyOptions = {
  /** Locale used to detect grouping and decimal separators. Default `"en-IN"`. */
  locale?: string
  /** ISO 4217 code used to infer default fraction digits (2 for INR/USD, 0 for JPY, 3 for KWD). Default `"INR"`. */
  currency?: string
  /**
   * When `true`, `value` in a valid result is returned in minor units (paise/cents)
   * instead of major units. When a number, also sets the default minor-unit scale
   * (e.g. `2` for paise/cents, `3` for fils) if `maxFractionDigits` is omitted.
   * `minor` (exact `bigint`) is always present on valid results.
   */
  minorUnits?: boolean | number
  /** Whether leading `-` / `−` negative values are accepted. Default `true`. */
  allowNegative?: boolean
  /**
   * Maximum allowed fractional digits. Defaults to numeric `minorUnits` when
   * provided, otherwise the currency's standard fraction digits (2 for INR/USD).
   */
  maxFractionDigits?: number
}

export type ParseMoneyValid = {
  ok: true
  status: "valid"
  incomplete: false
  /** Exact canonical decimal string in major units (e.g. `"1200000.50"`, `"-12.5"`, `"0"`). */
  decimal: string
  /** Major-unit number by default, or minor-unit number when `options.minorUnits` is truthy. */
  value: number
  /** Exact minor-unit integer scaled by the resolved fraction digits (`120000050n`). */
  minor: bigint
  /** Resolved minor-unit scale used to compute `minor`. */
  fractionDigits: number
  negative: boolean
  reason: null
  error: null
}

export type ParseMoneyIncomplete = {
  ok: false
  status: "incomplete"
  incomplete: true
  /** Normalized partial draft (e.g. `""`, `"-"`, `"12."`, `"."`). */
  draft: string
  decimal: null
  value: null
  minor: null
  fractionDigits: number
  negative: boolean
  reason: null
  error: null
}

export type ParseMoneyInvalid = {
  ok: false
  status: "invalid"
  incomplete: false
  decimal: null
  value: null
  minor: null
  fractionDigits: number
  negative: boolean
  reason: MoneyParseError
  error: string
}

export type ParseMoneyResult = ParseMoneyValid | ParseMoneyIncomplete | ParseMoneyInvalid

export type FormatMoneyDraftOptions = {
  /** Locale for grouping style (`en-IN` -> 3,2,2; `en-US` -> 3,3,3) and decimal separator. Default `"en-IN"`. */
  locale?: string
  /** Optional ISO 4217 currency code to prefix (e.g. `"INR"` -> `"₹"`). Omit for bare numeric input drafts. */
  currency?: string
  /** Apply digit grouping while editing. Default `true`. */
  grouping?: boolean
}

type LocaleSeparators = {
  group: string
  decimal: string
  primaryGroup: number
  secondaryGroup: number
}

const SEPARATOR_CACHE = new Map<string, LocaleSeparators>()
const CURRENCY_DIGITS_CACHE = new Map<string, number>()
const CURRENCY_SYMBOL_CACHE = new Map<string, string>()

function getLocaleSeparators(locale: string): LocaleSeparators {
  const cached = SEPARATOR_CACHE.get(locale)
  if (cached) return cached

  const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(1234567.89)
  const group = parts.find((p) => p.type === "group")?.value ?? ","
  const decimal = parts.find((p) => p.type === "decimal")?.value ?? "."

  const intGroups = parts.filter((p) => p.type === "integer").map((p) => p.value.length)
  // For 1,234,567 (en-US): [1, 3, 3] -> primary 3, secondary 3.
  // For 12,34,567 (en-IN): [2, 2, 3] -> primary 3, secondary 2.
  const primaryGroup = intGroups.at(-1) ?? 3
  const secondaryGroup = intGroups.length >= 2 ? (intGroups.at(-2) ?? 3) : 3

  const sep: LocaleSeparators = { group, decimal, primaryGroup, secondaryGroup }
  SEPARATOR_CACHE.set(locale, sep)
  return sep
}

function getCurrencyFractionDigits(currency: string, locale: string): number {
  const key = `${locale}|${currency}`
  const cached = CURRENCY_DIGITS_CACHE.get(key)
  if (cached !== undefined) return cached
  const digits =
    new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  CURRENCY_DIGITS_CACHE.set(key, digits)
  return digits
}

/** Resolve the currency display symbol for a locale/currency pair (e.g. `"₹"`, `"$"`). */
export function getCurrencySymbol(currency = "INR", locale = "en-IN"): string {
  const key = `${locale}|${currency}`
  const cached = CURRENCY_SYMBOL_CACHE.get(key)
  if (cached !== undefined) return cached
  const symbol =
    new Intl.NumberFormat(locale, { style: "currency", currency })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? currency
  CURRENCY_SYMBOL_CACHE.set(key, symbol)
  return symbol
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// Common currency symbols & prefixes users paste from bank statements, SMS, or apps.
const COMMON_CURRENCY_PREFIX =
  /^(?:₹|Rs\.?|INR|\$|USD|€|EUR|£|GBP|¥|JPY|AED|SGD|CAD|AUD|CHF|KWD|BHD)(?=\s|$|[0-9.\-−+])/i

function stripLeadingCurrency(s: string, locale: string, currency?: string): string {
  let out = s.trim()
  if (currency) {
    const sym = getCurrencySymbol(currency, locale).trim()
    if (sym) {
      const symRe = new RegExp(`^${escapeRegExp(sym)}`, "i")
      if (symRe.test(out)) {
        return out.replace(symRe, "").trimStart()
      }
    }
    const codeRe = new RegExp(`^${escapeRegExp(currency)}(?=\\s|$|[0-9.\\-−+])`, "i")
    if (codeRe.test(out)) {
      return out.replace(codeRe, "").trimStart()
    }
  }
  if (COMMON_CURRENCY_PREFIX.test(out)) {
    out = out.replace(COMMON_CURRENCY_PREFIX, "").trimStart()
  }
  return out
}

function groupDigits(digits: string, sep: LocaleSeparators): string {
  if (digits.length <= sep.primaryGroup) return digits
  const tail = digits.slice(-sep.primaryGroup)
  let head = digits.slice(0, -sep.primaryGroup)
  const chunks: string[] = [tail]
  const step = Math.max(1, sep.secondaryGroup)
  while (head.length > step) {
    chunks.unshift(head.slice(-step))
    head = head.slice(0, -step)
  }
  if (head.length > 0) chunks.unshift(head)
  return chunks.join(sep.group)
}

function resolveFractionDigits(options: ParseMoneyOptions, locale: string): number {
  if (options.maxFractionDigits !== undefined) {
    return Math.max(0, Math.floor(options.maxFractionDigits))
  }
  if (typeof options.minorUnits === "number") {
    return Math.max(0, Math.floor(options.minorUnits))
  }
  return getCurrencyFractionDigits(options.currency ?? "INR", locale)
}

function extractSignAndBody(
  input: string,
  locale: string,
  currency?: string,
): { negative: boolean; hasSign: boolean; body: string; invalidSign: boolean } {
  let s = input.trim()
  // Normalize unicode minus (U+2212) and en-dash (U+2013) to ASCII hyphen.
  s = s.replace(/[\u2212\u2013]/g, "-")
  // Strip invisible/non-breaking spaces except when used as the locale's group separator.
  const sep = getLocaleSeparators(locale)
  const nbspIsGroup = sep.group === "\u00a0" || sep.group === "\u202f"
  if (!nbspIsGroup) {
    s = s.replace(/[\u00a0\u202f]/g, " ")
  }

  let negative = false
  let hasSign = false

  // Handle sign before currency: "-₹ 12,00,000" or "+₹500"
  if (s.startsWith("-") || s.startsWith("+")) {
    negative = s.startsWith("-")
    hasSign = true
    s = s.slice(1).trimStart()
    // Reject double signs like "--5" or "-+5"
    if (s.startsWith("-") || s.startsWith("+")) {
      return { negative, hasSign, body: s, invalidSign: true }
    }
  }

  s = stripLeadingCurrency(s, locale, currency)

  // Handle sign after currency: "₹-12,00,000" or "₹ -500"
  if (s.startsWith("-") || s.startsWith("+")) {
    if (hasSign) {
      return { negative, hasSign, body: s, invalidSign: true }
    }
    negative = s.startsWith("-")
    hasSign = true
    s = s.slice(1).trimStart()
    if (s.startsWith("-") || s.startsWith("+")) {
      return { negative, hasSign, body: s, invalidSign: true }
    }
  }

  return { negative, hasSign, body: s.trim(), invalidSign: false }
}

const DEFAULT_ERROR_MESSAGE: Record<MoneyParseError, string> = {
  "invalid-format": "Enter a valid amount",
  "negative-not-allowed": "Negative amounts are not allowed",
  "too-many-decimals": "Too many decimal places",
}

/**
 * Parse a user-entered or pasted money string into an exact decimal and
 * minor-unit `bigint`.
 *
 * - Strips currency symbols/prefixes and locale grouping separators.
 * - Preserves incomplete editing states (`""`, `"-"`, `"."`, `"12."`) as
 *   `status: "incomplete"` rather than failing or coercing to `0`.
 * - Explicitly rejects invalid characters, malformed separators, disallowed
 *   negatives, and excess fractional digits as `status: "invalid"`.
 */
export function parseMoney(input: string, options: ParseMoneyOptions = {}): ParseMoneyResult {
  const locale = options.locale ?? "en-IN"
  const currency = options.currency ?? "INR"
  const allowNegative = options.allowNegative ?? true
  const wantMinorValue = options.minorUnits !== undefined && options.minorUnits !== false
  const fractionDigits = resolveFractionDigits(options, locale)
  const sep = getLocaleSeparators(locale)

  const fail = (reason: MoneyParseError, negative = false): ParseMoneyInvalid => ({
    ok: false,
    status: "invalid",
    incomplete: false,
    decimal: null,
    value: null,
    minor: null,
    fractionDigits,
    negative,
    reason,
    error:
      reason === "too-many-decimals"
        ? fractionDigits === 0
          ? "Decimals are not allowed"
          : `Enter at most ${fractionDigits} decimal ${fractionDigits === 1 ? "place" : "places"}`
        : DEFAULT_ERROR_MESSAGE[reason],
  })

  if (typeof input !== "string") {
    return fail("invalid-format")
  }

  const { negative, body, invalidSign } = extractSignAndBody(input, locale, currency)
  if (invalidSign) return fail("invalid-format", negative)
  if (negative && !allowNegative) return fail("negative-not-allowed", true)

  // Empty or bare sign ("", "-", "+") -> incomplete draft
  if (body === "") {
    return {
      ok: false,
      status: "incomplete",
      incomplete: true,
      draft: negative ? "-" : "",
      decimal: null,
      value: null,
      minor: null,
      fractionDigits,
      negative,
      reason: null,
      error: null,
    }
  }

  // Split on locale decimal separator. Multiple decimal separators are invalid.
  const decimalParts = body.split(sep.decimal)
  if (decimalParts.length > 2) {
    return fail("invalid-format", negative)
  }

  const rawInt = decimalParts[0] ?? ""
  const hasDecimal = decimalParts.length === 2
  const rawFrac = hasDecimal ? (decimalParts[1] ?? "") : ""

  // Reject grouping separators or non-digits in fractional part.
  if (hasDecimal && rawFrac !== "" && !/^\d+$/.test(rawFrac)) {
    return fail("invalid-format", negative)
  }

  // Validate integer part: allow digits and non-consecutive, non-edge grouping separators.
  // Reject leading/trailing/consecutive group separators or stray characters.
  const groupRe = new RegExp(escapeRegExp(sep.group), "g")
  const doubleGroupRe = new RegExp(`${escapeRegExp(sep.group)}{2,}`)
  if (rawInt !== "") {
    if (rawInt.startsWith(sep.group) || rawInt.endsWith(sep.group) || doubleGroupRe.test(rawInt)) {
      return fail("invalid-format", negative)
    }
    const strippedInt = rawInt.replace(groupRe, "")
    if (!/^\d+$/.test(strippedInt)) {
      return fail("invalid-format", negative)
    }
  } else if (!hasDecimal) {
    return fail("invalid-format", negative)
  }

  const intDigits = rawInt.replace(groupRe, "")

  // Reject decimal point or extra fractional digits beyond maxFractionDigits.
  if (hasDecimal && fractionDigits === 0) {
    return fail("too-many-decimals", negative)
  }
  if (rawFrac.length > fractionDigits) {
    return fail("too-many-decimals", negative)
  }

  // Incomplete trailing decimal ("12.", "-12.", ".", "-.")
  if (hasDecimal && rawFrac === "") {
    return {
      ok: false,
      status: "incomplete",
      incomplete: true,
      draft: `${negative ? "-" : ""}${intDigits}${sep.decimal}`,
      decimal: null,
      value: null,
      minor: null,
      fractionDigits,
      negative,
      reason: null,
      error: null,
    }
  }

  // Must have at least one digit overall (handles anything unexpected)
  if (intDigits === "" && rawFrac === "") {
    return fail("invalid-format", negative)
  }

  // Normalize leading zeros in integer part while keeping "0" for zero.
  const normalizedInt = (intDigits || "0").replace(/^0+(?=\d)/, "")
  const paddedFrac = rawFrac.padEnd(fractionDigits, "0")
  const minorAbs = BigInt(`${normalizedInt}${paddedFrac}`)
  const isZero = minorAbs === 0n
  const effectiveNegative = negative && !isZero
  const minor = effectiveNegative ? -minorAbs : minorAbs

  const unsignedDecimal = hasDecimal ? `${normalizedInt}.${rawFrac}` : normalizedInt
  const decimal = effectiveNegative ? `-${unsignedDecimal}` : unsignedDecimal
  const value = wantMinorValue ? Number(minor) : Number(decimal)

  if (!Number.isFinite(value)) {
    return fail("invalid-format", negative)
  }

  return {
    ok: true,
    status: "valid",
    incomplete: false,
    decimal,
    value,
    minor,
    fractionDigits,
    negative: effectiveNegative,
    reason: null,
    error: null,
  }
}

/**
 * Format a raw user-editing draft with live locale grouping (`en-IN` lakh/crore
 * grouping by default) without stripping trailing decimals (`"12."`) or
 * trailing fractional zeros (`"12.0"`, `"12.50"`), and without coercing invalid
 * garbage to `"0"`.
 */
export function formatMoneyDraft(raw: string, options: FormatMoneyDraftOptions = {}): string {
  if (raw === "") return ""

  const locale = options.locale ?? "en-IN"
  const grouping = options.grouping ?? true
  const currency = options.currency
  const sep = getLocaleSeparators(locale)

  const { negative, body, invalidSign } = extractSignAndBody(raw, locale, currency)
  if (invalidSign) return raw

  const sign = negative ? "-" : ""
  if (body === "") return sign

  const decimalParts = body.split(sep.decimal)
  if (decimalParts.length > 2) return raw

  const rawInt = decimalParts[0] ?? ""
  const hasDecimal = decimalParts.length === 2
  const rawFrac = hasDecimal ? (decimalParts[1] ?? "") : ""

  if (hasDecimal && rawFrac !== "" && !/^\d+$/.test(rawFrac)) {
    return raw
  }

  const groupRe = new RegExp(escapeRegExp(sep.group), "g")
  const strippedInt = rawInt.replace(groupRe, "")
  if (strippedInt !== "" && !/^\d+$/.test(strippedInt)) {
    return raw
  }

  // Preserve leading zeros only if user explicitly typed "0" (or "0.x"); otherwise group cleanly.
  const groupedInt =
    grouping && strippedInt.length > sep.primaryGroup ? groupDigits(strippedInt, sep) : strippedInt

  const currencyPrefix = currency ? getCurrencySymbol(currency, locale) : ""
  const numPart = hasDecimal ? `${groupedInt}${sep.decimal}${rawFrac}` : groupedInt

  return `${sign}${currencyPrefix}${numPart}`
}
