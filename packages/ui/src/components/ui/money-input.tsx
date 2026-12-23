"use client"

// Web money input composing `parseMoney` and `formatMoneyDraft`:
// currency prefix, `tabular-nums`, live Indian/locale grouping, paste
// normalization, explicit validation error messages, and minor-unit commit.
import type * as React from "react"
import { useEffect, useId, useRef, useState } from "react"
import {
  formatMoneyDraft,
  getCurrencyFractionDigits,
  getCurrencySymbol,
  type MoneyParseError,
  minorUnitsToDraft,
  parseMoney,
} from "../../lib/money.js"
import { cn } from "../../lib/utils.js"

interface MoneyInputProps
  extends Omit<
    React.ComponentProps<"input">,
    "value" | "defaultValue" | "onChange" | "type" | "inputMode" | "size"
  > {
  /** Controlled value in minor units (e.g. paise/cents as `bigint` or integer `number`), or `null` when empty. */
  value?: bigint | number | null
  /** Initial minor-unit value for uncontrolled usage. */
  defaultValue?: bigint | number | null
  /** ISO 4217 currency code. Default `"INR"`. */
  currency?: string
  /** Locale for grouping and decimal separator. Default `"en-IN"`. */
  locale?: string
  /** Override the visible currency prefix (defaults to resolved symbol, e.g. `"₹"`). */
  currencySymbol?: string
  /** Allow negative amounts. Default `true`. */
  allowNegative?: boolean
  /** Maximum fractional digits allowed (defaults to the currency's fraction digits). */
  maxFractionDigits?: number
  /** Apply live digit grouping while typing. Default `true`. */
  grouping?: boolean
  /** Fires on every edit with parsed minor-unit `bigint` (or `null` if incomplete/invalid) and the display draft. */
  onValueChange?: (minorUnits: bigint | null, draft: string) => void
  /** Fires on blur or Enter when the draft is valid (or cleared to `null`). */
  onCommit?: (minorUnits: bigint | null) => void
  /** External validation error message (overrides internal parse errors). */
  error?: string | null
  /** Custom validation messages by parse error reason. */
  errorMessages?: Partial<Record<MoneyParseError, string>>
  /** Class name for the outer wrapper container. */
  wrapperClassName?: string
}

function toBigIntOrNull(value: bigint | number | null | undefined): bigint | null {
  if (value === null || value === undefined) return null
  return typeof value === "bigint" ? value : BigInt(Math.round(value))
}

