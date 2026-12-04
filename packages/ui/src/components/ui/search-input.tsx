"use client"

// The field runs UI SDK's input behaviour. The primitive, not its ready-made
// `Input`, which would also take id, name and aria-* from any Field around it.
import { input } from "@ui-sdk/core/input"
import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import { Search } from "lucide-react"
import { forwardRef, type InputHTMLAttributes } from "react"
import { cn } from "../../lib/utils.js"

interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  containerClassName?: string
}

const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  ({ className, containerClassName, ...props }, ref) => {
    const { value, defaultValue, disabled, readOnly, required } = props
    const { "data-slot": slot } = props as { "data-slot"?: string }
    const behaviour = usePrimitive(input, {
      value: value == null ? undefined : String(value),
      defaultValue: defaultValue == null ? undefined : String(defaultValue),
    })
    const field = usePart(
      behaviour,
      "root",
      { disabled, readOnly, required },
      {
        ref,
        type: "text",
        className: cn(
          "flex-1 bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-muted",
          className,
        ),
        ...props,
        // UI SDK would mark it `data-slot="input"`, which base.css styles
        // (--density-input). This field never took that, so only a caller's slot stays.
        render: (attrs: React.ComponentProps<"input">) => <input {...attrs} data-slot={slot} />,
      },
      "input",
    )
    return (
      <div
        className={cn(
          "flex h-8 items-center gap-2 rounded-lg border border-border-default bg-bg-elevated px-3",
          containerClassName,
        )}
      >
        <Search className="size-3.5 shrink-0 text-text-muted" />
        {field}
      </div>
    )
  },
)
SearchInput.displayName = "SearchInput"

export { SearchInput }
