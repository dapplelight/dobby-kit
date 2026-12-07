"use client"

import { buildTheme, DENSITY, type DensityLevel, toCss } from "@dobbykit/tokens/theme"
import { NumberRoll, useReorder, useRowSlide } from "@dobbykit/ui/behaviors"
import { Badge } from "@dobbykit/ui/components/badge"
import { Button } from "@dobbykit/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@dobbykit/ui/components/card"
import { HoldButton } from "@dobbykit/ui/components/hold-button"
import { Input } from "@dobbykit/ui/components/input"
import { Label } from "@dobbykit/ui/components/label"
import {
  MASKED_VALUE,
  MaskToggle,
  PrivacyMaskProvider,
  usePrivacyMask,
} from "@dobbykit/ui/components/privacy-mask"
import { Progress } from "@dobbykit/ui/components/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@dobbykit/ui/components/tabs"
import {
  CheckIcon,
  GripVerticalIcon,
  PlusIcon,
  RocketIcon,
  RotateCcwIcon,
  ShuffleIcon,
} from "lucide-react"
import { motion } from "motion/react"
import { type CSSProperties, useEffect, useMemo, useState } from "react"
import { CopyButton } from "./home"

const PRESETS = [
  { name: "Dobby", hex: "#0d7b43" },
  { name: "Ocean", hex: "#0284c7" },
  { name: "Coral", hex: "#e15a38" },
  { name: "Violet", hex: "#6d28d9" },
  { name: "Ink", hex: "#27272a" },
] as const

const DENSITIES: { id: DensityLevel; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "comfortable", label: "Comfortable" },
  { id: "spacious", label: "Spacious" },
]

function useIsDark(): boolean {
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const el = document.documentElement
    const sync = () => setDark(el.classList.contains("dark"))
    sync()
    const obs = new MutationObserver(sync)
    obs.observe(el, { attributes: true, attributeFilter: ["class"] })
    return () => obs.disconnect()
  }, [])
  return dark
}

function SalesValue({ amount }: { amount: number }) {
  const { masked } = usePrivacyMask()
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-3xl font-semibold tracking-tight tabular-nums">
        {masked ? (
          MASKED_VALUE
        ) : (
          <NumberRoll value={amount} format={(v) => `₹${v.toLocaleString("en-IN")}`} />
        )}
      </span>
      <Badge>+18%</Badge>
    </div>
  )
}

function HappySalesCard() {
  const [amount, setAmount] = useState(48250)
  const [orders, setOrders] = useState(34)
  const goal = 75000
  const pct = Math.min(100, Math.round((amount / goal) * 100))

  return (
    <PrivacyMaskProvider storageKey={false}>
      <Card className="flex h-full flex-col justify-between rounded-2xl border-border-default/80 shadow-[0_8px_24px_-14px_rgba(24,23,21,0.08)] dark:shadow-none">
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle>Today&apos;s sales</CardTitle>
              <CardDescription>{orders} happy orders so far</CardDescription>
            </div>
            <MaskToggle hideLabel="Hide" showLabel="Show" />
          </div>
        </CardHeader>
        <CardContent className="grid gap-4">
          <SalesValue amount={amount} />
          <Progress value={pct} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-text-muted">{pct}% of daily goal</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAmount((a) => a + 1490)
                setOrders((n) => n + 1)
              }}
            >
              <PlusIcon className="size-3.5" />
              New order
            </Button>
          </div>
        </CardContent>
      </Card>
    </PrivacyMaskProvider>
  )
}

const CHECKLIST = [
  { id: "theme", label: "Pick a brand color", badge: "tokens" },
  { id: "pay", label: "Turn on Stripe & Razorpay", badge: "payments" },
  { id: "team", label: "Invite your teammates", badge: "auth" },
  { id: "live", label: "Launch to production", badge: "ship" },
]

