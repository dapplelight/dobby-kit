"use client"
import { HoldButton } from "@dobby-ai/kit-ui/components/hold-button"
import { PauseIcon } from "lucide-react"

export function HoldButtonDemo() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <HoldButton onConfirm={() => {}}>Hold to delete project</HoldButton>
      <HoldButton tone="default" icon={<PauseIcon />} onConfirm={() => {}}>
        Hold to pause
      </HoldButton>
    </div>
  )
}