function MoneyInput({
  value,
  defaultValue,
  currency = "INR",
  locale = "en-IN",
  currencySymbol,
  allowNegative = true,
  maxFractionDigits,
  grouping = true,
  onValueChange,
  onCommit,
  error,
  errorMessages,
  wrapperClassName,
  className,
  disabled,
  readOnly,
  onBlur,
  onKeyDown,
  onPaste,
  id,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  ...props
}: MoneyInputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const errorId = `${inputId}-error`

  const fractionDigits =
    maxFractionDigits !== undefined
      ? Math.max(0, Math.floor(maxFractionDigits))
      : getCurrencyFractionDigits(currency, locale)
  const symbol = currencySymbol ?? getCurrencySymbol(currency, locale)
  const isControlled = value !== undefined

  const [draft, setDraft] = useState<string>(() =>
    minorUnitsToDraft(isControlled ? value : defaultValue, {
      locale,
      fractionDigits,
      grouping,
    }),
  )
  const [internalError, setInternalError] = useState<string | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const lastControlledRef = useRef<bigint | null>(toBigIntOrNull(value))

  // Sync draft only when the controlled `value` prop actually changes from the
  // parent, without clobbering active typing (e.g. "12.", "12.0", "1,20,000.5").
  useEffect(() => {
    if (!isControlled) return
    const targetMinor = toBigIntOrNull(value)
    if (targetMinor === lastControlledRef.current) return
    lastControlledRef.current = targetMinor

    const parsed = parseMoney(draftRef.current, {
      locale,
      currency,
      allowNegative,
      maxFractionDigits: fractionDigits,
      minorUnits: true,
    })
    const currentMinor = parsed.ok ? parsed.minor : null
    if (targetMinor === currentMinor && (draftRef.current !== "" || targetMinor === null)) {
      return
    }
    setDraft(minorUnitsToDraft(targetMinor, { locale, fractionDigits, grouping }))
    setInternalError(null)
  }, [value, isControlled, locale, currency, allowNegative, fractionDigits, grouping])

  const resolveError = (reason: MoneyParseError, fallback: string): string =>
    errorMessages?.[reason] ?? fallback

  const applyRawInput = (raw: string) => {
    const parsed = parseMoney(raw, {
      locale,
      currency,
      allowNegative,
      maxFractionDigits: fractionDigits,
      minorUnits: true,
    })

    if (parsed.status === "invalid") {
      setDraft(raw)
      setInternalError(resolveError(parsed.reason, parsed.error))
      onValueChange?.(null, raw)
      return parsed
    }

    const formatted = formatMoneyDraft(raw, { locale, grouping })
    setDraft(formatted)
    setInternalError(null)
    onValueChange?.(parsed.ok ? parsed.minor : null, formatted)
    return parsed
  }

  const commitCurrent = () => {
    if (draft.trim() === "") {
      setInternalError(null)
      onCommit?.(null)
      return
    }
    const parsed = parseMoney(draft, {
      locale,
      currency,
      allowNegative,
      maxFractionDigits: fractionDigits,
      minorUnits: true,
    })
    if (parsed.ok) {
      const normalized = minorUnitsToDraft(parsed.minor, { locale, fractionDigits, grouping })
      setDraft(normalized)
      setInternalError(null)
      onCommit?.(parsed.minor)
    } else if (parsed.status === "incomplete") {
      setInternalError(resolveError("invalid-format", "Enter a valid amount"))
    } else {
      setInternalError(resolveError(parsed.reason, parsed.error))
    }
  }

  const activeError = error !== undefined && error !== null ? error : internalError
  const isInvalid = Boolean(activeError) || ariaInvalid === true || ariaInvalid === "true"
  const describedBy =
    [ariaDescribedBy, activeError ? errorId : null].filter(Boolean).join(" ") || undefined

  return (
    <div data-slot="money-input" className={cn("w-full min-w-0", wrapperClassName)}>
      <div
        data-slot="money-input-control"
        data-invalid={isInvalid ? "" : undefined}
        data-disabled={disabled ? "" : undefined}
        className={cn(
          "flex h-8 w-full min-w-0 items-center rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring dark:bg-input/30",
          isInvalid &&
            "border-destructive focus-within:border-destructive focus-within:ring-destructive/20 dark:focus-within:ring-destructive/40",
          disabled && "pointer-events-none cursor-not-allowed bg-input/50 opacity-50",
        )}
      >
        <span
          data-slot="money-input-prefix"
          aria-hidden="true"
          className="flex shrink-0 select-none items-center pl-2.5 pr-1.5 text-sm font-medium text-text-muted"
        >
          {symbol}
        </span>
        <input
          id={inputId}
          type="text"
          inputMode={fractionDigits === 0 ? "numeric" : "decimal"}
          autoComplete="off"
          value={draft}
          disabled={disabled}
          readOnly={readOnly}
          aria-invalid={isInvalid ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            applyRawInput(e.target.value)
          }}
          onPaste={(e) => {
            onPaste?.(e)
            if (e.defaultPrevented) return
            const pasted = e.clipboardData?.getData("text")
            if (pasted !== undefined && pasted !== "") {
              e.preventDefault()
              const trimmed = pasted.trim()
              const hasCurrencyPrefix =
                /^(?:[-−+]\s*)?(?:₹|Rs\.?|INR|\$|USD|€|EUR|£|GBP|¥|JPY|AED|SGD|CAD|AUD|CHF|KWD|BHD)/i.test(
                  trimmed,
                )
              const el = e.currentTarget
              const start = el.selectionStart
              const end = el.selectionEnd
              const nextRaw =
                hasCurrencyPrefix || start === null || end === null
                  ? pasted
                  : `${draft.slice(0, start)}${pasted}${draft.slice(end)}`
              applyRawInput(nextRaw)
            }
          }}
          onBlur={(e) => {
            commitCurrent()
            onBlur?.(e)
          }}
          onKeyDown={(e) => {
            onKeyDown?.(e)
            if (!e.defaultPrevented && e.key === "Enter") {
              commitCurrent()
            }
          }}
          className={cn(
            "h-full w-full min-w-0 flex-1 bg-transparent pr-2.5 text-sm text-text-primary outline-none tabular-nums placeholder:text-text-muted disabled:cursor-not-allowed",
            className,
          )}
          {...props}
        />
      </div>

      {activeError && (
        <p
          id={errorId}
          role="alert"
          data-slot="money-input-error"
          className="mt-1 text-xs text-destructive"
        >
          {activeError}
        </p>
      )}
    </div>
  )
}

export { MoneyInput, type MoneyInputProps }
