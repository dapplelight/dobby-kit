"use client"
import { type LogLine, LogView } from "@dobby-ai/kit-ui/components/log-view"
import { useEffect, useState } from "react"

const SAMPLE: LogLine[] = [
  { time: "09:00:01", level: "info", text: "Starting the greenhouse controller" },
  { time: "09:00:01", text: "Reading config from ./greenhouse.toml" },
  { time: "09:00:02", level: "debug", text: "sensor bus ready: 4 sensors on line A" },
  { time: "09:00:03", level: "info", text: "Watering bed 1 for 40s" },
  { time: "09:00:44", level: "warn", text: "Bed 2 soil reads 12% moisture, below the 20% floor" },
  { time: "09:00:45", level: "info", text: "Watering bed 2 for 60s" },
  { time: "09:01:46", level: "error", text: "Valve 3 did not open: timed out after 5000ms" },
  { time: "09:01:46", text: "Retrying valve 3 in 10s" },
]

/** Adds a line every 900ms so the follow and jump behaviour can be tried. */
export function LogViewDemo() {
  const [lines, setLines] = useState(SAMPLE.slice(0, 4))
  useEffect(() => {
    const id = setInterval(
      () => setLines((ls) => [...ls, { ...SAMPLE[ls.length % SAMPLE.length] }]),
      900,
    )
    return () => clearInterval(id)
  }, [])
  return (
    <div className="w-full">
      <LogView lines={lines} classNames={{ body: "h-72" }} />
    </div>
  )
}

export function LogViewPlainDemo() {
  return (
    <div className="w-full">
      <LogView
        lines={["$ bun run build", "Bundled 42 modules in 180ms", "Wrote dist/index.js"]}
        follow={false}
        classNames={{ body: "h-40" }}
      />
    </div>
  )
}
