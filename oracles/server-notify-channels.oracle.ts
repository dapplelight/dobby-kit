/**
 * This oracle owns `@dobbykit/server`'s notification webhooks, provider channel senders,
 * and Web Push / RFC 8291 / VAPID implementation (`webhooks.ts`, `channels.ts`, `push.ts`).
 * Owns: packages/server/src/notify/webhooks.ts#verifyResendSignature,
 *   packages/server/src/notify/webhooks.ts#parseResendEvent,
 *   packages/server/src/notify/webhooks.ts#resendWebhook,
 *   packages/server/src/notify/webhooks.ts#verifyTwilioSignature,
 *   packages/server/src/notify/webhooks.ts#parseTwilioEvent,
 *   packages/server/src/notify/webhooks.ts#twilioWebhook,
 *   packages/server/src/notify/webhooks.ts#verifyMetaSignature,
 *   packages/server/src/notify/webhooks.ts#parseMetaEvent,
 *   packages/server/src/notify/webhooks.ts#metaWebhook,
 *   packages/server/src/notify/webhooks.ts#unsubscribeRoute,
 *   packages/server/src/notify/channels.ts#resendSender,
 *   packages/server/src/notify/channels.ts#postmarkSender,
 *   packages/server/src/notify/channels.ts#assertDlt,
 *   packages/server/src/notify/channels.ts#twilioSms,
 *   packages/server/src/notify/channels.ts#msg91Sms,
 *   packages/server/src/notify/channels.ts#smsSenderFor,
 *   packages/server/src/notify/channels.ts#whatsappSender,
 *   packages/server/src/notify/channels.ts#pushSender,
 *   packages/server/src/notify/channels.ts#expoPushSender,
 *   packages/server/src/notify/channels.ts#telegramSender,
 *   packages/server/src/notify/channels.ts#devSender,
 *   packages/server/src/notify/push.ts#b64urlDecode,
 *   packages/server/src/notify/push.ts#b64urlEncode,
 *   packages/server/src/notify/push.ts#encryptAes128gcm,
 *   packages/server/src/notify/push.ts#vapidJwt,
 *   packages/server/src/notify/push.ts#webCryptoPushSender,
 *   packages/server/src/notify/push.ts#isGone,
 *   packages/server/src/notify/push.ts#createPusher
 *
 * Laws:
 * 1. `webhook signature verification and replay tolerance`: Resend (Svix), Twilio (HMAC-SHA1),
 *    and Meta (HMAC-SHA256 + GET subscribe) accept validly signed payloads and reject tampered
 *    bodies, bad signatures, or expired timestamps with 401 without calling `recordEvents`.
 * 2. `webhook event normalization, suppression, and RFC 8058 unsubscribe`: Resend suppresses only
 *    permanent bounces and complaints; Twilio handles STOP/START opt-out/opt-in and status
 *    callbacks; Meta normalizes inbound phones with `+` and STOP/START; `unsubscribeRoute` never
 *    mutates on GET and unsubscribes on POST.
 * 3. `channel senders HTTP status classification, DLT, WhatsApp window, and devSender guard`:
 *    non-2xx HTTP answers map to permanent NotifyError for 4xx except 408/429 and retryable
 *    otherwise; `assertDlt` blocks +91 SMS without DLT template+sender; `whatsappSender` uses
 *    free text only when window is open; `devSender` blocks production/staging.
 * 4. `push fan-out, dead subscription pruning, and Expo batching`: `isGone` safely classifies
 *    404/410 (and handles null/undefined); `createPusher.sendTo` never throws and prunes only
 *    404/410; `pushSender` reports `NO_SUBSCRIPTIONS`/`PUSH_FAILED`; `expoPushSender` batches
 *    by 100 and removes `DeviceNotRegistered` tokens.
 * 5. `Web Crypto push encryption (RFC 8291), VAPID JWT (RFC 8292), and base64url roundtrip`:
 *    `b64urlEncode`/`b64urlDecode` roundtrip cleanly; `encryptAes128gcm` rejects oversize
 *    payloads and decrypts back to the exact plaintext with the UA private key; `vapidJwt`
 *    verifies with ES256 and carries exact `aud`/`exp`/`sub`; `webCryptoPushSender` attaches
 *    `statusCode` on non-2xx.
 *
 * Authority: `packages/server/src/notify/webhooks.ts`, `packages/server/src/notify/channels.ts`,
 *   `packages/server/src/notify/push.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  assertDlt,
  devSender,
  expoPushSender,
  msg91Sms,
  postmarkSender,
  pushSender,
  resendSender,
  smsSenderFor,
  telegramSender,
  twilioSms,
  whatsappSender,
} from "../packages/server/src/notify/channels.ts"
import { type DeliveryEvent, NotifyError } from "../packages/server/src/notify/notifier.ts"
import {
  b64urlDecode,
  b64urlEncode,
  createPusher,
  encryptAes128gcm,
  isGone,
  type PushSubscription,
  vapidJwt,
  webCryptoPushSender,
} from "../packages/server/src/notify/push.ts"
import {
  metaWebhook,
  parseMetaEvent,
  parseResendEvent,
  parseTwilioEvent,
  resendWebhook,
  twilioWebhook,
  unsubscribeRoute,
  verifyMetaSignature,
  verifyResendSignature,
  verifyTwilioSignature,
} from "../packages/server/src/notify/webhooks.ts"

const enc = new TextEncoder()

async function signHmac(
  hash: "SHA-1" | "SHA-256",
  keyBytes: Uint8Array<ArrayBuffer>,
  data: string,
) {
  const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash }, false, ["sign"])
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)))
}

const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("")

// ── Law 1: Webhook signature verification and replay tolerance ───────────────

type WebhookSigCase =
  | "resend-valid"
  | "resend-expired-or-tampered"
  | "twilio-valid"
  | "twilio-tampered"
  | "meta-valid-post"
  | "meta-get-handshake"
  | "meta-bad-sig"

type WebhookSigHistory = {
  scenario: WebhookSigCase
  bodyTag: string
}

type WebhookSigExpected = {
  status: number
  verified: boolean
  recorded: boolean
}

oracleProperty<WebhookSigHistory, WebhookSigHistory, WebhookSigExpected>({
  id: "server-notify-channels/webhook signature verification and replay tolerance",
  owns: [
    "packages/server/src/notify/webhooks.ts#verifyResendSignature",
    "packages/server/src/notify/webhooks.ts#verifyTwilioSignature",
    "packages/server/src/notify/webhooks.ts#verifyMetaSignature",
    "packages/server/src/notify/webhooks.ts#resendWebhook",
    "packages/server/src/notify/webhooks.ts#twilioWebhook",
    "packages/server/src/notify/webhooks.ts#metaWebhook",
  ],
  law: {
    statement:
      "Resend, Twilio, and Meta webhooks accept validly signed requests (and Meta GET subscribe handshake) and reject tampered bodies, invalid signatures, or out-of-window timestamps with 401 without invoking recordEvents.",
    authority: "packages/server/src/notify/webhooks.ts",
    limits: "Uses synthetic secrets and Web Crypto HMAC signing.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<WebhookSigCase>(
        "resend-valid",
        "resend-expired-or-tampered",
        "twilio-valid",
        "twilio-tampered",
        "meta-valid-post",
        "meta-get-handshake",
        "meta-bad-sig",
      ),
      bodyTag: fc.constantFrom("msg_1", "msg_2", "msg_3"),
    }),
    states: [
      "resend-valid",
      "resend-expired-or-tampered",
      "twilio-valid",
      "twilio-tampered",
      "meta-valid-post",
      "meta-get-handshake",
      "meta-bad-sig",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "resend valid signature accepted",
        enters: ["resend-valid"],
        build: () => ({ scenario: "resend-valid", bodyTag: "msg_1" }),
      },
      {
        name: "resend expired timestamp rejected",
        enters: ["resend-expired-or-tampered"],
        build: () => ({ scenario: "resend-expired-or-tampered", bodyTag: "msg_1" }),
      },
      {
        name: "twilio valid signature accepted",
        enters: ["twilio-valid"],
        build: () => ({ scenario: "twilio-valid", bodyTag: "msg_2" }),
      },
      {
        name: "twilio tampered param rejected",
        enters: ["twilio-tampered"],
        build: () => ({ scenario: "twilio-tampered", bodyTag: "msg_2" }),
      },
      {
        name: "meta valid post accepted",
        enters: ["meta-valid-post"],
        build: () => ({ scenario: "meta-valid-post", bodyTag: "msg_3" }),
      },
      {
        name: "meta get handshake succeeds",
        enters: ["meta-get-handshake"],
        build: () => ({ scenario: "meta-get-handshake", bodyTag: "msg_3" }),
      },
      {
        name: "meta bad signature rejected",
        enters: ["meta-bad-sig"],
        build: () => ({ scenario: "meta-bad-sig", bodyTag: "msg_3" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "resend-valid":
      case "twilio-valid":
      case "meta-valid-post":
        return { status: 200, verified: true, recorded: true }
      case "meta-get-handshake":
        return { status: 200, verified: true, recorded: false }
      default:
        return { status: 401, verified: false, recorded: false }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let recorded = false
    const recorder = {
      async recordEvents(_e: DeliveryEvent[]) {
        recorded = true
        return 1
      },
    }

    let status = 0
    let verified = false

    if (h.scenario === "resend-valid" || h.scenario === "resend-expired-or-tampered") {
      const keyRaw = enc.encode("0123456789abcdef")
      const secret = `whsec_${toB64(keyRaw)}`
      const body = JSON.stringify({ type: "email.delivered", data: { email_id: h.bodyTag } })
      const nowSec = Math.floor(Date.now() / 1000)
      const ts = String(h.scenario === "resend-valid" ? nowSec : nowSec - 1000)
      const sig = toB64(await signHmac("SHA-256", keyRaw, `svix1.${ts}.${body}`))
      const headers = new Headers({
        "svix-id": "svix1",
        "svix-timestamp": ts,
        "svix-signature": `v1,${sig}`,
      })
      verified = await verifyResendSignature(secret, headers, body)
      const res = await resendWebhook(recorder, { secret })(
        new Request("https://api.test/hooks/resend", { method: "POST", headers, body }),
      )
      status = res.status
    } else if (h.scenario === "twilio-valid" || h.scenario === "twilio-tampered") {
      const authToken = "twilio-secret"
      const url = "https://api.test/hooks/twilio"
      const params = new URLSearchParams({ MessageSid: h.bodyTag, MessageStatus: "delivered" })
      const data = `${url}MessageSid${h.bodyTag}MessageStatusdelivered`
      const sig = toB64(await signHmac("SHA-1", enc.encode(authToken), data))
      const sendParams =
        h.scenario === "twilio-tampered"
          ? new URLSearchParams({ MessageSid: `${h.bodyTag}_x`, MessageStatus: "delivered" })
          : params
      verified = await verifyTwilioSignature(authToken, url, sendParams, sig)
      const res = await twilioWebhook(recorder, { authToken, url })(
        new Request(url, {
          method: "POST",
          headers: { "x-twilio-signature": sig },
          body: sendParams.toString(),
        }),
      )
      status = res.status
    } else if (h.scenario === "meta-get-handshake") {
      const handler = metaWebhook(recorder, { appSecret: "sec", verifyToken: "vtok" })
      const res = await handler(
        new Request(
          "https://api.test/hooks/meta?hub.mode=subscribe&hub.verify_token=vtok&hub.challenge=ch123",
        ),
      )
      status = res.status
      verified = (await res.text()) === "ch123"
    } else {
      const appSecret = "meta-secret"
      const body = JSON.stringify({
        entry: [{ changes: [{ value: { statuses: [{ id: h.bodyTag, status: "delivered" }] } }] }],
      })
      const sig =
        h.scenario === "meta-valid-post"
          ? `sha256=${toHex(await signHmac("SHA-256", enc.encode(appSecret), body))}`
          : "sha256=deadbeef"
      verified = await verifyMetaSignature(appSecret, body, sig)
      const res = await metaWebhook(recorder, { appSecret, verifyToken: "vtok" })(
        new Request("https://api.test/hooks/meta", {
          method: "POST",
          headers: { "x-hub-signature-256": sig },
          body,
        }),
      )
      status = res.status
    }

    observe("whsig", { status, verified, recorded })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "whsig")?.value as WebhookSigExpected | undefined
    if (!got) return violation("whsig", "missing observation", "webhook signatures")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("whsig", "webhook signature verification mismatch", "webhook signatures", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "bad meta signature accepted detected",
      law: "webhook signatures",
      history: { constructed: "meta bad signature rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "whsig"
            ? { ...o, value: { status: 200, verified: true, recorded: true } }
            : o,
        ),
    },
  ],
})

// ── Law 2: Webhook event normalization, suppression, and RFC 8058 unsubscribe ─

type ParseCase =
  | "resend-hard-bounce"
  | "resend-soft-bounce"
  | "twilio-stop-and-start"
  | "twilio-status"
  | "meta-inbound-stop"
  | "unsubscribe-get-safe"
  | "unsubscribe-post"

type ParseHistory = {
  scenario: ParseCase
  postReturnsTrue: boolean
}

type ParseExpected = {
  ok: boolean
}

oracleProperty<ParseHistory, ParseHistory, ParseExpected>({
  id: "server-notify-channels/webhook event normalization, suppression, and RFC 8058 unsubscribe",
  owns: [
    "packages/server/src/notify/webhooks.ts#parseResendEvent",
    "packages/server/src/notify/webhooks.ts#parseTwilioEvent",
    "packages/server/src/notify/webhooks.ts#parseMetaEvent",
    "packages/server/src/notify/webhooks.ts#unsubscribeRoute",
  ],
  law: {
    statement:
      "Resend suppresses only permanent bounces and complaints; Twilio handles STOP/START and status callbacks; Meta normalizes inbound phones with '+' and STOP/START; unsubscribeRoute never mutates on GET and unsubscribes on POST.",
    authority: "packages/server/src/notify/webhooks.ts",
    limits: "Exercises all three providers' event parsers plus RFC 8058 GET/POST.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<ParseCase>(
        "resend-hard-bounce",
        "resend-soft-bounce",
        "twilio-stop-and-start",
        "twilio-status",
        "meta-inbound-stop",
        "unsubscribe-get-safe",
        "unsubscribe-post",
      ),
      postReturnsTrue: fc.boolean(),
    }),
    states: [
      "resend-hard-bounce",
      "resend-soft-bounce",
      "twilio-stop-and-start",
      "twilio-status",
      "meta-inbound-stop",
      "unsubscribe-get-safe",
      "unsubscribe-post",
    ],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "resend permanent bounce suppresses email",
        enters: ["resend-hard-bounce"],
        build: () => ({ scenario: "resend-hard-bounce", postReturnsTrue: true }),
      },
      {
        name: "resend transient bounce does not suppress",
        enters: ["resend-soft-bounce"],
        build: () => ({ scenario: "resend-soft-bounce", postReturnsTrue: true }),
      },
      {
        name: "twilio STOP suppresses and START unsuppresses",
        enters: ["twilio-stop-and-start"],
        build: () => ({ scenario: "twilio-stop-and-start", postReturnsTrue: true }),
      },
      {
        name: "twilio status maps undelivered to failed",
        enters: ["twilio-status"],
        build: () => ({ scenario: "twilio-status", postReturnsTrue: true }),
      },
      {
        name: "meta inbound STOP normalizes phone and suppresses",
        enters: ["meta-inbound-stop"],
        build: () => ({ scenario: "meta-inbound-stop", postReturnsTrue: true }),
      },
      {
        name: "unsubscribe GET never mutates and sanitizes token",
        enters: ["unsubscribe-get-safe"],
        build: () => ({ scenario: "unsubscribe-get-safe", postReturnsTrue: true }),
      },
      {
        name: "unsubscribe POST mutates and returns 200 or 400",
        enters: ["unsubscribe-post"],
        build: () => ({ scenario: "unsubscribe-post", postReturnsTrue: false }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let ok = false
    if (h.scenario === "resend-hard-bounce") {
      const ev = parseResendEvent({
        type: "email.bounced",
        data: { email_id: "e1", to: ["a@b.com"], bounce: { type: "Permanent" } },
      })
      ok =
        ev.length === 1 &&
        ev[0]?.status === "bounced" &&
        ev[0]?.suppress?.reason === "hard_bounce" &&
        ev[0]?.suppress?.address === "a@b.com"
    } else if (h.scenario === "resend-soft-bounce") {
      const ev = parseResendEvent({
        type: "email.bounced",
        data: { email_id: "e2", to: ["a@b.com"], bounce: { type: "Transient" } },
      })
      ok = ev.length === 1 && ev[0]?.status === "bounced" && ev[0]?.suppress === undefined
    } else if (h.scenario === "twilio-stop-and-start") {
      const stop = parseTwilioEvent(new URLSearchParams({ From: "+919876543210", Body: " stop " }))
      const start = parseTwilioEvent(new URLSearchParams({ From: "+919876543210", Body: "UNSTOP" }))
      ok =
        stop[0]?.suppress?.reason === "stop" &&
        start[0]?.unsuppress?.ifReason === "stop" &&
        start[0]?.unsuppress?.channel === "sms"
    } else if (h.scenario === "twilio-status") {
      const ev = parseTwilioEvent(
        new URLSearchParams({ MessageSid: "SM1", MessageStatus: "undelivered" }),
      )
      ok = ev.length === 1 && ev[0]?.providerId === "SM1" && ev[0]?.status === "failed"
    } else if (h.scenario === "meta-inbound-stop") {
      const parsed = parseMetaEvent({
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [{ id: "w1", status: "read", timestamp: "1700000000" }],
                  messages: [{ from: "919876543210", type: "text", text: { body: "STOP" } }],
                },
              },
            ],
          },
        ],
      })
      ok =
        parsed.inbound[0] === "+919876543210" &&
        parsed.events.length === 2 &&
        parsed.events[0]?.status === "opened" &&
        parsed.events[1]?.suppress?.channel === "whatsapp"
    } else if (h.scenario === "unsubscribe-get-safe") {
      let called = false
      const handler = unsubscribeRoute({
        async unsubscribe() {
          called = true
          return true
        },
      })
      const res = await handler(new Request('https://api.test/unsub?token=abc"><script>x</script>'))
      const text = await res.text()
      ok =
        !called &&
        res.status === 200 &&
        !text.includes("<script>") &&
        text.includes('method="post"')
    } else {
      let seenToken = ""
      const handler = unsubscribeRoute({
        async unsubscribe(tok) {
          seenToken = tok
          return h.postReturnsTrue
        },
      })
      const res = await handler(
        new Request("https://api.test/unsub?token=tok_123", { method: "POST" }),
      )
      ok = seenToken === "tok_123" && res.status === (h.postReturnsTrue ? 200 : 400)
    }
    observe("parse", { ok })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "parse")?.value as ParseExpected | undefined
    if (!got) return violation("parse", "missing observation", "webhook parse")
    if (got.ok !== expected.ok) {
      return violation("parse", "webhook normalization/unsubscribe mismatch", "webhook parse", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "unsubscribe GET mutating state detected",
      law: "webhook parse",
      history: { constructed: "unsubscribe GET never mutates and sanitizes token" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "parse" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ── Law 3: Channel senders HTTP retryability, DLT, WhatsApp, devSender ───────

type ChannelCase =
  | "resend-status-retryability"
  | "postmark-error-code"
  | "dlt-india-enforced"
  | "twilio-and-smsSenderFor"
  | "msg91-flow"
  | "whatsapp-window-and-template"
  | "telegram-markdown"
  | "dev-sender-guard"

type ChannelHistory = {
  scenario: ChannelCase
  httpStatus: number
  windowOpen: boolean
}

type ChannelExpected = {
  ok: boolean
}

oracleProperty<ChannelHistory, ChannelHistory, ChannelExpected>({
  id: "server-notify-channels/channel senders HTTP status classification, DLT, WhatsApp window, and devSender guard",
  owns: [
    "packages/server/src/notify/channels.ts#resendSender",
    "packages/server/src/notify/channels.ts#postmarkSender",
    "packages/server/src/notify/channels.ts#assertDlt",
    "packages/server/src/notify/channels.ts#twilioSms",
    "packages/server/src/notify/channels.ts#msg91Sms",
    "packages/server/src/notify/channels.ts#smsSenderFor",
    "packages/server/src/notify/channels.ts#whatsappSender",
    "packages/server/src/notify/channels.ts#telegramSender",
    "packages/server/src/notify/channels.ts#devSender",
  ],
  law: {
    statement:
      "Non-2xx responses become permanent NotifyError for 4xx except 408/429 and retryable otherwise; assertDlt requires DLT ids for +91; whatsappSender sends free text only inside open window and throws WINDOW_CLOSED when closed without template; devSender blocks production/staging.",
    authority: "packages/server/src/notify/channels.ts",
    limits: "Uses injectable fake fetch implementations.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<ChannelCase>(
        "resend-status-retryability",
        "postmark-error-code",
        "dlt-india-enforced",
        "twilio-and-smsSenderFor",
        "msg91-flow",
        "whatsapp-window-and-template",
        "telegram-markdown",
        "dev-sender-guard",
      ),
      httpStatus: fc.constantFrom(400, 404, 408, 422, 429, 500, 503),
      windowOpen: fc.boolean(),
    }),
    states: [
      "resend-status-retryability",
      "postmark-error-code",
      "dlt-india-enforced",
      "twilio-and-smsSenderFor",
      "msg91-flow",
      "whatsapp-window-and-template",
      "telegram-markdown",
      "dev-sender-guard",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "resend classifies 4xx vs 408/429/5xx retryability",
        enters: ["resend-status-retryability"],
        build: () => ({
          scenario: "resend-status-retryability",
          httpStatus: 429,
          windowOpen: false,
        }),
      },
      {
        name: "postmark non-zero ErrorCode throws permanent NotifyError",
        enters: ["postmark-error-code"],
        build: () => ({ scenario: "postmark-error-code", httpStatus: 400, windowOpen: false }),
      },
      {
        name: "assertDlt blocks +91 without DLT ids and allows +1",
        enters: ["dlt-india-enforced"],
        build: () => ({ scenario: "dlt-india-enforced", httpStatus: 400, windowOpen: false }),
      },
      {
        name: "twilioSms and smsSenderFor send form payload",
        enters: ["twilio-and-smsSenderFor"],
        build: () => ({ scenario: "twilio-and-smsSenderFor", httpStatus: 400, windowOpen: false }),
      },
      {
        name: "msg91Sms validates flow id and sends JSON",
        enters: ["msg91-flow"],
        build: () => ({ scenario: "msg91-flow", httpStatus: 400, windowOpen: false }),
      },
      {
        name: "whatsappSender respects window and template fallback",
        enters: ["whatsapp-window-and-template"],
        build: () => ({
          scenario: "whatsapp-window-and-template",
          httpStatus: 400,
          windowOpen: false,
        }),
      },
      {
        name: "telegramSender escapes MarkdownV2 and returns chat:msg id",
        enters: ["telegram-markdown"],
        build: () => ({ scenario: "telegram-markdown", httpStatus: 400, windowOpen: false }),
      },
      {
        name: "devSender throws in production and logs in local",
        enters: ["dev-sender-guard"],
        build: () => ({ scenario: "dev-sender-guard", httpStatus: 400, windowOpen: false }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let ok = false
    if (h.scenario === "resend-status-retryability") {
      const sender = resendSender({
        apiKey: "re_test",
        from: "a@b.com",
        fetch: async () => new Response("err", { status: h.httpStatus }),
      })
      const expectPermanent =
        h.httpStatus >= 400 && h.httpStatus < 500 && h.httpStatus !== 408 && h.httpStatus !== 429
      try {
        await sender.send(
          "u@b.com",
          { subject: "s", html: "<p>x</p>", text: "x", headers: {} },
          { idempotencyKey: "k1" },
        )
      } catch (e) {
        ok =
          e instanceof NotifyError &&
          e.permanent === expectPermanent &&
          e.code === `RESEND_${h.httpStatus}`
      }
    } else if (h.scenario === "postmark-error-code") {
      const sender = postmarkSender({
        serverToken: "pm",
        from: "a@b.com",
        fetch: async () =>
          new Response(JSON.stringify({ MessageID: "m1", ErrorCode: 406 }), { status: 200 }),
      })
      try {
        await sender.send(
          "u@b.com",
          { subject: "s", html: "<p>x</p>", text: "x", headers: {} },
          { idempotencyKey: "k1" },
        )
      } catch (e) {
        ok = e instanceof NotifyError && e.permanent && e.code === "POSTMARK_406"
      }
    } else if (h.scenario === "dlt-india-enforced") {
      let indiaBlocked = false
      try {
        assertDlt("+919876543210", { text: "hi" })
      } catch (e) {
        indiaBlocked = e instanceof NotifyError && e.code === "DLT_REQUIRED" && e.permanent
      }
      assertDlt("+14155552671", { text: "hi" })
      assertDlt("+919876543210", { text: "hi", dltTemplateId: "t1", senderId: "ACMEIN" })
      ok = indiaBlocked
    } else if (h.scenario === "twilio-and-smsSenderFor") {
      let seenBody = ""
      const sms = twilioSms({
        accountSid: "AC1",
        username: "u",
        password: "p",
        from: "+15550001",
        fetch: async (_url, init) => {
          seenBody = String(init?.body ?? "")
          return new Response(JSON.stringify({ sid: "SM99", status: "queued" }), { status: 200 })
        },
      })
      const otpSender = smsSenderFor(sms, { dltTemplateId: "d1", senderId: "ACMEIN" })
      await otpSender.send("+919876543210", "code 123456")
      ok = seenBody.includes("From=ACMEIN") && seenBody.includes("code+123456")
    } else if (h.scenario === "msg91-flow") {
      const sms = msg91Sms({
        authKey: "k",
        fetch: async () =>
          new Response(JSON.stringify({ type: "success", message: "req_1" }), { status: 200 }),
      })
      let missingFlowBlocked = false
      try {
        await sms.send("+14155552671", { text: "hi" }, { idempotencyKey: "k1" })
      } catch (e) {
        missingFlowBlocked = e instanceof NotifyError && e.code === "NO_FLOW_ID"
      }
      const res = await sms.send(
        "+14155552671",
        { text: "hi", providerTemplateId: "flow_1", params: { code: "123" } },
        { idempotencyKey: "k2" },
      )
      ok = missingFlowBlocked && res.id === "req_1"
    } else if (h.scenario === "whatsapp-window-and-template") {
      let sentType = ""
      const wa = whatsappSender({
        accessToken: "tok",
        phoneNumberId: "123",
        apiVersion: "v23.0",
        isWindowOpen: async () => h.windowOpen,
        fetch: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as { type?: string }
          sentType = body.type ?? ""
          return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 })
        },
      })
      if (h.windowOpen) {
        const r = await wa.send("+919876543210", { text: "hello" }, { idempotencyKey: "k1" })
        ok = sentType === "text" && r.id === "wamid.1"
      } else {
        let closedBlocked = false
        try {
          await wa.send("+919876543210", { text: "hello" }, { idempotencyKey: "k1" })
        } catch (e) {
          closedBlocked = e instanceof NotifyError && e.code === "WINDOW_CLOSED" && e.permanent
        }
        const r = await wa.send(
          "+919876543210",
          { template: { name: "otp", language: "en", params: ["123"] } },
          { idempotencyKey: "k2" },
        )
        ok = closedBlocked && sentType === "template" && r.id === "wamid.1"
      }
    } else if (h.scenario === "telegram-markdown") {
      let sentText = ""
      const tg = telegramSender({
        botToken: "123:abc",
        fetch: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string }
          sentText = body.text ?? ""
          return new Response(JSON.stringify({ result: { message_id: 77 } }), { status: 200 })
        },
      })
      const r = await tg.send(
        "chat_1",
        { title: "Order #1.0", body: "a_b" },
        { idempotencyKey: "k1" },
      )
      ok = r.id === "chat_1:77" && sentText.includes("\\.") && sentText.includes("\\_")
    } else {
      let prodThrew = false
      try {
        devSender("email", { appEnv: "production" })
      } catch {
        prodThrew = true
      }
      const logs: string[] = []
      const local = devSender("email", { appEnv: "local", log: (l) => logs.push(l) })
      await local.send(
        "a@b.com",
        { subject: "hi", html: "<p>secret</p>", text: "hi", headers: {} },
        { idempotencyKey: "k1" },
      )
      ok = prodThrew && logs.length === 1 && Boolean(logs[0]?.includes("[html omitted]"))
    }
    observe("chan", { ok })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "chan")?.value as ChannelExpected | undefined
    if (!got) return violation("chan", "missing observation", "notify channels")
    if (got.ok !== expected.ok) {
      return violation("chan", "channel sender behavior mismatch", "notify channels", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "429 mistakenly treated as permanent error detected",
      law: "notify channels",
      history: { constructed: "resend classifies 4xx vs 408/429/5xx retryability" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "chan" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ── Law 4: Push fan-out, dead subscription pruning, and Expo batching ────────

type PushFanoutCase =
  | "isGone-null-safe"
  | "pusher-prunes-gone-keeps-transient"
  | "pushSender-empty-and-ok"
  | "expo-batches-and-prunes"

type PushFanoutHistory = {
  scenario: PushFanoutCase
  tokenCount: number
}

type PushFanoutExpected = {
  ok: boolean
}

const dummySub = (id: string): PushSubscription => ({
  id,
  endpoint: `https://push.test/${id}`,
  keys: { p256dh: "k", auth: "a" },
})

oracleProperty<PushFanoutHistory, PushFanoutHistory, PushFanoutExpected>({
  id: "server-notify-channels/push fan-out, dead subscription pruning, and Expo batching",
  owns: [
    "packages/server/src/notify/push.ts#isGone",
    "packages/server/src/notify/push.ts#createPusher",
    "packages/server/src/notify/channels.ts#pushSender",
    "packages/server/src/notify/channels.ts#expoPushSender",
  ],
  law: {
    statement:
      "isGone returns true iff status/statusCode is 404 or 410 and never throws on null/undefined; createPusher.sendTo never throws and prunes only 404/410; pushSender handles empty/ok; expoPushSender batches by 100 and prunes DeviceNotRegistered.",
    authority: "packages/server/src/notify/push.ts and packages/server/src/notify/channels.ts",
    limits: "Uses injectable fake push senders and fetch.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<PushFanoutCase>(
        "isGone-null-safe",
        "pusher-prunes-gone-keeps-transient",
        "pushSender-empty-and-ok",
        "expo-batches-and-prunes",
      ),
      tokenCount: fc.constantFrom(2, 105),
    }),
    states: [
      "isGone-null-safe",
      "pusher-prunes-gone-keeps-transient",
      "pushSender-empty-and-ok",
      "expo-batches-and-prunes",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "isGone handles 404/410 and null safely",
        enters: ["isGone-null-safe"],
        build: () => ({ scenario: "isGone-null-safe", tokenCount: 2 }),
      },
      {
        name: "createPusher prunes 404/410 and keeps 500",
        enters: ["pusher-prunes-gone-keeps-transient"],
        build: () => ({ scenario: "pusher-prunes-gone-keeps-transient", tokenCount: 2 }),
      },
      {
        name: "pushSender throws NO_SUBSCRIPTIONS on empty and succeeds on delivery",
        enters: ["pushSender-empty-and-ok"],
        build: () => ({ scenario: "pushSender-empty-and-ok", tokenCount: 2 }),
      },
      {
        name: "expoPushSender batches by 100 and removes dead tokens",
        enters: ["expo-batches-and-prunes"],
        build: () => ({ scenario: "expo-batches-and-prunes", tokenCount: 105 }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let ok = false
    if (h.scenario === "isGone-null-safe") {
      ok =
        isGone({ statusCode: 404 }) &&
        isGone({ status: 410 }) &&
        !isGone({ statusCode: 500 }) &&
        !isGone(null) &&
        !isGone(undefined) &&
        !isGone("err")
    } else if (h.scenario === "pusher-prunes-gone-keeps-transient") {
      const pruned: string[] = []
      const events: string[] = []
      const pusher = createPusher({
        async send(sub) {
          if (sub.id === "gone") throw Object.assign(new Error("gone"), { statusCode: 410 })
          if (sub.id === "transient") throw Object.assign(new Error("500"), { statusCode: 500 })
          if (sub.id === "nullerr") throw null
        },
        async removeSubscription(id) {
          pruned.push(id)
        },
        onEvent(evt) {
          events.push(evt)
        },
      })
      const sent = await pusher.sendTo(
        [dummySub("ok"), dummySub("gone"), dummySub("transient"), dummySub("nullerr")],
        { title: "t", message: "m" },
      )
      ok =
        sent === 1 &&
        pruned.length === 1 &&
        pruned[0] === "gone" &&
        events.includes("push.pruned") &&
        events.includes("push.failed")
    } else if (h.scenario === "pushSender-empty-and-ok") {
      let emptyErr = false
      const emptySender = pushSender({
        send: async () => {},
        subscriptions: async () => [],
        removeSubscription: async () => {},
      })
      try {
        await emptySender.send("u1", { title: "t", body: "b" }, { idempotencyKey: "k1" })
      } catch (e) {
        emptyErr = e instanceof NotifyError && e.code === "NO_SUBSCRIPTIONS" && e.permanent
      }
      const okSender = pushSender({
        send: async () => {},
        subscriptions: async () => [dummySub("s1")],
        removeSubscription: async () => {},
      })
      const res = await okSender.send("u1", { title: "t", body: "b" }, { idempotencyKey: "k2" })
      ok = emptyErr && res.status === "sent"
    } else {
      const tokens = Array.from({ length: h.tokenCount }, (_, i) => `ExponentPushToken[${i}]`)
      const removed: string[] = []
      let batchCalls = 0
      const sender = expoPushSender({
        tokens: async () => tokens,
        removeToken: async (tok) => {
          removed.push(tok)
        },
        fetch: async (_url, init) => {
          batchCalls++
          const reqBody = JSON.parse(String(init?.body ?? "[]")) as Array<{ to: string }>
          const data = reqBody.map((item, idx) =>
            idx === 0 && item.to === "ExponentPushToken[0]"
              ? { status: "error", details: { error: "DeviceNotRegistered" } }
              : { status: "ok", id: `ticket-${item.to}` },
          )
          return new Response(JSON.stringify({ data }), { status: 200 })
        },
      })
      const res = await sender.send(
        "u1",
        { title: "t", body: "b", url: "/x" },
        { idempotencyKey: "k1" },
      )
      const expectedBatches = Math.ceil(h.tokenCount / 100)
      ok =
        batchCalls === expectedBatches &&
        removed.length === 1 &&
        removed[0] === "ExponentPushToken[0]" &&
        res.id === "ticket-ExponentPushToken[1]"
    }
    observe("push", { ok })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "push")?.value as PushFanoutExpected | undefined
    if (!got) return violation("push", "missing observation", "push fanout")
    if (got.ok !== expected.ok) {
      return violation("push", "push fanout/pruning mismatch", "push fanout", { got, expected })
    }
    return pass
  },
  calibrations: [
    {
      name: "dead 410 subscription not pruned detected",
      law: "push fanout",
      history: { constructed: "createPusher prunes 404/410 and keeps 500" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "push" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ── Law 5: Web Crypto push encryption (RFC 8291), VAPID JWT, base64url ───────

type CryptoPushCase =
  | "b64url-roundtrip"
  | "aes128gcm-decrypt-roundtrip"
  | "aes128gcm-rejects-oversize"
  | "vapid-jwt-verifies"
  | "webCryptoPushSender-statusCode"

type CryptoPushHistory = {
  scenario: CryptoPushCase
  message: string
}

type CryptoPushExpected = {
  ok: boolean
}

async function generateP256Pair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey)
  return {
    publicKey: b64urlEncode(pubRaw),
    privateKey: jwk.d ?? "",
    pair,
    pubRaw,
  }
}

async function decryptAes128gcm(
  body: Uint8Array<ArrayBuffer>,
  uaPrivate: CryptoKey,
  uaPublic: Uint8Array<ArrayBuffer>,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const salt = body.slice(0, 16)
  const idLen = body[20] ?? 0
  const asPublic = body.slice(21, 21 + idLen)
  const cipher = body.slice(21 + idLen)

  const asKey = await crypto.subtle.importKey(
    "raw",
    asPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  )
  const ecdh = await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaPrivate, 256)
  const hkdf = async (
    ikm: ArrayBuffer | Uint8Array<ArrayBuffer>,
    s: Uint8Array<ArrayBuffer>,
    info: Uint8Array<ArrayBuffer>,
    len: number,
  ) => {
    const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"])
    return new Uint8Array(
      await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, k, len * 8),
    )
  }
  const keyInfo = new Uint8Array(14 + uaPublic.length + asPublic.length)
  keyInfo.set(enc.encode("WebPush: info\0"), 0)
  keyInfo.set(uaPublic, 14)
  keyInfo.set(asPublic, 14 + uaPublic.length)

  const ikm = await hkdf(ecdh, authSecret, keyInfo, 32)
  const cek = await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16)
  const nonce = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12)
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"])
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, cipher),
  )
  return padded.slice(0, padded.length - 1)
}

oracleProperty<CryptoPushHistory, CryptoPushHistory, CryptoPushExpected>({
  id: "server-notify-channels/Web Crypto push encryption (RFC 8291), VAPID JWT (RFC 8292), and base64url roundtrip",
  owns: [
    "packages/server/src/notify/push.ts#b64urlDecode",
    "packages/server/src/notify/push.ts#b64urlEncode",
    "packages/server/src/notify/push.ts#encryptAes128gcm",
    "packages/server/src/notify/push.ts#vapidJwt",
    "packages/server/src/notify/push.ts#webCryptoPushSender",
  ],
  law: {
    statement:
      "b64urlEncode/Decode roundtrip cleanly; encryptAes128gcm rejects oversize payloads and produces RFC 8291 ciphertext that decrypts to exact plaintext; vapidJwt produces a valid ES256 JWT; webCryptoPushSender sends required headers and throws statusCode on non-2xx.",
    authority: "packages/server/src/notify/push.ts",
    limits: "Uses Web Crypto P-256 keys generated per test run.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<CryptoPushCase>(
        "b64url-roundtrip",
        "aes128gcm-decrypt-roundtrip",
        "aes128gcm-rejects-oversize",
        "vapid-jwt-verifies",
        "webCryptoPushSender-statusCode",
      ),
      message: fc.constantFrom("hello push", '{"title":"Alert","message":"Hi"}', ""),
    }),
    states: [
      "b64url-roundtrip",
      "aes128gcm-decrypt-roundtrip",
      "aes128gcm-rejects-oversize",
      "vapid-jwt-verifies",
      "webCryptoPushSender-statusCode",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "base64url roundtrips arbitrary bytes",
        enters: ["b64url-roundtrip"],
        build: () => ({ scenario: "b64url-roundtrip", message: "hello push" }),
      },
      {
        name: "aes128gcm decrypts to exact plaintext",
        enters: ["aes128gcm-decrypt-roundtrip"],
        build: () => ({
          scenario: "aes128gcm-decrypt-roundtrip",
          message: '{"title":"Alert","message":"Hi"}',
        }),
      },
      {
        name: "aes128gcm rejects payload over 3993 bytes",
        enters: ["aes128gcm-rejects-oversize"],
        build: () => ({ scenario: "aes128gcm-rejects-oversize", message: "" }),
      },
      {
        name: "vapidJwt verifies with ES256 public key",
        enters: ["vapid-jwt-verifies"],
        build: () => ({ scenario: "vapid-jwt-verifies", message: "hello push" }),
      },
      {
        name: "webCryptoPushSender throws statusCode on 410",
        enters: ["webCryptoPushSender-statusCode"],
        build: () => ({ scenario: "webCryptoPushSender-statusCode", message: "hello push" }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let ok = false
    if (h.scenario === "b64url-roundtrip") {
      const bytes = new Uint8Array([0, 251, 255, 62, 63, ...enc.encode(h.message)])
      const encoded = b64urlEncode(bytes)
      const decoded = b64urlDecode(encoded)
      ok =
        !encoded.includes("+") &&
        !encoded.includes("/") &&
        !encoded.includes("=") &&
        decoded.length === bytes.length &&
        decoded.every((b, i) => b === bytes[i])
    } else if (h.scenario === "aes128gcm-decrypt-roundtrip") {
      const ua = await generateP256Pair()
      const auth = crypto.getRandomValues(new Uint8Array(16))
      const plaintext = enc.encode(h.message)
      const encrypted = await encryptAes128gcm(plaintext, {
        p256dh: ua.publicKey,
        auth: b64urlEncode(auth),
      })
      const decrypted = await decryptAes128gcm(encrypted, ua.pair.privateKey, ua.pubRaw, auth)
      ok = new TextDecoder().decode(decrypted) === h.message
    } else if (h.scenario === "aes128gcm-rejects-oversize") {
      const ua = await generateP256Pair()
      const auth = crypto.getRandomValues(new Uint8Array(16))
      try {
        await encryptAes128gcm(new Uint8Array(3994), {
          p256dh: ua.publicKey,
          auth: b64urlEncode(auth),
        })
      } catch {
        ok = true
      }
    } else if (h.scenario === "vapid-jwt-verifies") {
      const vapid = await generateP256Pair()
      const nowMs = 1_700_000_000_000
      const jwt = await vapidJwt(
        {
          subject: "mailto:ops@acme.test",
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        },
        "https://fcm.googleapis.com/fcm/send/abc",
        nowMs,
      )
      const parts = jwt.split(".")
      const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1] ?? ""))) as {
        aud?: string
        exp?: number
        sub?: string
      }
      const verifyKey = await crypto.subtle.importKey(
        "raw",
        vapid.pubRaw,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      )
      const sigValid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        verifyKey,
        b64urlDecode(parts[2] ?? ""),
        enc.encode(`${parts[0]}.${parts[1]}`),
      )
      ok =
        sigValid &&
        payload.aud === "https://fcm.googleapis.com" &&
        payload.exp === Math.floor(nowMs / 1000) + 12 * 3600 &&
        payload.sub === "mailto:ops@acme.test"
    } else {
      const ua = await generateP256Pair()
      const vapid = await generateP256Pair()
      const auth = crypto.getRandomValues(new Uint8Array(16))
      let seenAuth = ""
      let seenEnc = ""
      const sender = webCryptoPushSender({
        vapid: {
          subject: "mailto:ops@acme.test",
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        },
        urgency: "high",
        fetch: async (_url, init) => {
          const headers = init?.headers as Record<string, string>
          seenAuth = headers?.Authorization ?? ""
          seenEnc = headers?.["Content-Encoding"] ?? ""
          return new Response("gone", { status: 410 })
        },
      })
      try {
        await sender(
          {
            id: "s1",
            endpoint: "https://fcm.googleapis.com/fcm/send/xyz",
            keys: { p256dh: ua.publicKey, auth: b64urlEncode(auth) },
          },
          h.message,
        )
      } catch (e) {
        ok = isGone(e) && seenAuth.startsWith("vapid t=") && seenEnc === "aes128gcm"
      }
    }
    observe("cp", { ok })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "cp")?.value as CryptoPushExpected | undefined
    if (!got) return violation("cp", "missing observation", "web crypto push")
    if (got.ok !== expected.ok) {
      return violation("cp", "Web Crypto push invariant failed", "web crypto push", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "aes128gcm decryption mismatch detected",
      law: "web crypto push",
      history: { constructed: "aes128gcm decrypts to exact plaintext" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "cp" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})
