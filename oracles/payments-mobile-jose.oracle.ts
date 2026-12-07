/**
 * This oracle owns `@dobbykit/payments`'s Web Crypto JOSE/X.509 layer (`jose.ts`) and its mobile
 * & regional gateway adapters (`appstore.ts`, `googleplay.ts`, `cashfree.ts`).
 * Owns: packages/payments/src/jose.ts#b64urlEncode, packages/payments/src/jose.ts#b64Decode, packages/payments/src/jose.ts#pemToDer, packages/payments/src/jose.ts#signJwt, packages/payments/src/jose.ts#decodeJws, packages/payments/src/jose.ts#verifyJws, packages/payments/src/jose.ts#parseCert, packages/payments/src/jose.ts#certKey, packages/payments/src/jose.ts#verifyChain, packages/payments/src/gateways/appstore.ts#checkConsumptionRequest, packages/payments/src/gateways/appstore.ts#toAppStorePayment, packages/payments/src/gateways/appstore.ts#appstore, packages/payments/src/gateways/googleplay.ts#toGooglePlayPayment, packages/payments/src/gateways/googleplay.ts#toGooglePlaySubscription, packages/payments/src/gateways/googleplay.ts#googleplay, packages/payments/src/gateways/cashfree.ts#cashfree
 *
 * ```ts
 * b64Decode(b64urlEncode(bytes))                       // -> exact byte round-trip
 * await verifyChain([leaf, mid, root], opts)           // -> leaf Cert or throws BAD_SIGNATURE
 * checkConsumptionRequest({ customerConsented: false }) // -> throws BAD_INPUT
 * toGooglePlayPayment({ total: { units: "9", nanos: 990000000, currencyCode: "USD" } }).amount // -> 999
 * cashfreeGw.verifyWebhook(tamperedReq)                // -> throws BAD_SIGNATURE
 * ```
 *
 * Laws.
 * `jose encoding, JWT/JWS, and x5c chain verification`: `b64urlEncode`/`b64Decode` round-trip
 * arbitrary bytes without padding; `pemToDer` strips PEM armor and literal `\n`; `signJwt` ->
 * `decodeJws` -> `verifyJws` succeeds for ES256/RS256 and rejects tampered inputs; `verifyChain`
 * accepts valid 3-cert ECDSA chains up to a pinned root and rejects untrusted roots, expired
 * certs, missing leaf/intermediate OIDs, non-CA intermediates, tampered signatures, or wrong
 * chain lengths with `BAD_SIGNATURE`.
 * `appstore consumption validation, payment mapping, and JWS webhooks`: `checkConsumptionRequest`
 * enforces consent, valid deliveryStatus, integer percentage bounds, zero percentage unless
 * DELIVERED, and omits percentage with GRANT_PRORATED; `toAppStorePayment` converts milliunits
 * and distinguishes full/prorated refunds from family/assignment revokes; `appstore.verifyWebhook`
 * verifies x5c-chained ES256 payloads and enforces environment, bundleId, and appAppleId.
 * `googleplay normalization, guards, and OIDC webhooks`: `toGooglePlayPayment` converts protobuf
 * Money strings without float drift and sums only `PROCESSED_SUCCESSFULLY` partial refunds;
 * `toGooglePlaySubscription` maps states, free trials, grace period, and max expiry; `googleplay`
 * rejects immediate cancel with `UNSUPPORTED` and verifies RS256 OIDC push tokens + packageName.
 * `cashfree webhook HMAC and pre-network guards`: `cashfree.verifyWebhook` verifies Base64
 * HMAC-SHA256 of `timestamp + rawBody` across ms/s timestamps and normalizes PG/subscription/
 * payout/dispute events; pre-network guards reject missing phone/customer, `atPeriodEnd` cancel,
 * and invalid `transfer_id` with `BAD_INPUT` and zero network calls.
 *
 * Authority: `packages/payments/src/jose.ts`, `packages/payments/src/gateways/{appstore,googleplay,cashfree}.ts`.
 *
 * Limits: runs offline using deterministic Web Crypto keypairs, minimal DER X.509 v3 builders,
 * and stubbed `fetch`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { PaymentsError } from "../packages/payments/src/errors.ts"
import {
  appstore,
  type ConsumptionDeliveryStatus,
  type ConsumptionRequest,
  checkConsumptionRequest,
  toAppStorePayment,
} from "../packages/payments/src/gateways/appstore.ts"
import { cashfree } from "../packages/payments/src/gateways/cashfree.ts"
import {
  googleplay,
  toGooglePlayPayment,
  toGooglePlaySubscription,
} from "../packages/payments/src/gateways/googleplay.ts"
import { hmac, minorDigits } from "../packages/payments/src/http.ts"
import {
  b64Decode,
  b64urlEncode,
  certKey,
  decodeJws,
  parseCert,
  pemToDer,
  signJwt,
  verifyChain,
  verifyJws,
} from "../packages/payments/src/jose.ts"

// ---------------------------------------------------------------- Shared crypto / DER helpers

const LEAF_OID = "1.2.840.113635.100.6.11.1"
const WWDR_OID = "1.2.840.113635.100.6.2.1"
const BASIC_CONSTRAINTS_OID = "2.5.29.19"
const ECDSA_SHA256_OID = "1.2.840.10045.4.3.2"

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((s, c) => s + c.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.length
  }
  return out
}

function derLen(n: number): Uint8Array<ArrayBuffer> {
  if (n < 128) return new Uint8Array([n])
  const bytes: number[] = []
  let v = n
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v >>= 8
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes])
}

function derTlv(tag: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  return concatBytes(new Uint8Array([tag]), derLen(body.length), body)
}

function derInt(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  let start = 0
  while (start < bytes.length - 1 && bytes[start] === 0) start++
  const trimmed = bytes.subarray(start)
  const needsPad = (trimmed[0] ?? 0) >= 0x80
  return derTlv(0x02, needsPad ? concatBytes(new Uint8Array([0]), trimmed) : trimmed)
}

function derOid(dotted: string): Uint8Array<ArrayBuffer> {
  const parts = dotted.split(".").map(Number)
  const first = (parts[0] ?? 0) * 40 + (parts[1] ?? 0)
  const body: number[] = [first]
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i] ?? 0
    const enc: number[] = [v & 0x7f]
    v = Math.floor(v / 128)
    while (v > 0) {
      enc.unshift(0x80 | (v & 0x7f))
      v = Math.floor(v / 128)
    }
    body.push(...enc)
  }
  return derTlv(0x06, new Uint8Array(body))
}

function derUtcTime(ms: number): Uint8Array<ArrayBuffer> {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  const s = `${pad(d.getUTCFullYear() % 100)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  return derTlv(0x17, new TextEncoder().encode(s))
}

function rawEcdsaToDerSig(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const half = raw.length / 2
  const r = derInt(raw.subarray(0, half))
  const s = derInt(raw.subarray(half))
  return derTlv(0x30, concatBytes(r, s))
}

function toBase64(bytes: Uint8Array): string {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

async function buildX509Cert(opts: {
  subjectPub: CryptoKey
  issuerPriv: CryptoKey
  notBefore: number
  notAfter: number
  extensions: Array<{ oid: string; value: Uint8Array }>
  corruptSig?: boolean
}): Promise<Uint8Array<ArrayBuffer>> {
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", opts.subjectPub))
  const algSeq = derTlv(0x30, derOid(ECDSA_SHA256_OID))
  const version = derTlv(0xa0, derInt(new Uint8Array([2])))
  const serial = derInt(new Uint8Array([1]))
  const emptyName = derTlv(0x30, new Uint8Array([]))
  const validity = derTlv(0x30, concatBytes(derUtcTime(opts.notBefore), derUtcTime(opts.notAfter)))
  const extItems = opts.extensions.map((e) =>
    derTlv(0x30, concatBytes(derOid(e.oid), derTlv(0x04, e.value))),
  )
  const extWrap = derTlv(0xa3, derTlv(0x30, concatBytes(...extItems)))
  const tbs = derTlv(
    0x30,
    concatBytes(version, serial, algSeq, emptyName, validity, emptyName, spki, extWrap),
  )
  const rawSig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, opts.issuerPriv, tbs),
  )
  if (opts.corruptSig && rawSig.length > 0) {
    rawSig[0] = (rawSig[0] ?? 0) ^ 0xff
  }
  const derSig = rawEcdsaToDerSig(rawSig)
  const sigBitString = derTlv(0x03, concatBytes(new Uint8Array([0]), derSig))
  return derTlv(0x30, concatBytes(tbs, algSeq, sigBitString))
}

type CryptoFixture = {
  ecLeaf: CryptoKeyPair
  ecMid: CryptoKeyPair
  ecRoot: CryptoKeyPair
  rsaPair: CryptoKeyPair
  rsaJwk: JsonWebKey
  ecLeafPkcs8Pem: string
  rsaPkcs8Pem: string
  validChainB64: [string, string, string]
  rootFp: string
  notBefore: number
  notAfter: number
  validAt: number
}

let fixturePromise: Promise<CryptoFixture> | undefined
function getFixture(): Promise<CryptoFixture> {
  if (!fixturePromise) {
    fixturePromise = (async () => {
      const genEc = () =>
        crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
      const [ecLeaf, ecMid, ecRoot, rsaPair] = await Promise.all([
        genEc(),
        genEc(),
        genEc(),
        crypto.subtle.generateKey(
          {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
          },
          true,
          ["sign", "verify"],
        ),
      ])
      const rsaJwk = await crypto.subtle.exportKey("jwk", rsaPair.publicKey)
      const ecPkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", ecLeaf.privateKey))
      const rsaPkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", rsaPair.privateKey))
      const ecLeafPkcs8Pem = `-----BEGIN PRIVATE KEY-----\n${toBase64(ecPkcs8)}\n-----END PRIVATE KEY-----`
      const rsaPkcs8Pem = `-----BEGIN PRIVATE KEY-----\n${toBase64(rsaPkcs8)}\n-----END PRIVATE KEY-----`

      const notBefore = Date.UTC(2025, 0, 1)
      const notAfter = Date.UTC(2028, 0, 1)
      const validAt = Date.UTC(2026, 6, 1)
      const caExt = derTlv(0x30, derTlv(0x01, new Uint8Array([0xff])))
      const nullVal = new Uint8Array([0x05, 0x00])

      const rootDer = await buildX509Cert({
        subjectPub: ecRoot.publicKey,
        issuerPriv: ecRoot.privateKey,
        notBefore,
        notAfter,
        extensions: [{ oid: BASIC_CONSTRAINTS_OID, value: caExt }],
      })
      const midDer = await buildX509Cert({
        subjectPub: ecMid.publicKey,
        issuerPriv: ecRoot.privateKey,
        notBefore,
        notAfter,
        extensions: [
          { oid: BASIC_CONSTRAINTS_OID, value: caExt },
          { oid: WWDR_OID, value: nullVal },
        ],
      })
      const leafDer = await buildX509Cert({
        subjectPub: ecLeaf.publicKey,
        issuerPriv: ecMid.privateKey,
        notBefore,
        notAfter,
        extensions: [{ oid: LEAF_OID, value: nullVal }],
      })
      const rootFp = await sha256Hex(rootDer)
      return {
        ecLeaf,
        ecMid,
        ecRoot,
        rsaPair,
        rsaJwk,
        ecLeafPkcs8Pem,
        rsaPkcs8Pem,
        validChainB64: [toBase64(leafDer), toBase64(midDer), toBase64(rootDer)],
        rootFp,
        notBefore,
        notAfter,
        validAt,
      }
    })()
  }
  return fixturePromise
}

// ---------------------------------------------------------------- Property 1: jose.ts

type JoseCase =
  | "b64-pem-roundtrip"
  | "jwt-es256-ok"
  | "jwt-rs256-ok"
  | "jwt-tampered"
  | "jws-malformed"
  | "chain-valid"
  | "chain-untrusted-root"
  | "chain-expired"
  | "chain-missing-leaf-oid"
  | "chain-non-ca-mid"
  | "chain-bad-sig"
  | "chain-wrong-len"

type JoseHistory = {
  kind: JoseCase
  bytes: number[]
  claimVal: number
}

oracleProperty({
  id: "payments-mobile-jose/jose encoding, JWT/JWS roundtrip, and x5c chain verification",
  owns: [
    "packages/payments/src/jose.ts#b64urlEncode",
    "packages/payments/src/jose.ts#b64Decode",
    "packages/payments/src/jose.ts#pemToDer",
    "packages/payments/src/jose.ts#signJwt",
    "packages/payments/src/jose.ts#decodeJws",
    "packages/payments/src/jose.ts#verifyJws",
    "packages/payments/src/jose.ts#parseCert",
    "packages/payments/src/jose.ts#certKey",
    "packages/payments/src/jose.ts#verifyChain",
  ],
  law: {
    statement:
      "b64urlEncode/b64Decode and pemToDer round-trip arbitrary bytes cleanly; signJwt/decodeJws/verifyJws verify valid ES256 and RS256 tokens and reject tampered or malformed JWS; parseCert/certKey/verifyChain accept valid 3-cert ECDSA chains up to a pinned root and reject untrusted roots, expired windows, missing extensions, non-CA intermediates, bad signatures, or wrong chain lengths with BAD_SIGNATURE.",
    authority: "packages/payments/src/jose.ts",
    limits: "Uses Web Crypto ECDSA P-256 and RSASSA-PKCS1-v1_5 2048-bit keys with DER X.509 v3.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<JoseCase>(
        "b64-pem-roundtrip",
        "jwt-es256-ok",
        "jwt-rs256-ok",
        "jwt-tampered",
        "jws-malformed",
        "chain-valid",
        "chain-untrusted-root",
        "chain-expired",
        "chain-missing-leaf-oid",
        "chain-non-ca-mid",
        "chain-bad-sig",
        "chain-wrong-len",
      ),
      bytes: fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 32 }),
      claimVal: fc.integer({ min: 1, max: 10000 }),
    }),
    states: [
      "b64-pem-ok",
      "jwt-valid",
      "jwt-rejected",
      "chain-ok",
      "chain-untrusted",
      "chain-expired",
      "chain-ext-fail",
      "chain-sig-fail",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "base64url and pem roundtrip with special byte values",
        enters: ["b64-pem-ok"],
        build: (): JoseHistory => ({
          kind: "b64-pem-roundtrip",
          bytes: [0xfb, 0xff, 0xfe, 0x00, 0x3e, 0x3f],
          claimVal: 1,
        }),
      },
      {
        name: "ES256 JWT signs and verifies",
        enters: ["jwt-valid"],
        build: (): JoseHistory => ({ kind: "jwt-es256-ok", bytes: [1, 2, 3], claimVal: 42 }),
      },
      {
        name: "RS256 JWT signs and verifies",
        enters: ["jwt-valid"],
        build: (): JoseHistory => ({ kind: "jwt-rs256-ok", bytes: [4, 5, 6], claimVal: 99 }),
      },
      {
        name: "tampered JWT fails verification",
        enters: ["jwt-rejected"],
        build: (): JoseHistory => ({ kind: "jwt-tampered", bytes: [7, 8], claimVal: 7 }),
      },
      {
        name: "malformed JWS throws BAD_SIGNATURE",
        enters: ["jwt-rejected"],
        build: (): JoseHistory => ({ kind: "jws-malformed", bytes: [9], claimVal: 3 }),
      },
      {
        name: "valid 3-cert x5c chain verifies and leaf certKey verifies JWS",
        enters: ["chain-ok"],
        build: (): JoseHistory => ({ kind: "chain-valid", bytes: [1], claimVal: 10 }),
      },
      {
        name: "untrusted root rejected",
        enters: ["chain-untrusted"],
        build: (): JoseHistory => ({ kind: "chain-untrusted-root", bytes: [1], claimVal: 11 }),
      },
      {
        name: "expired chain rejected",
        enters: ["chain-expired"],
        build: (): JoseHistory => ({ kind: "chain-expired", bytes: [1], claimVal: 12 }),
      },
      {
        name: "missing leaf OID rejected",
        enters: ["chain-ext-fail"],
        build: (): JoseHistory => ({ kind: "chain-missing-leaf-oid", bytes: [1], claimVal: 13 }),
      },
      {
        name: "non-CA intermediate rejected",
        enters: ["chain-ext-fail"],
        build: (): JoseHistory => ({ kind: "chain-non-ca-mid", bytes: [1], claimVal: 14 }),
      },
      {
        name: "tampered leaf cert signature rejected",
        enters: ["chain-sig-fail"],
        build: (): JoseHistory => ({ kind: "chain-bad-sig", bytes: [1], claimVal: 15 }),
      },
      {
        name: "wrong chain length rejected",
        enters: ["chain-sig-fail"],
        build: (): JoseHistory => ({ kind: "chain-wrong-len", bytes: [1], claimVal: 16 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    shouldPass:
      h.kind === "b64-pem-roundtrip" ||
      h.kind === "jwt-es256-ok" ||
      h.kind === "jwt-rs256-ok" ||
      h.kind === "chain-valid",
  }),
  reached: (h) => {
    switch (h.kind) {
      case "b64-pem-roundtrip":
        return ["b64-pem-ok"]
      case "jwt-es256-ok":
      case "jwt-rs256-ok":
        return ["jwt-valid"]
      case "jwt-tampered":
      case "jws-malformed":
        return ["jwt-rejected"]
      case "chain-valid":
        return ["chain-ok"]
      case "chain-untrusted-root":
        return ["chain-untrusted"]
      case "chain-expired":
        return ["chain-expired"]
      case "chain-missing-leaf-oid":
      case "chain-non-ca-mid":
        return ["chain-ext-fail"]
      case "chain-bad-sig":
      case "chain-wrong-len":
        return ["chain-sig-fail"]
    }
  },
  driver: async (h, observe) => {
    const f = await getFixture()
    if (h.kind === "b64-pem-roundtrip") {
      const raw = new Uint8Array(h.bytes)
      const encoded = b64urlEncode(raw)
      const decoded = b64Decode(encoded)
      const noPaddingOrSlash = !/[+/=]/.test(encoded)
      const pem = `-----BEGIN TEST-----\\n${toBase64(raw)}\\n-----END TEST-----`
      const der = pemToDer(pem)
      const b64Eq = decoded.length === raw.length && decoded.every((b, i) => b === raw[i])
      const pemEq = der.length === raw.length && der.every((b, i) => b === raw[i])
      observe("jose", { ok: noPaddingOrSlash && b64Eq && pemEq, code: undefined })
      return
    }
    if (h.kind === "jwt-es256-ok" || h.kind === "jwt-rs256-ok") {
      const isEc = h.kind === "jwt-es256-ok"
      const pair = isEc ? f.ecLeaf : f.rsaPair
      const token = await signJwt(
        { alg: isEc ? "ES256" : "RS256", typ: "JWT" },
        { n: h.claimVal },
        pair.privateKey,
      )
      const decoded = decodeJws(token)
      const verified = await verifyJws(decoded, pair.publicKey)
      observe("jose", {
        ok: verified && decoded.payload.n === h.claimVal,
        code: undefined,
      })
      return
    }
    if (h.kind === "jwt-tampered") {
      const token = await signJwt({ alg: "ES256" }, { n: h.claimVal }, f.ecLeaf.privateKey)
      const parts = token.split(".")
      const tampered = `${parts[0]}.${b64urlEncode(JSON.stringify({ n: h.claimVal + 1 }))}.${parts[2]}`
      const decoded = decodeJws(tampered)
      const verified = await verifyJws(decoded, f.ecLeaf.publicKey)
      observe("jose", { ok: verified, code: verified ? undefined : "BAD_SIGNATURE" })
      return
    }
    if (h.kind === "jws-malformed") {
      try {
        decodeJws("not.a.valid.jws.token")
        observe("jose", { ok: true, code: undefined })
      } catch (e) {
        observe("jose", {
          ok: false,
          code: e instanceof PaymentsError ? e.code : "OTHER",
        })
      }
      return
    }
    if (h.kind === "chain-valid") {
      const leaf = await verifyChain(f.validChainB64, {
        roots: [f.rootFp],
        leafOid: LEAF_OID,
        intermediateOid: WWDR_OID,
        at: f.validAt,
        gateway: "appstore",
      })
      const parsed = parseCert(b64Decode(f.validChainB64[0]))
      const leafPub = await certKey(leaf)
      const token = await signJwt({ alg: "ES256" }, { n: h.claimVal }, f.ecLeaf.privateKey)
      const ok =
        parsed.curve.name === "P-256" &&
        leaf.extensions.has(LEAF_OID) &&
        (await verifyJws(decodeJws(token), leafPub))
      observe("jose", { ok, code: undefined })
      return
    }
    // Negative chain cases
    try {
      const nullVal = new Uint8Array([0x05, 0x00])
      if (h.kind === "chain-untrusted-root") {
        await verifyChain(f.validChainB64, {
          roots: ["0".repeat(64)],
          leafOid: LEAF_OID,
          intermediateOid: WWDR_OID,
          at: f.validAt,
          gateway: "appstore",
        })
      } else if (h.kind === "chain-expired") {
        await verifyChain(f.validChainB64, {
          roots: [f.rootFp],
          leafOid: LEAF_OID,
          intermediateOid: WWDR_OID,
          at: f.notAfter + 60_000,
          gateway: "appstore",
        })
      } else if (h.kind === "chain-missing-leaf-oid") {
        const badLeaf = await buildX509Cert({
          subjectPub: f.ecLeaf.publicKey,
          issuerPriv: f.ecMid.privateKey,
          notBefore: f.notBefore,
          notAfter: f.notAfter,
          extensions: [],
        })
        await verifyChain([toBase64(badLeaf), f.validChainB64[1], f.validChainB64[2]], {
          roots: [f.rootFp],
          leafOid: LEAF_OID,
          intermediateOid: WWDR_OID,
          at: f.validAt,
          gateway: "appstore",
        })
      } else if (h.kind === "chain-non-ca-mid") {
        const nonCaMid = await buildX509Cert({
          subjectPub: f.ecMid.publicKey,
          issuerPriv: f.ecRoot.privateKey,
          notBefore: f.notBefore,
          notAfter: f.notAfter,
          extensions: [{ oid: WWDR_OID, value: nullVal }],
        })
        await verifyChain([f.validChainB64[0], toBase64(nonCaMid), f.validChainB64[2]], {
          roots: [f.rootFp],
          leafOid: LEAF_OID,
          intermediateOid: WWDR_OID,
          at: f.validAt,
          gateway: "appstore",
        })
      } else if (h.kind === "chain-bad-sig") {
        const badSigLeaf = await buildX509Cert({
          subjectPub: f.ecLeaf.publicKey,
          issuerPriv: f.ecMid.privateKey,
          notBefore: f.notBefore,
          notAfter: f.notAfter,
          extensions: [{ oid: LEAF_OID, value: nullVal }],
          corruptSig: true,
        })
        await verifyChain([toBase64(badSigLeaf), f.validChainB64[1], f.validChainB64[2]], {
          roots: [f.rootFp],
          leafOid: LEAF_OID,
          intermediateOid: WWDR_OID,
          at: f.validAt,
          gateway: "appstore",
        })
      } else if (h.kind === "chain-wrong-len") {
        await verifyChain([f.validChainB64[0], f.validChainB64[1]], {
          roots: [f.rootFp],
          leafOid: LEAF_OID,
          intermediateOid: WWDR_OID,
          at: f.validAt,
          gateway: "appstore",
        })
      }
      observe("jose", { ok: true, code: undefined })
    } catch (e) {
      observe("jose", { ok: false, code: e instanceof PaymentsError ? e.code : "OTHER" })
    }
  },
  check: (_h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "jose")?.value as
      | { ok: boolean; code?: string }
      | undefined
    if (!r) return violation("jose", "missing observation", "jose invariants")
    if (expected.shouldPass && !r.ok) {
      return violation("jose", "expected valid JOSE operation to succeed", "jose invariants", { r })
    }
    if (!expected.shouldPass && (r.ok || r.code !== "BAD_SIGNATURE")) {
      return violation(
        "jose",
        `expected BAD_SIGNATURE rejection, got ok=${r.ok} code=${r.code}`,
        "jose invariants",
        { r },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "untrusted root accepted is caught",
      law: "jose invariants",
      history: { constructed: "untrusted root rejected" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "jose" ? { ...o, value: { ok: true } } : o)),
    },
    {
      name: "broken b64/pem roundtrip is caught",
      law: "jose invariants",
      history: { constructed: "base64url and pem roundtrip with special byte values" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "jose" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: App Store

type AppStoreCase =
  | "consumption-valid"
  | "consumption-no-consent"
  | "consumption-undelivered-nonzero-pct"
  | "consumption-prorated-with-pct"
  | "payment-captured"
  | "payment-family-revoke"
  | "payment-prorated-refund"
  | "webhook-valid"
  | "webhook-wrong-env"
  | "webhook-wrong-bundle"
  | "webhook-wrong-app-id"

type AppStoreHistory = {
  kind: AppStoreCase
  currency: "JPY" | "USD" | "BHD"
  milliPrice: number
  pct: number
  notificationType: "SUBSCRIBED" | "DID_RENEW" | "ONE_TIME_CHARGE" | "REFUND"
}

oracleProperty({
  id: "payments-mobile-jose/appstore consumption guard, payment mapping, and JWS webhooks",
  owns: [
    "packages/payments/src/gateways/appstore.ts#checkConsumptionRequest",
    "packages/payments/src/gateways/appstore.ts#toAppStorePayment",
    "packages/payments/src/gateways/appstore.ts#appstore",
  ],
  law: {
    statement:
      "checkConsumptionRequest enforces customerConsented, deliveryStatus, consumptionPercentage bounds/rules, and GRANT_PRORATED exclusion; toAppStorePayment converts milliunits accurately and distinguishes refunds from family revokes; appstore.verifyWebhook verifies x5c-chained ES256 notifications and rejects environment, bundleId, or appAppleId mismatches with BAD_SIGNATURE.",
    authority: "packages/payments/src/gateways/appstore.ts",
    limits: "Uses synthetic P-256 x5c chains with trustedRoots override and offline notifications.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<AppStoreCase>(
        "consumption-valid",
        "consumption-no-consent",
        "consumption-undelivered-nonzero-pct",
        "consumption-prorated-with-pct",
        "payment-captured",
        "payment-family-revoke",
        "payment-prorated-refund",
        "webhook-valid",
        "webhook-wrong-env",
        "webhook-wrong-bundle",
        "webhook-wrong-app-id",
      ),
      currency: fc.constantFrom("JPY" as const, "USD" as const, "BHD" as const),
      milliPrice: fc.integer({ min: 1000, max: 500_000 }),
      pct: fc.integer({ min: 1000, max: 90000 }),
      notificationType: fc.constantFrom(
        "SUBSCRIBED" as const,
        "DID_RENEW" as const,
        "ONE_TIME_CHARGE" as const,
        "REFUND" as const,
      ),
    }),
    states: [
      "consumption-ok",
      "consumption-reject",
      "payment-ok",
      "payment-prorated",
      "webhook-ok",
      "webhook-reject",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid consumption request accepted",
        enters: ["consumption-ok"],
        build: (): AppStoreHistory => ({
          kind: "consumption-valid",
          currency: "USD",
          milliPrice: 9990,
          pct: 50000,
          notificationType: "SUBSCRIBED",
        }),
      },
      {
        name: "unconsented consumption request rejected",
        enters: ["consumption-reject"],
        build: (): AppStoreHistory => ({
          kind: "consumption-no-consent",
          currency: "USD",
          milliPrice: 9990,
          pct: 50000,
          notificationType: "SUBSCRIBED",
        }),
      },
      {
        name: "undelivered with nonzero pct rejected",
        enters: ["consumption-reject"],
        build: (): AppStoreHistory => ({
          kind: "consumption-undelivered-nonzero-pct",
          currency: "USD",
          milliPrice: 9990,
          pct: 25000,
          notificationType: "SUBSCRIBED",
        }),
      },
      {
        name: "GRANT_PRORATED with pct rejected",
        enters: ["consumption-reject"],
        build: (): AppStoreHistory => ({
          kind: "consumption-prorated-with-pct",
          currency: "USD",
          milliPrice: 9990,
          pct: 25000,
          notificationType: "SUBSCRIBED",
        }),
      },
      {
        name: "captured payment converts milliunits",
        enters: ["payment-ok"],
        build: (): AppStoreHistory => ({
          kind: "payment-captured",
          currency: "USD",
          milliPrice: 9990,
          pct: 50000,
          notificationType: "ONE_TIME_CHARGE",
        }),
      },
      {
        name: "family revoke remains captured",
        enters: ["payment-ok"],
        build: (): AppStoreHistory => ({
          kind: "payment-family-revoke",
          currency: "JPY",
          milliPrice: 500000,
          pct: 50000,
          notificationType: "ONE_TIME_CHARGE",
        }),
      },
      {
        name: "prorated refund maps to partially_refunded",
        enters: ["payment-prorated"],
        build: (): AppStoreHistory => ({
          kind: "payment-prorated-refund",
          currency: "BHD",
          milliPrice: 10000,
          pct: 40000,
          notificationType: "REFUND",
        }),
      },
      {
        name: "valid signed App Store notification verified",
        enters: ["webhook-ok"],
        build: (): AppStoreHistory => ({
          kind: "webhook-valid",
          currency: "USD",
          milliPrice: 4990,
          pct: 50000,
          notificationType: "DID_RENEW",
        }),
      },
      {
        name: "sandbox notification rejected in production",
        enters: ["webhook-reject"],
        build: (): AppStoreHistory => ({
          kind: "webhook-wrong-env",
          currency: "USD",
          milliPrice: 4990,
          pct: 50000,
          notificationType: "SUBSCRIBED",
        }),
      },
      {
        name: "wrong bundleId rejected",
        enters: ["webhook-reject"],
        build: (): AppStoreHistory => ({
          kind: "webhook-wrong-bundle",
          currency: "USD",
          milliPrice: 4990,
          pct: 50000,
          notificationType: "SUBSCRIBED",
        }),
      },
      {
        name: "wrong appAppleId rejected in production",
        enters: ["webhook-reject"],
        build: (): AppStoreHistory => ({
          kind: "webhook-wrong-app-id",
          currency: "USD",
          milliPrice: 4990,
          pct: 50000,
          notificationType: "SUBSCRIBED",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const expectedMinor = Math.round((h.milliPrice * 10 ** minorDigits(h.currency)) / 1000)
    const expectedProrated = Math.round((expectedMinor * h.pct) / 100000)
    const eventMap = {
      SUBSCRIBED: "subscription.created",
      DID_RENEW: "subscription.charged",
      ONE_TIME_CHARGE: "payment.captured",
      REFUND: "refund.processed",
    } as const
    return {
      expectedMinor,
      expectedProrated,
      expectedEventType: eventMap[h.notificationType],
    }
  },
  reached: (h) => {
    if (h.kind === "consumption-valid") return ["consumption-ok"]
    if (h.kind.startsWith("consumption-")) return ["consumption-reject"]
    if (h.kind === "payment-prorated-refund") return ["payment-prorated"]
    if (h.kind.startsWith("payment-")) return ["payment-ok"]
    if (h.kind === "webhook-valid") return ["webhook-ok"]
    return ["webhook-reject"]
  },
  driver: async (h, observe) => {
    if (h.kind.startsWith("consumption-")) {
      const req: ConsumptionRequest =
        h.kind === "consumption-valid"
          ? {
              customerConsented: true,
              deliveryStatus: "DELIVERED",
              sampleContentProvided: false,
              consumptionPercentage: h.pct,
              refundPreference: "DECLINE",
            }
          : h.kind === "consumption-no-consent"
            ? ({
                customerConsented: false,
                deliveryStatus: "DELIVERED",
                sampleContentProvided: false,
              } as unknown as ConsumptionRequest)
            : h.kind === "consumption-undelivered-nonzero-pct"
              ? {
                  customerConsented: true,
                  deliveryStatus: "UNDELIVERED_SERVER_OUTAGE" as ConsumptionDeliveryStatus,
                  sampleContentProvided: false,
                  consumptionPercentage: h.pct,
                }
              : {
                  customerConsented: true,
                  deliveryStatus: "DELIVERED",
                  sampleContentProvided: true,
                  consumptionPercentage: h.pct,
                  refundPreference: "GRANT_PRORATED",
                }
      try {
        const res = checkConsumptionRequest(req)
        observe("appstore", { ok: true, pct: res.consumptionPercentage, code: undefined })
      } catch (e) {
        observe("appstore", {
          ok: false,
          code: e instanceof PaymentsError ? e.code : "OTHER",
        })
      }
      return
    }

    if (h.kind.startsWith("payment-")) {
      const tx = {
        transactionId: "tx_100",
        originalTransactionId: "tx_001",
        productId: "pro_monthly",
        currency: h.currency,
        price: h.milliPrice,
        environment: "Production",
        purchaseDate: Date.UTC(2026, 5, 1),
        ...(h.kind === "payment-family-revoke"
          ? { revocationDate: Date.UTC(2026, 5, 2), revocationType: "FAMILY_REVOKE" }
          : h.kind === "payment-prorated-refund"
            ? {
                revocationDate: Date.UTC(2026, 5, 2),
                revocationType: "REFUND_PRORATED",
                revocationPercentage: h.pct,
              }
            : {}),
      }
      const p = toAppStorePayment(tx)
      observe("appstore", {
        ok: true,
        amount: p.amount,
        status: p.status,
        amountRefunded: p.amountRefunded,
        approximate: p.approximate,
      })
      return
    }

    const f = await getFixture()
    const gw = appstore({
      issuerId: "iss-1",
      keyId: "key-1",
      privateKey: f.ecLeafPkcs8Pem,
      bundleId: "com.example.app",
      appAppleId: 123456,
      sandbox: false,
      trustedRoots: [f.rootFp],
      now: () => f.validAt,
    })

    const envName = h.kind === "webhook-wrong-env" ? "Sandbox" : "Production"
    const bundleId = h.kind === "webhook-wrong-bundle" ? "com.other.app" : "com.example.app"
    const appAppleId = h.kind === "webhook-wrong-app-id" ? 999999 : 123456

    const signedTx = await signJwt(
      { alg: "ES256", x5c: f.validChainB64 },
      {
        transactionId: "tx_200",
        originalTransactionId: "tx_001",
        productId: "pro_monthly",
        type: "Auto-Renewable Subscription",
        currency: h.currency,
        price: h.milliPrice,
        environment: envName,
        bundleId,
        purchaseDate: f.validAt,
        signedDate: f.validAt,
        ...(h.notificationType === "REFUND" ? { revocationDate: f.validAt } : {}),
      },
      f.ecLeaf.privateKey,
    )
    const signedPayload = await signJwt(
      { alg: "ES256", x5c: f.validChainB64 },
      {
        notificationUUID: "uuid-1",
        notificationType: h.notificationType,
        signedDate: f.validAt,
        data: {
          environment: envName,
          bundleId,
          appAppleId,
          signedTransactionInfo: signedTx,
        },
      },
      f.ecLeaf.privateKey,
    )

    try {
      const ev = await gw.verifyWebhook(
        new Request("https://example.test/apple", {
          method: "POST",
          body: JSON.stringify({ signedPayload }),
        }),
      )
      observe("appstore", {
        ok: true,
        eventType: ev.type,
        amount: ev.amount,
        subscriptionId: ev.subscriptionId,
      })
    } catch (e) {
      observe("appstore", {
        ok: false,
        code: e instanceof PaymentsError ? e.code : "OTHER",
      })
    }
  },
  check: (h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "appstore")?.value as
      | {
          ok: boolean
          code?: string
          amount?: number
          status?: string
          amountRefunded?: number
          approximate?: boolean
          eventType?: string
        }
      | undefined
    if (!r) return violation("appstore", "missing observation", "appstore contract")
    if (h.kind === "consumption-valid") {
      return r.ok ? pass : violation("appstore", "valid consumption rejected", "appstore contract")
    }
    if (h.kind.startsWith("consumption-")) {
      return !r.ok && r.code === "BAD_INPUT"
        ? pass
        : violation("appstore", `expected BAD_INPUT, got ${JSON.stringify(r)}`, "appstore contract")
    }
    if (h.kind === "payment-captured" || h.kind === "payment-family-revoke") {
      if (r.amount !== expected.expectedMinor || r.status !== "captured" || !r.approximate) {
        return violation("appstore", "payment mismatch", "appstore contract", { r, expected })
      }
      return pass
    }
    if (h.kind === "payment-prorated-refund") {
      const wantStatus =
        expected.expectedProrated < expected.expectedMinor ? "partially_refunded" : "refunded"
      if (
        r.amount !== expected.expectedMinor ||
        r.amountRefunded !== expected.expectedProrated ||
        r.status !== wantStatus
      ) {
        return violation("appstore", "prorated refund mismatch", "appstore contract", {
          r,
          expected,
        })
      }
      return pass
    }
    if (h.kind === "webhook-valid") {
      if (
        !r.ok ||
        r.eventType !== expected.expectedEventType ||
        r.amount !== expected.expectedMinor
      ) {
        return violation("appstore", "valid webhook mismatch", "appstore contract", { r, expected })
      }
      return pass
    }
    if (r.ok || r.code !== "BAD_SIGNATURE") {
      return violation(
        "appstore",
        `expected BAD_SIGNATURE for ${h.kind}, got ${JSON.stringify(r)}`,
        "appstore contract",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "unconsented consumption accepted is caught",
      law: "appstore contract",
      history: { constructed: "unconsented consumption request rejected" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "appstore" ? { ...o, value: { ok: true } } : o)),
    },
    {
      name: "wrong env webhook accepted is caught",
      law: "appstore contract",
      history: { constructed: "sandbox notification rejected in production" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "appstore" ? { ...o, value: { ok: true } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 3: Google Play

type GpCase =
  | "payment-money-and-refunds"
  | "sub-states-and-trial"
  | "cancel-now-unsupported"
  | "webhook-valid-sub"
  | "webhook-bad-aud"
  | "webhook-expired-oidc"
  | "webhook-wrong-package"

type GpHistory = {
  kind: GpCase
  currency: "JPY" | "USD" | "BHD"
  units: number
  minorFrac: number
  subState:
    | "SUBSCRIPTION_STATE_ACTIVE"
    | "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"
    | "SUBSCRIPTION_STATE_PAUSED"
    | "SUBSCRIPTION_STATE_CANCELED"
  freeTrial: boolean
  testPurchase: boolean
}

oracleProperty({
  id: "payments-mobile-jose/googleplay normalization, cancel guard, and OIDC webhook verification",
  owns: [
    "packages/payments/src/gateways/googleplay.ts#toGooglePlayPayment",
    "packages/payments/src/gateways/googleplay.ts#toGooglePlaySubscription",
    "packages/payments/src/gateways/googleplay.ts#googleplay",
  ],
  law: {
    statement:
      "toGooglePlayPayment converts protobuf Money {units, nanos} to minor units without float drift and sums only PROCESSED_SUCCESSFULLY partial refunds; toGooglePlaySubscription maps lifecycle states, freeTrial -> trialing, grace period, environment, and max expiry; googleplay rejects immediate cancel with UNSUPPORTED and verifies RS256 OIDC push tokens and packageName before reading API state.",
    authority: "packages/payments/src/gateways/googleplay.ts",
    limits: "Stubs JWKS, OAuth token exchange, and Android Publisher REST calls via fetch option.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<GpCase>(
        "payment-money-and-refunds",
        "sub-states-and-trial",
        "cancel-now-unsupported",
        "webhook-valid-sub",
        "webhook-bad-aud",
        "webhook-expired-oidc",
        "webhook-wrong-package",
      ),
      currency: fc.constantFrom("JPY" as const, "USD" as const, "BHD" as const),
      units: fc.integer({ min: 1, max: 500 }),
      minorFrac: fc.integer({ min: 0, max: 99 }),
      subState: fc.constantFrom(
        "SUBSCRIPTION_STATE_ACTIVE" as const,
        "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" as const,
        "SUBSCRIPTION_STATE_PAUSED" as const,
        "SUBSCRIPTION_STATE_CANCELED" as const,
      ),
      freeTrial: fc.boolean(),
      testPurchase: fc.boolean(),
    }),
    states: [
      "gp-payment",
      "gp-sub-trial",
      "gp-sub-grace",
      "gp-sub-other",
      "gp-cancel-guard",
      "gp-webhook-ok",
      "gp-webhook-reject",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "payment money conversion and partial refund sum",
        enters: ["gp-payment"],
        build: (): GpHistory => ({
          kind: "payment-money-and-refunds",
          currency: "USD",
          units: 19,
          minorFrac: 99,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "active subscription with free trial maps to trialing",
        enters: ["gp-sub-trial"],
        build: (): GpHistory => ({
          kind: "sub-states-and-trial",
          currency: "USD",
          units: 10,
          minorFrac: 0,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: true,
          testPurchase: true,
        }),
      },
      {
        name: "grace period subscription maps to past_due with inGracePeriod",
        enters: ["gp-sub-grace"],
        build: (): GpHistory => ({
          kind: "sub-states-and-trial",
          currency: "USD",
          units: 10,
          minorFrac: 0,
          subState: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "paused subscription maps to paused",
        enters: ["gp-sub-other"],
        build: (): GpHistory => ({
          kind: "sub-states-and-trial",
          currency: "USD",
          units: 10,
          minorFrac: 0,
          subState: "SUBSCRIPTION_STATE_PAUSED",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "cancelSubscription without atPeriodEnd throws UNSUPPORTED",
        enters: ["gp-cancel-guard"],
        build: (): GpHistory => ({
          kind: "cancel-now-unsupported",
          currency: "USD",
          units: 10,
          minorFrac: 0,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "valid OIDC Pub/Sub subscription webhook verified",
        enters: ["gp-webhook-ok"],
        build: (): GpHistory => ({
          kind: "webhook-valid-sub",
          currency: "USD",
          units: 12,
          minorFrac: 50,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "bad OIDC audience rejected",
        enters: ["gp-webhook-reject"],
        build: (): GpHistory => ({
          kind: "webhook-bad-aud",
          currency: "USD",
          units: 12,
          minorFrac: 50,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "expired OIDC token rejected",
        enters: ["gp-webhook-reject"],
        build: (): GpHistory => ({
          kind: "webhook-expired-oidc",
          currency: "USD",
          units: 12,
          minorFrac: 50,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: false,
          testPurchase: false,
        }),
      },
      {
        name: "wrong packageName notification rejected",
        enters: ["gp-webhook-reject"],
        build: (): GpHistory => ({
          kind: "webhook-wrong-package",
          currency: "USD",
          units: 12,
          minorFrac: 50,
          subState: "SUBSCRIPTION_STATE_ACTIVE",
          freeTrial: false,
          testPurchase: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const d = minorDigits(h.currency)
    const frac = d === 0 ? 0 : h.minorFrac % 10 ** Math.min(d, 2)
    const nanos = d === 0 ? 0 : frac * 10 ** (9 - Math.min(d, 2))
    const expectedTotal = h.units * 10 ** d + (d === 0 ? 0 : frac * 10 ** (d - Math.min(d, 2)))
    const expectedRefund = 1 * 10 ** d
    const subMap = {
      SUBSCRIPTION_STATE_ACTIVE: h.freeTrial ? "trialing" : "active",
      SUBSCRIPTION_STATE_IN_GRACE_PERIOD: "past_due",
      SUBSCRIPTION_STATE_PAUSED: "paused",
      SUBSCRIPTION_STATE_CANCELED: "cancelled",
    } as const
    return {
      nanos,
      expectedTotal,
      expectedRefund,
      expectedSubStatus: subMap[h.subState],
      expectedInGrace: h.subState === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
      expectedEnv: h.testPurchase ? "sandbox" : "production",
    }
  },
  reached: (h) => {
    if (h.kind === "payment-money-and-refunds") return ["gp-payment"]
    if (h.kind === "sub-states-and-trial") {
      if (h.subState === "SUBSCRIPTION_STATE_ACTIVE" && h.freeTrial) return ["gp-sub-trial"]
      if (h.subState === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD") return ["gp-sub-grace"]
      return ["gp-sub-other"]
    }
    if (h.kind === "cancel-now-unsupported") return ["gp-cancel-guard"]
    if (h.kind === "webhook-valid-sub") return ["gp-webhook-ok"]
    return ["gp-webhook-reject"]
  },
  driver: async (h, observe) => {
    const d = minorDigits(h.currency)
    const frac = d === 0 ? 0 : h.minorFrac % 10 ** Math.min(d, 2)
    const nanos = d === 0 ? 0 : frac * 10 ** (9 - Math.min(d, 2))

    if (h.kind === "payment-money-and-refunds") {
      const p = toGooglePlayPayment({
        orderId: "GPA.1234-5678",
        state: "PARTIALLY_REFUNDED",
        total: { currencyCode: h.currency, units: String(h.units), nanos },
        orderHistory: {
          partialRefundEvents: [
            {
              state: "PROCESSED_SUCCESSFULLY",
              refundDetails: { total: { currencyCode: h.currency, units: "1", nanos: 0 } },
            },
            {
              state: "PENDING",
              refundDetails: { total: { currencyCode: h.currency, units: "5", nanos: 0 } },
            },
          ],
        },
        purchaseToken: "tok_1",
        lineItems: [{ productId: "coins_100" }],
      })
      observe("gp", {
        ok: true,
        amount: p.amount,
        amountRefunded: p.amountRefunded,
        status: p.status,
      })
      return
    }

    if (h.kind === "sub-states-and-trial") {
      const s = toGooglePlaySubscription("tok_sub_1", {
        subscriptionState: h.subState,
        testPurchase: h.testPurchase ? {} : undefined,
        startTime: "2026-01-01T00:00:00Z",
        lineItems: [
          {
            productId: "pro",
            expiryTime: "2026-06-01T00:00:00Z",
            offerPhase: h.freeTrial ? { freeTrial: {} } : undefined,
            autoRenewingPlan: { autoRenewEnabled: true },
          },
          {
            productId: "pro",
            expiryTime: "2026-07-01T00:00:00Z",
          },
        ],
      })
      observe("gp", {
        ok: true,
        status: s.status,
        inGracePeriod: s.inGracePeriod,
        environment: s.environment,
        maxExpiryMs: s.currentPeriodEnd?.getTime(),
      })
      return
    }

    const f = await getFixture()
    let fetchCalls = 0
    const fakeFetch: typeof fetch = async (input) => {
      fetchCalls++
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.includes("/oauth2/v3/certs")) {
        return new Response(
          JSON.stringify({ keys: [{ kty: "RSA", kid: "g-kid-1", n: f.rsaJwk.n, e: f.rsaJwk.e }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.includes("/purchases/subscriptionsv2/tokens/")) {
        return new Response(
          JSON.stringify({
            subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
            lineItems: [
              {
                productId: "pro",
                latestSuccessfulOrderId: "GPA.9999",
                expiryTime: "2026-08-01T00:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      if (url.includes("/orders/GPA.9999")) {
        return new Response(
          JSON.stringify({
            orderId: "GPA.9999",
            state: "PROCESSED",
            total: { currencyCode: h.currency, units: String(h.units), nanos },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      return new Response("not found", { status: 404 })
    }

    const gw = googleplay({
      packageName: "com.example.app",
      serviceAccount: {
        client_email: "svc@example.iam.gserviceaccount.com",
        private_key: f.rsaPkcs8Pem,
      },
      pubsub: {
        audience: "https://api.example.test/webhooks/gp",
        serviceAccountEmail: "pubsub@example.iam.gserviceaccount.com",
      },
      fetch: fakeFetch,
      now: () => f.validAt,
    })

    if (h.kind === "cancel-now-unsupported") {
      try {
        await gw.cancelSubscription?.("tok_1", { atPeriodEnd: false })
        observe("gp", { ok: true, fetchCalls, code: undefined })
      } catch (e) {
        observe("gp", {
          ok: false,
          fetchCalls,
          code: e instanceof PaymentsError ? e.code : "OTHER",
        })
      }
      return
    }

    const nowSec = Math.floor(f.validAt / 1000)
    const oidc = await signJwt(
      { alg: "RS256", kid: "g-kid-1", typ: "JWT" },
      {
        iss: "https://accounts.google.com",
        aud:
          h.kind === "webhook-bad-aud"
            ? "https://wrong.test"
            : "https://api.example.test/webhooks/gp",
        email: "pubsub@example.iam.gserviceaccount.com",
        email_verified: true,
        exp: h.kind === "webhook-expired-oidc" ? nowSec - 60 : nowSec + 600,
      },
      f.rsaPair.privateKey,
    )
    const notif = {
      packageName: h.kind === "webhook-wrong-package" ? "com.wrong.pkg" : "com.example.app",
      eventTimeMillis: String(f.validAt),
      subscriptionNotification: {
        notificationType: 2,
        purchaseToken: "tok_renew_1",
      },
    }
    const pushBody = JSON.stringify({
      message: {
        messageId: "msg-1",
        data: b64urlEncode(JSON.stringify(notif)),
      },
    })
    try {
      const ev = await gw.verifyWebhook(
        new Request("https://api.example.test/webhooks/gp", {
          method: "POST",
          headers: { authorization: `Bearer ${oidc}` },
          body: pushBody,
        }),
      )
      observe("gp", {
        ok: true,
        eventType: ev.type,
        amount: ev.amount,
        paymentId: ev.paymentId,
      })
    } catch (e) {
      observe("gp", {
        ok: false,
        code: e instanceof PaymentsError ? e.code : "OTHER",
      })
    }
  },
  check: (h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "gp")?.value as
      | {
          ok: boolean
          code?: string
          fetchCalls?: number
          amount?: number
          amountRefunded?: number
          status?: string
          inGracePeriod?: boolean
          environment?: string
          maxExpiryMs?: number
          eventType?: string
          paymentId?: string
        }
      | undefined
    if (!r) return violation("gp", "missing observation", "googleplay contract")
    if (h.kind === "payment-money-and-refunds") {
      if (
        r.amount !== expected.expectedTotal ||
        r.amountRefunded !== expected.expectedRefund ||
        r.status !== "partially_refunded"
      ) {
        return violation("gp", "payment normalization mismatch", "googleplay contract", {
          r,
          expected,
        })
      }
      return pass
    }
    if (h.kind === "sub-states-and-trial") {
      if (
        r.status !== expected.expectedSubStatus ||
        r.inGracePeriod !== expected.expectedInGrace ||
        r.environment !== expected.expectedEnv ||
        r.maxExpiryMs !== Date.parse("2026-07-01T00:00:00Z")
      ) {
        return violation("gp", "subscription normalization mismatch", "googleplay contract", {
          r,
          expected,
        })
      }
      return pass
    }
    if (h.kind === "cancel-now-unsupported") {
      if (r.ok || r.code !== "UNSUPPORTED" || r.fetchCalls !== 0) {
        return violation("gp", "expected zero-fetch UNSUPPORTED", "googleplay contract", { r })
      }
      return pass
    }
    if (h.kind === "webhook-valid-sub") {
      if (
        !r.ok ||
        r.eventType !== "subscription.charged" ||
        r.amount !== expected.expectedTotal ||
        r.paymentId !== "GPA.9999"
      ) {
        return violation("gp", "valid webhook mismatch", "googleplay contract", { r, expected })
      }
      return pass
    }
    if (r.ok || r.code !== "BAD_SIGNATURE") {
      return violation(
        "gp",
        `expected BAD_SIGNATURE, got ${JSON.stringify(r)}`,
        "googleplay contract",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "immediate cancel allowed is caught",
      law: "googleplay contract",
      history: { constructed: "cancelSubscription without atPeriodEnd throws UNSUPPORTED" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "gp" ? { ...o, value: { ok: true, fetchCalls: 0 } } : o)),
    },
    {
      name: "bad OIDC audience accepted is caught",
      law: "googleplay contract",
      history: { constructed: "bad OIDC audience rejected" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "gp" ? { ...o, value: { ok: true } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 4: Cashfree

type CfCase =
  | "webhook-payment-ms"
  | "webhook-transfer-sec"
  | "webhook-sub-paused"
  | "webhook-tampered-body"
  | "webhook-stale-ts"
  | "guard-checkout-no-phone"
  | "guard-customer-no-phone"
  | "guard-cancel-at-period-end"
  | "guard-payout-bad-transfer-id"

type CfHistory = {
  kind: CfCase
  amountMinor: number
}

oracleProperty({
  id: "payments-mobile-jose/cashfree webhook HMAC verification and pre-network guards",
  owns: ["packages/payments/src/gateways/cashfree.ts#cashfree"],
  law: {
    statement:
      "cashfree.verifyWebhook verifies Base64 HMAC-SHA256 of timestamp+rawBody (both ms and s timestamps), rejects tampered bodies or stale timestamps with BAD_SIGNATURE, and normalizes PG/payout/subscription webhooks to exact minor units; pre-network guards reject missing phone, atPeriodEnd cancel, and invalid transfer_id with BAD_INPUT and zero fetch calls.",
    authority: "packages/payments/src/gateways/cashfree.ts",
    limits:
      "Uses deterministic HMAC-SHA256 and a failing fetch stub to prove zero network calls on guards.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CfCase>(
        "webhook-payment-ms",
        "webhook-transfer-sec",
        "webhook-sub-paused",
        "webhook-tampered-body",
        "webhook-stale-ts",
        "guard-checkout-no-phone",
        "guard-customer-no-phone",
        "guard-cancel-at-period-end",
        "guard-payout-bad-transfer-id",
      ),
      amountMinor: fc.integer({ min: 100, max: 500_000 }),
    }),
    states: ["cf-webhook-ok", "cf-webhook-reject", "cf-guard-reject"],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "payment webhook with ms timestamp verified",
        enters: ["cf-webhook-ok"],
        build: (): CfHistory => ({ kind: "webhook-payment-ms", amountMinor: 1015 }),
      },
      {
        name: "transfer webhook with sec timestamp verified",
        enters: ["cf-webhook-ok"],
        build: (): CfHistory => ({ kind: "webhook-transfer-sec", amountMinor: 25000 }),
      },
      {
        name: "subscription paused webhook verified",
        enters: ["cf-webhook-ok"],
        build: (): CfHistory => ({ kind: "webhook-sub-paused", amountMinor: 9900 }),
      },
      {
        name: "tampered webhook body rejected",
        enters: ["cf-webhook-reject"],
        build: (): CfHistory => ({ kind: "webhook-tampered-body", amountMinor: 1015 }),
      },
      {
        name: "stale webhook timestamp rejected",
        enters: ["cf-webhook-reject"],
        build: (): CfHistory => ({ kind: "webhook-stale-ts", amountMinor: 1015 }),
      },
      {
        name: "checkout without customer phone rejected pre-network",
        enters: ["cf-guard-reject"],
        build: (): CfHistory => ({ kind: "guard-checkout-no-phone", amountMinor: 1000 }),
      },
      {
        name: "customer without phone rejected pre-network",
        enters: ["cf-guard-reject"],
        build: (): CfHistory => ({ kind: "guard-customer-no-phone", amountMinor: 1000 }),
      },
      {
        name: "cancelSubscription with atPeriodEnd rejected pre-network",
        enters: ["cf-guard-reject"],
        build: (): CfHistory => ({ kind: "guard-cancel-at-period-end", amountMinor: 1000 }),
      },
      {
        name: "createPayout with invalid transfer_id rejected pre-network",
        enters: ["cf-guard-reject"],
        build: (): CfHistory => ({ kind: "guard-payout-bad-transfer-id", amountMinor: 1000 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    expectedType:
      h.kind === "webhook-payment-ms"
        ? "payment.captured"
        : h.kind === "webhook-transfer-sec"
          ? "payout.processed"
          : h.kind === "webhook-sub-paused"
            ? "subscription.paused"
            : undefined,
    expectedAmount: h.kind === "webhook-sub-paused" ? undefined : h.amountMinor,
  }),
  reached: (h) => {
    if (h.kind.startsWith("guard-")) return ["cf-guard-reject"]
    if (h.kind === "webhook-tampered-body" || h.kind === "webhook-stale-ts")
      return ["cf-webhook-reject"]
    return ["cf-webhook-ok"]
  },
  driver: async (h, observe) => {
    let fetchCalls = 0
    const secret = "cf_test_secret_123"
    const gw = cashfree({
      clientId: "cf_client_1",
      clientSecret: secret,
      sandbox: true,
      fetch: async () => {
        fetchCalls++
        throw new Error("unexpected network call")
      },
    })

    if (h.kind.startsWith("guard-")) {
      try {
        if (h.kind === "guard-checkout-no-phone") {
          await gw.createCheckout?.({
            amount: h.amountMinor,
            currency: "INR",
            idempotencyKey: "idem_1",
            customer: { id: "cust_1" },
          })
        } else if (h.kind === "guard-customer-no-phone") {
          await gw.createCustomer?.({ email: "a@b.com" })
        } else if (h.kind === "guard-cancel-at-period-end") {
          await gw.cancelSubscription?.("sub_1", { atPeriodEnd: true })
        } else {
          await gw.createPayout?.({
            amount: h.amountMinor,
            currency: "INR",
            destination: "bene_1",
            reference: "bad-transfer-id-with-dashes!",
            idempotencyKey: "idem_p1",
          })
        }
        observe("cf", { ok: true, fetchCalls, code: undefined })
      } catch (e) {
        observe("cf", {
          ok: false,
          fetchCalls,
          code: e instanceof PaymentsError ? e.code : "OTHER",
        })
      }
      return
    }

    const nowMs = Date.UTC(2026, 6, 1, 12, 0, 0)
    const majorAmt = Number((h.amountMinor / 100).toFixed(2))
    const payload =
      h.kind === "webhook-transfer-sec"
        ? {
            type: "TRANSFER_SUCCESS",
            event_time: new Date(nowMs).toISOString(),
            data: { transfer_id: "tr_1", transfer_amount: majorAmt, transfer_currency: "INR" },
          }
        : h.kind === "webhook-sub-paused"
          ? {
              type: "SUBSCRIPTION_STATUS_CHANGED_WEBHOOK",
              event_time: new Date(nowMs).toISOString(),
              data: {
                subscription_details: {
                  subscription_id: "sub_1",
                  subscription_status: "CUSTOMER_PAUSED",
                },
              },
            }
          : {
              type: "PAYMENT_SUCCESS_WEBHOOK",
              event_time: new Date(nowMs).toISOString(),
              data: {
                order: { order_id: "ord_1", order_currency: "INR" },
                payment: {
                  cf_payment_id: 42,
                  payment_amount: majorAmt,
                  payment_currency: "INR",
                },
              },
            }

    const body = JSON.stringify(payload)
    const ts =
      h.kind === "webhook-transfer-sec"
        ? String(Math.floor(nowMs / 1000))
        : h.kind === "webhook-stale-ts"
          ? String(nowMs - 600_000)
          : String(nowMs)
    const sig = await hmac("SHA-256", secret, ts + body, "base64")
    const sentBody = h.kind === "webhook-tampered-body" ? `${body} ` : body

    try {
      const ev = await gw.verifyWebhook(
        new Request("https://example.test/cf", {
          method: "POST",
          headers: { "x-webhook-timestamp": ts, "x-webhook-signature": sig },
          body: sentBody,
        }),
        { now: () => nowMs, toleranceSeconds: 300 },
      )
      observe("cf", { ok: true, eventType: ev.type, amount: ev.amount, fetchCalls })
    } catch (e) {
      observe("cf", {
        ok: false,
        fetchCalls,
        code: e instanceof PaymentsError ? e.code : "OTHER",
      })
    }
  },
  check: (h, obs, expected) => {
    const r = obs.find((o) => o.checkpoint === "cf")?.value as
      | { ok: boolean; code?: string; fetchCalls: number; eventType?: string; amount?: number }
      | undefined
    if (!r) return violation("cf", "missing observation", "cashfree contract")
    if (r.fetchCalls !== 0) {
      return violation("cf", `unexpected network call (${r.fetchCalls})`, "cashfree contract")
    }
    if (h.kind.startsWith("guard-")) {
      return !r.ok && r.code === "BAD_INPUT"
        ? pass
        : violation("cf", `expected BAD_INPUT, got ${JSON.stringify(r)}`, "cashfree contract")
    }
    if (h.kind === "webhook-tampered-body" || h.kind === "webhook-stale-ts") {
      return !r.ok && r.code === "BAD_SIGNATURE"
        ? pass
        : violation("cf", `expected BAD_SIGNATURE, got ${JSON.stringify(r)}`, "cashfree contract")
    }
    if (!r.ok || r.eventType !== expected.expectedType || r.amount !== expected.expectedAmount) {
      return violation("cf", "valid webhook mismatch", "cashfree contract", { r, expected })
    }
    return pass
  },
  calibrations: [
    {
      name: "tampered cashfree webhook accepted is caught",
      law: "cashfree contract",
      history: { constructed: "tampered webhook body rejected" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "cf" ? { ...o, value: { ok: true, fetchCalls: 0 } } : o)),
    },
    {
      name: "guard missing phone accepted is caught",
      law: "cashfree contract",
      history: { constructed: "checkout without customer phone rejected pre-network" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "cf" ? { ...o, value: { ok: true, fetchCalls: 0 } } : o)),
    },
  ],
})
