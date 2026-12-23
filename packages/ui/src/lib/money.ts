/**
 * Self-contained money parsing and live-draft formatting helpers for `@dobbykit/ui`.
 * Mirrors `@dobbykit/lib/format` (`parseMoney`, `formatMoneyDraft`, `getCurrencySymbol`)
 * so UI components need no cross-package dependency on `@dobbykit/lib`.
 */

export type MoneyParseError = "invalid-format" | "negative-not-allowed" | "too-many-decimals"

export type ParseMoneyOptions = {
  locale?: string
  currency?: string
  minorUnits?: boolean | number
  allowNegative?: boolean
  maxFractionDigits?: number
}

export type ParseMoneyValid = {
  ok: true
  status: "valid"
  incomplete: false
  decimal: string
  value: number
  minor: bigint
  fractionDigits: number
  negative: boolean
  reason: null
  error: null
}

export type ParseMoneyIncomplete = {
  ok: false
  status: "incomplete"
  incomplete: true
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
  locale?: string
  currency?: string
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
  const primaryGroup = intGroups.at(-1) ?? 3
  const secondaryGroup = intGroups.length >= 2 ? (intGroups.at(-2) ?? 3) : 3
  const sep: LocaleSeparators = { group, decimal, primaryGroup, secondaryGroup }
  SEPARATOR_CACHE.set(locale, sep)
  return sep
}

export function getCurrencyFractionDigits(currency = "INR", locale = "en-IN"): number {
  const key = `${locale}|${currency}`
  const cached = CURRENCY_DIGITS_CACHE.get(key)
  if (cached !== undefined) return cached
  const digits =
    new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  CURRENCY_DIGITS_CACHE.set(key, digits)
  return digits
}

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

const COMMON_CURRENCY_PREFIX =
  /^(?:₹|Rs\.?|INR|\$|USD|€|EUR|£|GBP|¥|JPY|AED|SGD|CAD|AUD|CHF|KWD|BHD)(?=\s|$|[0-9.\-−+])/i

