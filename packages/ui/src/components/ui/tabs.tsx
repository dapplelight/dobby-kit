"use client"

// Tabs on UI SDK's tabs. Values are strings, and Tabs asks for Enter or Space to
// select (`activation="manual"`, as before) unless `activation="automatic"`.
// `data-active` stays on the selected tab so the class names keep working.
// Recipe: roving-focus + selection
import {
  TabsList as TabsListPrimitive,
  TabsPanel as TabsPanelPrimitive,
  Tabs as TabsPrimitive,
  TabsTab as TabsTabPrimitive,
} from "@ui-sdk/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"
import type * as React from "react"
import { slotRender } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"

/** The slot's props with the class name as a plain string. */
type Props<T> = Omit<T, "className"> & { className?: string }

function Tabs({
  className,
  orientation = "horizontal",
  activation = "manual",
  render,
  ...props
}: Props<React.ComponentProps<typeof TabsPrimitive>>) {
  return (
    <TabsPrimitive
      orientation={orientation}
      activation={activation}
      render={slotRender("div", "tabs", render)}
      data-orientation={orientation}
      className={cn("group/tabs flex gap-2 data-[orientation=horizontal]:flex-col", className)}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-text-muted group-data-[orientation=horizontal]/tabs:h-8 group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-bg-elevated",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
)

function TabsList({
  className,
  variant = "default",
  render,
  ...props
}: Props<React.ComponentProps<typeof TabsListPrimitive>> & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsListPrimitive
      render={slotRender("div", "tabs-list", render)}
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  )
}

function TabsTrigger({
  className,
  render,
  ...props
}: Props<React.ComponentProps<typeof TabsTabPrimitive>>) {
  return (
    <TabsTabPrimitive
      render={slotRender("button", "tabs-trigger", render, (s: { selected: boolean }) => ({
        "data-active": s.selected ? "" : undefined,
      }))}
      className={cn(
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-text-primary/65 transition-all group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start hover:text-text-primary focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-text-primary/55 dark:hover:text-text-primary group-data-[variant=default]/tabs-list:data-active:shadow-sm group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-bg-base data-active:text-text-primary dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-text-primary",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:bottom-[-5px] group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=vertical]/tabs:after:inset-y-0 group-data-[orientation=vertical]/tabs:after:-right-1 group-data-[orientation=vertical]/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        className,
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  render,
  ...props
}: Props<React.ComponentProps<typeof TabsPanelPrimitive>>) {
  return (
    <TabsPanelPrimitive
      render={slotRender("div", "tabs-content", render)}
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsContent, TabsList, TabsTrigger, tabsListVariants }
