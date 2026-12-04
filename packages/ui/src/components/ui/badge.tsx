import { cva, type VariantProps } from "class-variance-authority"

import { type PartProps, usePart } from "../../lib/part.js"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary: "bg-bg-elevated text-text-primary [a]:hover:bg-bg-elevated/80",
        destructive:
          "bg-accent-red/10 text-accent-red focus-visible:ring-destructive/20 dark:bg-accent-red/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-accent-red/20",
        outline:
          "border-border-default text-text-primary [a]:hover:bg-bg-elevated [a]:hover:text-text-muted",
        ghost: "hover:bg-bg-elevated hover:text-text-muted dark:hover:bg-bg-elevated/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
)

function Badge({
  variant = "default",
  ...props
}: PartProps<"span"> & VariantProps<typeof badgeVariants>) {
  return usePart("span", "badge", badgeVariants({ variant }), props, {}, { variant })
}

export { Badge, badgeVariants }
