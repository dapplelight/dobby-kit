import { afterEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import * as React from "react"

if (typeof document === "undefined") {
  GlobalRegistrator.register()
}

const { cleanup, fireEvent, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { Amount } = await import("../src/components/domain/amount")
const { FieldCompare } = await import("../src/components/ui/field-compare")
const { FilterChipBar } = await import("../src/components/ui/filter-chip-bar")
const { InspectorPanel } = await import("../src/components/ui/inspector-panel")
const { MoneyInput } = await import("../src/components/ui/money-input")
const { SyncStatus } = await import("../src/components/ui/sync-status")

afterEach(() => {
  cleanup()
})

// ---------------------------------------------------------------------------
// InspectorPanel
// ---------------------------------------------------------------------------

describe("InspectorPanel", () => {
  test("renders docked on desktop, closes on Escape, and returns focus to invoking trigger", async () => {
    const user = userEvent.setup()
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia

    function Harness() {
      const [open, setOpen] = React.useState(false)
      const [index, setIndex] = React.useState(1)
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Row 1
          </button>
          <InspectorPanel
            open={open}
            onClose={() => setOpen(false)}
            onPrev={() => setIndex((i) => i - 1)}
            onNext={() => setIndex((i) => i + 1)}
            title={`Payment #${index}`}
            subtitle="HDFC Savings"
            footer={<button type="button">Save changes</button>}
          >
            <p>Inspector body</p>
            <input aria-label="Note" defaultValue="Lunch" />
          </InspectorPanel>
        </div>
      )
    }

    try {
      render(<Harness />)

      const trigger = screen.getByRole("button", { name: "Row 1" })
      trigger.focus()
      expect(document.activeElement).toBe(trigger)

      await user.click(trigger)

      const panel = screen.getByRole("complementary", { name: "Payment #1" })
      expect(panel.dataset.mode).toBe("docked")
      expect(panel.className).toContain("w-[var(--inspector-width,380px)]")
      expect(panel.className).toContain("border-l")
      expect(panel.className).toContain("border-border-default")
      expect(panel.className).toContain("shadow-none")
      expect(panel.className).toContain("duration-200")
      expect(panel.className).toContain("motion-reduce:transition-none")
      expect(panel.textContent).toContain("HDFC Savings")
      expect(panel.textContent).toContain("Esc")
      expect(panel.textContent).toContain("Save changes")

      // ↑ and ↓ navigate items when not focused in an editable input
      fireEvent.keyDown(document, { key: "ArrowDown" })
      expect(screen.queryByText("Payment #2")).not.toBeNull()
      fireEvent.keyDown(document, { key: "ArrowUp" })
      expect(screen.queryByText("Payment #1")).not.toBeNull()

      // Arrow keys inside an input do NOT step items
      const noteInput = screen.getByLabelText("Note")
      noteInput.focus()
      fireEvent.keyDown(noteInput, { key: "ArrowDown" })
      expect(screen.queryByText("Payment #1")).not.toBeNull()

      // Escape closes and returns focus cleanly to the invoking trigger
      fireEvent.keyDown(document, { key: "Escape" })
      expect(screen.queryByRole("complementary")).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  test("switches to overlay mode below overlayBelow with shadow-lg and backdrop dismiss", () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes("1199px"),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia

    let closed = 0
    try {
      const { container } = render(
        <InspectorPanel open onClose={() => closed++} title="Details" overlayBelow={1200}>
          Content
        </InspectorPanel>,
      )

      const dialog = screen.getByRole("dialog", { name: "Details" })
      expect(dialog.dataset.mode).toBe("overlay")
      expect(dialog.className).toContain("shadow-lg")
      expect(dialog.getAttribute("aria-modal")).toBe("true")

      const backdrop = container.querySelector('[data-slot="inspector-backdrop"]') as HTMLElement
      expect(backdrop).not.toBeNull()
      fireEvent.click(backdrop)
      expect(closed).toBe(1)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })
})

// ---------------------------------------------------------------------------
// FieldCompare
// ---------------------------------------------------------------------------

describe("FieldCompare", () => {
  const fields = [
    {
      key: "merchant",
      label: "Merchant",
      values: ["Swiggy Instamart", "SWIGGY*INSTAMART"] as [string, string],
    },
    { key: "note", label: "Note", values: ["Groceries", null] as [string, null] },
    { key: "amount", label: "Amount", values: ["₹1,240.00", "₹1,240.00"] as [string, string] },
    {
      key: "account",
      label: "Account",
      values: ["HDFC", "HDFC Savings"] as [string, string],
      locked: true,
    },
  ]

  test("folds identical and locked fields into a collapsible summary and uses real source names", async () => {
    const user = userEvent.setup()

    function Harness() {
      const [selection, setSelection] = React.useState<Record<string, 0 | 1>>({
        merchant: 0,
        note: 0,
      })
      return (
        <FieldCompare
          fields={fields}
          sources={["Statement", "Phone SMS"]}
          value={selection}
          onChange={setSelection}
          preview={(resolved) => (
            <div data-testid="preview">
              {resolved.merchant} | {resolved.amount}
            </div>
          )}
        />
      )
    }

    const { container } = render(<Harness />)

    // Two differing rows rendered immediately
    expect(container.querySelectorAll('[data-slot="field-compare-row"]').length).toBe(2)

    // Identical + locked fields folded into a single summary toggle
    const toggle = container.querySelector(
      '[data-slot="field-compare-locked-toggle"]',
    ) as HTMLButtonElement
    expect(toggle.textContent).toContain("2 matching fields unchanged")
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(container.querySelectorAll('[data-slot="field-compare-locked-row"]').length).toBe(0)

    await user.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(container.querySelectorAll('[data-slot="field-compare-locked-row"]').length).toBe(2)

    // Accessible labels name the actual sources (Statement / Phone SMS), never generic A/B
    const stmtMerchant = screen.getByRole("radio", {
      name: "Merchant from Statement: Swiggy Instamart",
    })
    const smsMerchant = screen.getByRole("radio", {
      name: "Merchant from Phone SMS: SWIGGY*INSTAMART",
    })
    expect(stmtMerchant.getAttribute("aria-checked")).toBe("true")
    expect(smsMerchant.getAttribute("aria-checked")).toBe("false")
    expect(screen.getByTestId("preview").textContent).toBe("Swiggy Instamart | ₹1,240.00")

    // Keyboard → switches selection to Phone SMS and moves focus
    stmtMerchant.focus()
    fireEvent.keyDown(stmtMerchant, { key: "ArrowRight" })
    expect(smsMerchant.getAttribute("aria-checked")).toBe("true")
    expect(document.activeElement).toBe(smsMerchant)
    expect(screen.getByTestId("preview").textContent).toBe("SWIGGY*INSTAMART | ₹1,240.00")

    // Keyboard ← switches back to Statement
    fireEvent.keyDown(smsMerchant, { key: "ArrowLeft" })
    expect(stmtMerchant.getAttribute("aria-checked")).toBe("true")
    expect(document.activeElement).toBe(stmtMerchant)
  })
})

// ---------------------------------------------------------------------------
// FilterChipBar
// ---------------------------------------------------------------------------

describe("FilterChipBar", () => {
  test("renders removable chips with accessible targets, + Filter, Reset, and right-aligned summary", async () => {
    const user = userEvent.setup()
    const removed: string[] = []
    let added = 0
    let resetCount = 0

    const { container, rerender } = render(
      <FilterChipBar
        filters={[
          { id: "account", label: "Account", value: "HDFC Savings" },
          { id: "month", label: "Period", value: "Dec 2026" },
        ]}
        onRemove={(id) => removed.push(id)}
        onAdd={() => added++}
        onReset={() => resetCount++}
        summary="128 payments · Out ₹64,210"
      />,
    )

    const removeBtn = screen.getByRole("button", { name: "Remove Account: HDFC Savings" })
    expect(removeBtn.className).toContain("size-6")
    expect(removeBtn.className).toContain("[@media(pointer:coarse)]:size-11")

    await user.click(removeBtn)
    expect(removed.join(",")).toBe("account")

    await user.click(screen.getByRole("button", { name: "Filter" }))
    expect(added).toBe(1)

    await user.click(screen.getByRole("button", { name: "Reset" }))
    expect(resetCount).toBe(1)

    const summary = container.querySelector('[data-slot="filter-chip-summary"]') as HTMLElement
    expect(summary.textContent).toBe("128 payments · Out ₹64,210")
    expect(summary.className).toContain("ml-auto")
    expect(summary.className).toContain("tabular-nums")

    // Reset button hides when no filters are active
    rerender(
      <FilterChipBar
        filters={[]}
        onRemove={() => {}}
        onReset={() => resetCount++}
        summary="0 payments"
      />,
    )
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// SyncStatus
// ---------------------------------------------------------------------------

describe("SyncStatus", () => {
  test("renders every sync state with exact calm tone treatment and icon + text", async () => {
    const user = userEvent.setup()
    const expected: Array<{
      state:
        | "local"
        | "idle"
        | "syncing"
        | "waiting"
        | "conflict"
        | "unreachable"
        | "outdated"
        | "unpaired"
      tone: "neutral" | "active" | "warn" | "danger"
      token: string
      forbiddenTokens: string[]
    }> = [
      {
        state: "local",
        tone: "neutral",
        token: "text-text-muted",
        forbiddenTokens: ["text-accent-amber", "text-accent-red"],
      },
      {
        state: "idle",
        tone: "neutral",
        token: "text-text-muted",
        forbiddenTokens: ["text-accent-amber", "text-accent-red"],
      },
      {
        state: "unreachable",
        tone: "neutral",
        token: "text-text-muted",
        forbiddenTokens: ["text-accent-amber", "text-accent-red"],
      },
      {
        state: "unpaired",
        tone: "neutral",
        token: "text-text-muted",
        forbiddenTokens: ["text-accent-amber", "text-accent-red"],
      },
      {
        state: "syncing",
        tone: "active",
        token: "text-accent-green",
        forbiddenTokens: ["text-accent-amber", "text-accent-red"],
      },
      {
        state: "waiting",
        tone: "warn",
        token: "text-accent-amber",
        forbiddenTokens: ["text-accent-red"],
      },
      {
        state: "conflict",
        tone: "warn",
        token: "text-accent-amber",
        forbiddenTokens: ["text-accent-red"],
      },
      {
        state: "outdated",
        tone: "danger",
        token: "text-accent-red",
        forbiddenTokens: ["text-accent-amber"],
      },
    ]

    for (const row of expected) {
      let clicked = 0
      const { container, unmount } = render(
        <SyncStatus
          state={row.state}
          lastSyncedAt="2m ago"
          pending={row.state === "waiting" ? 4 : undefined}
          progress={row.state === "syncing" ? 64 : undefined}
          onAction={() => clicked++}
        />,
      )

      const root = container.querySelector('[data-slot="sync-status"]') as HTMLElement
      expect(root.dataset.state).toBe(row.state)
      expect(root.dataset.tone).toBe(row.tone)
      expect(root.className).toContain(row.token)
      for (const bad of row.forbiddenTokens) {
        expect(root.className).not.toContain(bad)
      }

      // Always icon + visible text (never color alone)
      const svg = root.querySelector("svg")
      expect(svg).not.toBeNull()
      expect(svg?.getAttribute("aria-hidden")).toBe("true")
      const labelEl = root.querySelector('[data-slot="sync-status-label"]') as HTMLElement
      expect(labelEl.textContent?.trim().length ?? 0).toBeGreaterThanOrEqual(1)

      if (row.state === "waiting") {
        expect(root.textContent).toContain("4 pending")
      }
      if (row.state === "syncing") {
        expect(root.textContent).toContain("64%")
      }

      const actionBtn = root.querySelector('[data-slot="sync-status-action"]') as HTMLButtonElement
      await user.click(actionBtn)
      expect(clicked).toBe(1)

      unmount()
    }
  })
})

// ---------------------------------------------------------------------------
// MoneyInput
// ---------------------------------------------------------------------------

describe("MoneyInput", () => {
  test("groups Indian amounts live, normalizes pasted currency, validates errors, and commits minor units", () => {
    const changes: Array<{ minor: bigint | null; draft: string }> = []
    const commits: Array<bigint | null> = []

    const { container } = render(
      <MoneyInput
        aria-label="Amount"
        onValueChange={(minor, draft) => changes.push({ minor, draft })}
        onCommit={(minor) => commits.push(minor)}
      />,
    )

    const prefix = container.querySelector('[data-slot="money-input-prefix"]') as HTMLElement
    expect(prefix.textContent).toBe("₹")

    const input = screen.getByLabelText("Amount") as HTMLInputElement
    expect(input.className).toContain("tabular-nums")

    // Live Indian grouping without stripping trailing decimal or single decimal digit
    fireEvent.change(input, { target: { value: "1200000" } })
    expect(input.value).toBe("12,00,000")
    expect(changes.at(-1)?.minor).toBe(120_000_000n)

    fireEvent.change(input, { target: { value: "12,00,000." } })
    expect(input.value).toBe("12,00,000.")
    expect(input.getAttribute("aria-invalid")).toBeNull()
    expect(changes.at(-1)?.minor).toBeNull()

    fireEvent.change(input, { target: { value: "12,00,000.5" } })
    expect(input.value).toBe("12,00,000.5")
    expect(changes.at(-1)?.minor).toBe(120_000_050n)

    // Paste normalization strips currency symbols and whitespace
    fireEvent.paste(input, {
      clipboardData: { getData: () => "₹ 1,25,00,000.50" },
    })
    expect(input.value).toBe("1,25,00,000.50")
    expect(changes.at(-1)?.minor).toBe(1_250_000_050n)

    // Blur commits exact minor units
    fireEvent.blur(input)
    expect(commits.at(-1)).toBe(1_250_000_050n)

    // Precision rejection shows alert error and NEVER converts to 0
    fireEvent.change(input, { target: { value: "12.345" } })
    expect(input.getAttribute("aria-invalid")).toBe("true")
    const alert = screen.getByRole("alert")
    expect(alert.textContent).toContain("2 decimal places")
    expect(changes.at(-1)?.minor).toBeNull()

    // Invalid garbage shows alert error and preserves input
    fireEvent.change(input, { target: { value: "abc" } })
    expect(input.value).toBe("abc")
    expect(screen.getByRole("alert").textContent).toContain("valid amount")
    expect(changes.at(-1)?.minor).toBeNull()
  })

  test("keeps the locale decimal separator in the draft after blur (de-DE, en-IN, en-US)", () => {
    const deCommits: Array<bigint | null> = []
    const { unmount: unmountDe } = render(
      <MoneyInput
        aria-label="Betrag"
        locale="de-DE"
        currency="EUR"
        onCommit={(m) => deCommits.push(m)}
      />,
    )
    const deInput = screen.getByLabelText("Betrag") as HTMLInputElement
    fireEvent.change(deInput, { target: { value: "12," } })
    expect(deInput.value).toBe("12,")
    expect(deInput.getAttribute("aria-invalid")).toBeNull()

    fireEvent.change(deInput, { target: { value: "12,50" } })
    expect(deInput.value).toBe("12,50")
    fireEvent.blur(deInput)
    expect(deCommits.at(-1)).toBe(1250n)
    expect(deInput.value).toBe("12,50")

    fireEvent.change(deInput, { target: { value: "1200,50" } })
    expect(deInput.value).toBe("1.200,50")
    fireEvent.blur(deInput)
    expect(deCommits.at(-1)).toBe(120_050n)
    expect(deInput.value).toBe("1.200,50")
    unmountDe()

    const inCommits: Array<bigint | null> = []
    const { unmount: unmountIn } = render(
      <MoneyInput
        aria-label="INR amount"
        locale="en-IN"
        currency="INR"
        onCommit={(m) => inCommits.push(m)}
      />,
    )
    const inInput = screen.getByLabelText("INR amount") as HTMLInputElement
    fireEvent.change(inInput, { target: { value: "1200000.50" } })
    expect(inInput.value).toBe("12,00,000.50")
    fireEvent.blur(inInput)
    expect(inCommits.at(-1)).toBe(120_000_050n)
    expect(inInput.value).toBe("12,00,000.50")
    unmountIn()

    const usCommits: Array<bigint | null> = []
    render(
      <MoneyInput
        aria-label="USD amount"
        locale="en-US"
        currency="USD"
        onCommit={(m) => usCommits.push(m)}
      />,
    )
    const usInput = screen.getByLabelText("USD amount") as HTMLInputElement
    fireEvent.change(usInput, { target: { value: "1200.50" } })
    expect(usInput.value).toBe("1,200.50")
    fireEvent.blur(usInput)
    expect(usCommits.at(-1)).toBe(120_050n)
    expect(usInput.value).toBe("1,200.50")
  })

  test("rejects negative input when allowNegative is false", () => {
    render(<MoneyInput aria-label="Deposit" allowNegative={false} />)
    const input = screen.getByLabelText("Deposit") as HTMLInputElement
    fireEvent.change(input, { target: { value: "-500" } })
    expect(input.getAttribute("aria-invalid")).toBe("true")
    expect(screen.getByRole("alert").textContent).toContain("Negative")
  })
})

// ---------------------------------------------------------------------------
// Amount extensions (refund, neutral, smallerDecimals)
// ---------------------------------------------------------------------------

describe("Amount finance extensions", () => {
  test("supports refund tone with ↩ indicator, neutral tone, and smallerDecimals on fraction part", () => {
    render(
      <>
        <Amount data-testid="refund" value={450.5} tone="refund" smallerDecimals />
        <Amount data-testid="neutral" value={1000} tone="neutral" />
      </>,
    )

    const refund = screen.getByTestId("refund")
    expect(refund.dataset.tone).toBe("refund")
    expect(refund.className).toContain("text-accent-blue")
    expect(refund.querySelector('[data-part="indicator"]')?.textContent).toBe("↩")
    expect(refund.textContent).toBe("↩₹450.50")

    const frac = refund.querySelector('[data-part="fraction"]') as HTMLElement
    expect(frac.textContent).toBe(".50")
    expect(frac.className).toContain("text-[0.72em]")

    const neutral = screen.getByTestId("neutral")
    expect(neutral.dataset.tone).toBe("neutral")
    expect(neutral.className).toContain("text-text-secondary")
  })
})
