import { ArrowUpRightIcon } from "lucide-react"
import Link from "next/link"
import { Mark } from "@/components/mark"
import { gitConfig } from "@/lib/shared"

const GITHUB = `https://github.com/${gitConfig.user}/${gitConfig.repo}`
const DOBBY_URL = "https://dobby.dapplelight.in"

const COLUMNS = [
  {
    title: "Docs",
    links: [
      { label: "Getting started", href: "/docs" },
      { label: "Guides", href: "/docs/guides" },
      { label: "Components", href: "/docs/components" },
      { label: "Packages", href: "/docs/packages" },
      { label: "llms.txt", href: "/llms.txt" },
    ],
  },
  {
    title: "Packages",
    links: [
      { label: "@dobbykit/ui", href: "/docs/packages/ui" },
      { label: "@dobbykit/tokens", href: "/docs/packages/tokens" },
      { label: "@dobbykit/server", href: "/docs/packages/server" },
      { label: "@dobbykit/payments", href: "/docs/packages/payments" },
      { label: "@dobbykit/db", href: "/docs/packages/db" },
      { label: "@dobbykit/mcp", href: "/docs/packages/mcp" },
    ],
  },
  {
    title: "More",
    links: [
      { label: "Dobby", href: DOBBY_URL, external: true },
      { label: "GitHub", href: GITHUB, external: true },
      { label: "X (@trydobby)", href: "https://x.com/trydobby", external: true },
    ],
  },
] as const

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-fd-border">
      <div className="mx-auto max-w-6xl px-5 py-14 md:px-6">
        <div className="grid gap-10 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
          <div className="space-y-3">
            <Link href="/" className="inline-flex items-center gap-2 font-semibold">
              <Mark className="size-5" />
              <span>Dobby Kit</span>
            </Link>
            <p className="max-w-xs text-sm leading-relaxed text-pretty text-fd-muted-foreground">
              Open-source TypeScript building blocks for Web, mobile, and desktop apps. Made by
              Dobby.
            </p>
            <p className="text-xs text-fd-muted-foreground">MIT License · Public beta</p>
          </div>

          {COLUMNS.map((col) => (
            <div key={col.title}>
              <h3 className="text-xs font-semibold text-fd-foreground">{col.title}</h3>
              <ul className="mt-3.5 space-y-2.5 text-sm">
                {col.links.map((item) => {
                  const external = "external" in item && item.external
                  return (
                    <li key={item.label}>
                      {external ? (
                        <a
                          href={item.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                        >
                          {item.label}
                          <ArrowUpRightIcon className="size-3.5" />
                        </a>
                      ) : (
                        <Link
                          href={item.href}
                          className="text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                        >
                          {item.label}
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </footer>
  )
}
