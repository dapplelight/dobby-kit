import { expect, test } from "bun:test"
import type { Sender, Templates } from "@dapplelight/signet-server/notify/notifier"
import { z } from "zod"
import { offeredChannels } from "../api/services.ts"
import { app, post, signIn } from "./helpers.ts"

test("a new account gets a welcome in the inbox; reading it clears the count", async () => {
  const cookie = await signIn("+919000000013")
  // Sends are deferred; the welcome lands in the inbox shortly.
  await Bun.sleep(100)
  const inbox = async () =>
    (await (await app.request("/api/notifications", { headers: { cookie } })).json()) as {
      items: { id: string; event: string }[]
      unreadCount: number
    }
  const first = await inbox()
  expect(first.items.map((i) => i.event)).toEqual(["account.welcome"])
  expect(first.unreadCount).toBe(1)
  expect((await post("/api/notifications/read-all", {}, cookie)).status).toBe(200)
  expect((await inbox()).unreadCount).toBe(0)
})

test("a channel is offered only with both a sender and a message", () => {
  const sender: Sender = { provider: "fake", send: async () => ({ id: "1", status: "sent" }) }
  const text = { title: () => "t", body: () => "b" }
  const made: Templates = {
    // A message for email and push; no SMS message.
    "a.one": {
      category: "a",
      data: z.object({}),
      en: { inApp: text, push: text, email: { subject: () => "s", html: () => "h" } },
    },
    "b.one": { category: "b", data: z.object({}), en: { sms: { text: () => "t" } } },
  }
  // Senders for email and SMS; none for push.
  expect(offeredChannels(made, { email: sender, sms: sender })).toEqual({
    a: ["inApp", "email"],
    b: ["sms"],
  })
  expect(offeredChannels(made, {})).toEqual({ a: ["inApp"], b: [] })
})

test("the settings offer only the channels this app can send", async () => {
  const cookie = await signIn("+919000000014")
  const res = await app.request("/api/notifications/prefs", { headers: { cookie } })
  expect(((await res.json()) as { offered: unknown }).offered).toEqual({
    account: ["inApp"],
    billing: ["inApp"], // @payments
  })
})