function stripLeadingCurrency(s: string, locale: string, currency?: string): string {
  let out = s.trim()
  if (currency) {
    const sym = getCurrencySymbol(currency, locale).trim()
    if (sym) {
      const symRe = new RegExp(`^${escapeRegExp(sym)}`, "i")
      if (symRe.test(out)) return out.replace(symRe, "").trimStart()
    }
    const codeRe = new RegExp(`^${escapeRegExp(currency)}(?=\\s|$|[0-9.\\-−+])`, "i")
    if (codeRe.test(out)) return out.replace(codeRe, "").trimStart()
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
  let s = input.trim().replace(/[\u2212\u2013]/g, "-")
  const sep = getLocaleSeparators(locale)
  const nbspIsGroup = sep.group === "\u00a0" || sep.group === "\u202f"
  if (!nbspIsGroup) {
    s = s.replace(/[\u00a0\u202f]/g, " ")
  }

  let negative = false
  let hasSign = false

  if (s.startsWith("-") || s.startsWith("+")) {
    negative = s.startsWith("-")
    hasSign = true
    s = s.slice(1).trimStart()
    if (s.startsWith("-") || s.startsWith("+")) {
      return { negative, hasSign, body: s, invalidSign: true }
    }
  }

  s = stripLeadingCurrency(s, locale, currency)

  if (s.startsWith("-") || s.startsWith("+")) {
    if (hasSign) return { negative, hasSign, body: s, invalidSign: true }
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

  if (typeof input !== "string") return fail("invalid-format")

  const { negative, body, invalidSign } = extractSignAndBody(input, locale, currency)
  if (invalidSign) return fail("invalid-format", negative)
  if (negative && !allowNegative) return fail("negative-not-allowed", true)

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

  const decimalParts = body.split(sep.decimal)
  if (decimalParts.length > 2) return fail("invalid-format", negative)

  const rawInt = decimalParts[0] ?? ""
  const hasDecimal = decimalParts.length === 2
  const rawFrac = hasDecimal ? (decimalParts[1] ?? "") : ""

  if (hasDecimal && rawFrac !== "" && !/^\d+$/.test(rawFrac)) {
    return fail("invalid-format", negative)
  }

  const groupRe = new RegExp(escapeRegExp(sep.group), "g")
  const doubleGroupRe = new RegExp(`${escapeRegExp(sep.group)}{2,}`)
  if (rawInt !== "") {
    if (rawInt.startsWith(sep.group) || rawInt.endsWith(sep.group) || doubleGroupRe.test(rawInt)) {
      return fail("invalid-format", negative)
    }
    const strippedInt = rawInt.replace(groupRe, "")
    if (!/^\d+$/.test(strippedInt)) return fail("invalid-format", negative)
  } else if (!hasDecimal) {
    return fail("invalid-format", negative)
  }

  const intDigits = rawInt.replace(groupRe, "")

  if (hasDecimal && fractionDigits === 0) return fail("too-many-decimals", negative)
  if (rawFrac.length > fractionDigits) return fail("too-many-decimals", negative)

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

  if (intDigits === "" && rawFrac === "") return fail("invalid-format", negative)

  const normalizedInt = (intDigits || "0").replace(/^0+(?=\d)/, "")
  const paddedFrac = rawFrac.padEnd(fractionDigits, "0")
  const minorAbs = BigInt(`${normalizedInt}${paddedFrac}`)
  const isZero = minorAbs === 0n
  const effectiveNegative = negative && !isZero
  const minor = effectiveNegative ? -minorAbs : minorAbs

  const unsignedDecimal = hasDecimal ? `${normalizedInt}.${rawFrac}` : normalizedInt
  const decimal = effectiveNegative ? `-${unsignedDecimal}` : unsignedDecimal
  const value = wantMinorValue ? Number(minor) : Number(decimal)

  if (!Number.isFinite(value)) return fail("invalid-format", negative)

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

  if (hasDecimal && rawFrac !== "" && !/^\d+$/.test(rawFrac)) return raw

  const groupRe = new RegExp(escapeRegExp(sep.group), "g")
  const strippedInt = rawInt.replace(groupRe, "")
  if (strippedInt !== "" && !/^\d+$/.test(strippedInt)) return raw

  const groupedInt =
    grouping && strippedInt.length > sep.primaryGroup ? groupDigits(strippedInt, sep) : strippedInt

  const currencyPrefix = currency ? getCurrencySymbol(currency, locale) : ""
  const numPart = hasDecimal ? `${groupedInt}${sep.decimal}${rawFrac}` : groupedInt

  return `${sign}${currencyPrefix}${numPart}`
}

/** Convert a minor-unit bigint/number to a formatted editing draft without currency symbol. */
export function minorUnitsToDraft(
  value: bigint | number | null | undefined,
  {
    locale = "en-IN",
    fractionDigits = 2,
    grouping = true,
  }: { locale?: string; fractionDigits?: number; grouping?: boolean } = {},
): string {
  if (value === null || value === undefined) return ""
  const bi = typeof value === "bigint" ? value : BigInt(Math.round(value))
  const neg = bi < 0n
  const abs = neg ? -bi : bi
  const sep = getLocaleSeparators(locale)
  let raw: string
  if (fractionDigits === 0) {
    raw = `${neg ? "-" : ""}${abs.toString()}`
  } else {
    const s = abs.toString().padStart(fractionDigits + 1, "0")
    const intPart = s.slice(0, -fractionDigits)
    const fracPart = s.slice(-fractionDigits)
    raw =
      fracPart === "0".repeat(fractionDigits)
        ? `${neg ? "-" : ""}${intPart}`
        : `${neg ? "-" : ""}${intPart}${sep.decimal}${fracPart}`
  }
  return formatMoneyDraft(raw, { locale, grouping })
}