function LaunchChecklistCard() {
  const [order, setOrder] = useState(() => CHECKLIST.map((c) => c.id))
  const byId = useMemo(() => new Map(CHECKLIST.map((c) => [c.id, c])), [])

  const reorder = useReorder({
    order,
    onOrderChange: setOrder,
    label: (key) => byId.get(key)?.label,
  })
  const slide = useRowSlide(reorder.order)

  const shuffle = () => {
    setOrder((prev) => {
      const next = [...prev]
      const first = next.shift()
      if (first) next.push(first)
      return next
    })
  }

  return (
    <Card className="flex h-full flex-col justify-between rounded-2xl border-border-default/80 shadow-[0_8px_24px_-14px_rgba(24,23,21,0.08)] dark:shadow-none">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle>Launch checklist</CardTitle>
            <CardDescription>Drag a row or click shuffle</CardDescription>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={shuffle}>
            <ShuffleIcon className="size-3.5" />
            Shuffle
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2">
          {reorder.order.map((key) => {
            const item = byId.get(key)
            if (!item) return null
            const itemProps = reorder.itemProps(key)
            const handleProps = reorder.handleProps(key)
            const slideRef = slide(key)
            return (
              <li
                key={key}
                ref={(el) => {
                  itemProps.ref(el)
                  slideRef(el)
                }}
                onKeyDown={itemProps.onKeyDown}
                data-moving={itemProps["data-moving"]}
                data-dragging={itemProps["data-dragging"]}
                style={itemProps.style}
                className="flex items-center gap-2 rounded-xl border border-border-subtle bg-bg-base/70 px-2.5 py-2 text-sm select-none data-[dragging]:border-primary data-[dragging]:shadow-md"
              >
                <button
                  type="button"
                  aria-label={`Reorder ${item.label}`}
                  {...handleProps}
                  className="grid size-6 shrink-0 place-items-center rounded text-text-muted hover:text-text-primary"
                >
                  <GripVerticalIcon className="size-3.5" />
                </button>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                <Badge variant="secondary" className="text-[11px]">
                  {item.badge}
                </Badge>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

function PublishAndSignInCard() {
  const [published, setPublished] = useState(false)
  const [email, setEmail] = useState("priya@studio.co")
  const [sent, setSent] = useState(false)

  return (
    <Card className="flex h-full flex-col justify-between rounded-2xl border-border-default/80 shadow-[0_8px_24px_-14px_rgba(24,23,21,0.08)] dark:shadow-none">
      <CardHeader>
        <CardTitle>Ready to ship</CardTitle>
        <CardDescription>Real @dobbykit/ui controls, live here</CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        <Tabs defaultValue="publish">
          <TabsList className="w-full">
            <TabsTrigger value="publish" className="flex-1">
              Publish
            </TabsTrigger>
            <TabsTrigger value="signin" className="flex-1">
              Sign in
            </TabsTrigger>
          </TabsList>

          <TabsContent value="publish" className="space-y-4 pt-4">
            <p className="text-sm text-text-secondary">
              {published
                ? "Your v1.0 release is live! Hold again to reset the demo."
                : "Press and hold to publish your release without an accidental click."}
            </p>
            <HoldButton
              tone="default"
              icon={<RocketIcon className="size-4" />}
              onConfirm={() => setPublished((v) => !v)}
              className="w-full"
            >
              {published ? "Published! Hold to reset" : "Hold to publish v1.0"}
            </HoldButton>
          </TabsContent>

          <TabsContent value="signin" className="space-y-3 pt-4">
            <div className="grid gap-1.5">
              <Label htmlFor="dk-welcome-email">Work email</Label>
              <Input
                id="dk-welcome-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (sent) setSent(false)
                }}
              />
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={() => setSent(true)}
              variant={sent ? "secondary" : "default"}
            >
              {sent ? (
                <>
                  <CheckIcon className="size-4" />
                  Check your inbox
                </>
              ) : (
                "Send magic link"
              )}
            </Button>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}

/** Cheerful, airy 3-card interactive theme & motion playground. */
export function ThemeStudio() {
  const isDark = useIsDark()
  const [brand, setBrand] = useState<string>(PRESETS[0].hex)
  const [density, setDensity] = useState<DensityLevel>("comfortable")

  const built = useMemo(() => {
    try {
      return buildTheme({
        brand,
        density: density === "comfortable" ? undefined : { all: density },
      })
    } catch {
      return buildTheme({ brand: PRESETS[0].hex })
    }
  }, [brand, density])

  const cssOutput = useMemo(() => toCss(built), [built])
  const isDefault = brand.toLowerCase() === PRESETS[0].hex && density === "comfortable"

  const previewStyle = useMemo(() => {
    const vars: Record<string, string> = {}
    if (brand.toLowerCase() !== PRESETS[0].hex) {
      const modeVars = isDark ? built.dark : built.light
      if (modeVars) {
        for (const [k, v] of Object.entries(modeVars)) {
          vars[k] = v
        }
      }
    }
    vars["--density"] = String(DENSITY[density])
    return vars as CSSProperties
  }, [brand, built, density, isDark])

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: "some" }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-5"
    >
      {/* Simple, friendly theme color bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <fieldset
          className="flex flex-wrap items-center gap-1.5 rounded-full border border-fd-border bg-fd-card p-1 shadow-xs"
          aria-label="Try a brand color"
        >
          {PRESETS.map((p) => {
            const active = brand.toLowerCase() === p.hex
            return (
              <button
                key={p.name}
                type="button"
                onClick={() => setBrand(p.hex)}
                aria-pressed={active}
                className={`relative inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs font-medium transition-colors ${
                  active
                    ? "text-fd-foreground"
                    : "text-fd-muted-foreground hover:text-fd-foreground"
                }`}
              >
                {active ? (
                  <motion.span
                    layoutId="theme-swatch-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-fd-secondary"
                  />
                ) : null}
                <span
                  className="relative z-10 size-3 rounded-full border border-black/10 dark:border-white/20"
                  style={{ backgroundColor: p.hex }}
                />
                <span className="relative z-10">{p.name}</span>
              </button>
            )
          })}
          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground">
            <input
              type="color"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              aria-label="Pick a custom color"
              className="size-3.5 cursor-pointer border-0 bg-transparent p-0"
            />
            <span>Custom</span>
          </label>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <fieldset
            className="flex items-center rounded-full border border-fd-border bg-fd-card p-1 shadow-xs"
            aria-label="Spacing density"
          >
            {DENSITIES.map((d) => {
              const active = density === d.id
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDensity(d.id)}
                  aria-pressed={active}
                  className={`relative rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "text-fd-foreground"
                      : "text-fd-muted-foreground hover:text-fd-foreground"
                  }`}
                >
                  {active ? (
                    <motion.span
                      layoutId="theme-density-pill"
                      transition={{ type: "spring", stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-fd-secondary"
                    />
                  ) : null}
                  <span className="relative z-10">{d.label}</span>
                </button>
              )
            })}
          </fieldset>
          {!isDefault && (
            <button
              type="button"
              onClick={() => {
                setBrand(PRESETS[0].hex)
                setDensity("comfortable")
              }}
              className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-secondary hover:text-fd-foreground"
            >
              <RotateCcwIcon className="size-3.5" />
              Reset
            </button>
          )}
          <div className="rounded-full border border-fd-border bg-fd-card px-1">
            <CopyButton text={cssOutput} label="Copy theme CSS" />
          </div>
        </div>
      </div>

      {/* 3 generous, modern interactive cards with subtle spring hover lift */}
      <div
        style={previewStyle}
        className="grid items-stretch gap-5 text-left text-foreground lg:grid-cols-3"
      >
        <motion.div
          className="h-full"
          whileHover={{ y: -3 }}
          transition={{ type: "spring", stiffness: 360, damping: 28 }}
        >
          <HappySalesCard />
        </motion.div>
        <motion.div
          className="h-full"
          whileHover={{ y: -3 }}
          transition={{ type: "spring", stiffness: 360, damping: 28 }}
        >
          <LaunchChecklistCard />
        </motion.div>
        <motion.div
          className="h-full"
          whileHover={{ y: -3 }}
          transition={{ type: "spring", stiffness: 360, damping: 28 }}
        >
          <PublishAndSignInCard />
        </motion.div>
      </div>
    </motion.div>
  )
}
