import { expect, test } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { renderToStaticMarkup } from "react-dom/server"
import { app, signIn } from "../test/helpers.ts"
import { Route } from "./routes/_app/notifications"

type Prefs = { channels: object; offered: Record<string, string[]> }

/** Every switch the notifications screen shows for these settings, as "category: channel". */
async function switches(prefs: Prefs) {
  const client = new QueryClient()
  client.setQueryData(["notification-prefs"], prefs)
  const router = createRouter({
    routeTree: createRootRoute({ component: Route.options.component }),
    history: createMemoryHistory(),
  })
  await router.load()
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return [...html.matchAll(/<[^>]*role="switch"[^>]*>/g)]
    .map(([tag]) => {
      const category = /aria-label="([^:"]+):/.exec(tag)?.[1]?.toLowerCase()
      return `${category}: ${/data-channel="(\w+)"/.exec(tag)?.[1]}`
    })
    .sort()
}

const pairs = (offered: Prefs["offered"]) =>
  Object.entries(offered)
    .flatMap(([category, channels]) => channels.map((c) => `${category}: ${c}`))
    .sort()

test("the screen shows a switch for each offered channel and no other", async () => {
  const cookie = await signIn("+919000000015")
  const res = await app.request("/api/notifications/prefs", { headers: { cookie } })
  const real = (await res.json()) as Prefs
  expect(await switches(real)).toEqual(pairs(real.offered))

  // Categories that can send over different channels each get only their own.
  const mixed = {
    account: ["inApp", "email"],
    billing: ["sms"], // @payments
  }
  expect(await switches({ channels: {}, offered: mixed })).toEqual(pairs(mixed))
})
