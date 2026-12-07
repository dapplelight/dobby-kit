"use client"
import { Avatar, AvatarFallback } from "@dobbykit/ui/components/avatar"
import { Badge } from "@dobbykit/ui/components/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@dobbykit/ui/components/card"
import { Kbd } from "@dobbykit/ui/components/kbd"
import { Switch } from "@dobbykit/ui/components/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@dobbykit/ui/components/tabs"
import Link from "next/link"
import { Fragment, type ReactNode, useState } from "react"
import { AlertStackDemo } from "./demos/alert"
import { RevenueCardDemo } from "./demos/card"
import { SignUpCardDemo } from "./demos/input"

/**
 * A showcase tile plus a row of links to the docs of the components in it.
 * The tile itself is never a link: it holds inputs and switches.
 */
function Tile({
  links,
  className = "",
  children,
}: {
  links: string[]
  className?: string
  children: ReactNode
}) {
  return (
    <div className={`flex flex-col gap-2 last:flex-1 ${className}`}>
      {/* The last tile in a column stretches so all columns end level. */}
      <div className="flex-1 *:h-full">{children}</div>
      <p className="text-sm text-fd-muted-foreground">
        {links.map((name, i) => (
          <Fragment key={name}>
            {i > 0 && " · "}
            <Link
              href={`/docs/components/${name.toLowerCase()}`}
              className="inline-block py-0.5 hover:text-fd-foreground hover:underline"
            >
              {name}
            </Link>
          </Fragment>
        ))}
      </p>
    </div>
  )
}

const DENSITIES = ["compact", "comfortable", "spacious"] as const
type Density = (typeof DENSITIES)[number]

/** Live Dobby Kit components with realistic content, like the shadcn/ui home page. */
export function Showcase() {
  const [density, setDensity] = useState<Density>("comfortable")
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-fd-muted-foreground">
          Live <code className="font-mono text-fd-foreground">@dobbykit/ui</code> ·{" "}
          <code className="font-mono text-fd-foreground">@dobbykit/tokens</code>
        </span>
        <fieldset
          aria-label="Preview density"
          className="inline-flex items-center gap-0.5 rounded-md border border-fd-border p-0.5 text-xs"
        >
          {DENSITIES.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={density === d}
              onClick={() => setDensity(d)}
              className={`rounded px-2 py-0.5 capitalize transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fd-ring ${
                density === d
                  ? "bg-fd-secondary font-medium text-fd-foreground"
                  : "text-fd-muted-foreground hover:text-fd-foreground"
              }`}
            >
              {d}
            </button>
          ))}
        </fieldset>
      </div>
      <div
        data-density={density}
        className="grid gap-4 text-left text-foreground md:grid-cols-2 lg:grid-cols-3"
      >
        <div className="flex flex-col gap-4">
          <Tile links={["Card", "Label", "Input", "Button"]}>
            <SignUpCardDemo />
          </Tile>

          <Tile links={["Card", "Avatar", "Badge"]} className="max-md:hidden">
            <Card>
              <CardHeader>
                <CardTitle>Team</CardTitle>
                <CardDescription>3 members, 1 invite pending</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                {[
                  ["AK", "Arjun Krishnamurthy", "Owner"],
                  ["ML", "Mei Lin", "Admin"],
                  ["OS", "Oluwaseun Adebayo-Smith", "Member"],
                ].map(([i, name, role]) => (
                  <div key={name} className="flex items-center gap-3">
                    <Avatar>
                      <AvatarFallback>{i}</AvatarFallback>
                    </Avatar>
                    <span className="flex-1 truncate text-sm">{name}</span>
                    <Badge variant="secondary">{role}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </Tile>
        </div>

        <div className="flex flex-col gap-4">
          <Tile links={["Card", "Badge", "Progress"]}>
            <RevenueCardDemo />
          </Tile>

          <Tile links={["Card", "Switch"]}>
            <Card>
              <CardHeader>
                <CardTitle>Notifications</CardTitle>
                <CardDescription>Choose what reaches you.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                {[
                  ["Payment failed", true],
                  ["New team member", true],
                  ["Weekly digest", false],
                ].map(([label, on]) => (
                  <div key={label as string} className="flex items-center justify-between">
                    <span className="text-sm">{label}</span>
                    <Switch defaultChecked={on as boolean} />
                  </div>
                ))}
              </CardContent>
            </Card>
          </Tile>
        </div>

        <div className="hidden flex-col gap-4 lg:flex">
          <Tile links={["Alert"]}>
            <AlertStackDemo />
          </Tile>

          <Tile links={["Card", "Kbd", "Tabs"]}>
            <Card>
              <CardHeader>
                <CardTitle>API keys</CardTitle>
                <CardDescription>
                  Press <Kbd>⌘</Kbd> <Kbd>K</Kbd> to search
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="live">
                  <TabsList>
                    <TabsTrigger value="live">Live</TabsTrigger>
                    <TabsTrigger value="test">Test</TabsTrigger>
                  </TabsList>
                  <TabsContent value="live" className="pt-3 font-mono text-sm">
                    sk_live_••••••••3f9a
                  </TabsContent>
                  <TabsContent value="test" className="pt-3 font-mono text-sm">
                    sk_test_••••••••b21c
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </Tile>
        </div>
      </div>
    </div>
  )
}
