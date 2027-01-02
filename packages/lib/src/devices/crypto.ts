/**
 * Keys and sealing for device groups, on Web Crypto only (browsers, Workers,
 * Bun, Node, and React Native with a Web Crypto polyfill). Ed25519 signs
 * requests, X25519 hands keys to one device, AES-256-GCM seals messages.
 */

type Bytes = Uint8Array<ArrayBuffer>

export type DeviceKeys = {
  id: string
  sign: string
  signPrivate: string
  agree: string
  agreePrivate: string
}

const enc = new TextEncoder()
export const utf8 = (s: string): Bytes => enc.encode(s) as Bytes
export const text = (b: Uint8Array): string => new TextDecoder().decode(b)

export function toB64(bytes: Uint8Array): string {
  let bin = ""
  // Chunked: spreading a large message into one call overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function fromB64(s: string): Bytes {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))
}

export const randomBytes = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n))
/** A url-safe random id (128 bits unless told otherwise). */
export const randomId = (bytes = 16): string => toB64(randomBytes(bytes))

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data))
}

export async function hkdf(secret: Bytes, info: string, length = 32): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: utf8(info) },
    key,
    length * 8,
  )
  return new Uint8Array(bits)
}

export async function generateDeviceKeys(): Promise<DeviceKeys> {
  const pair = async (name: "Ed25519" | "X25519", usages: KeyUsage[]) => {
    const k = (await crypto.subtle.generateKey({ name }, true, usages)) as CryptoKeyPair
    return [
      toB64(new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey))),
      toB64(new Uint8Array(await crypto.subtle.exportKey("pkcs8", k.privateKey))),
    ] as const
  }
  const [sign, signPrivate] = await pair("Ed25519", ["sign", "verify"])
  const [agree, agreePrivate] = await pair("X25519", ["deriveBits"])
  return { id: randomId(), sign, signPrivate, agree, agreePrivate }
}

/** What a request signature covers. The mailbox builds the same string. */
export async function requestText(
  method: string,
  path: string,
  at: number,
  body: string,
): Promise<string> {
  return `dk1\n${method}\n${path}\n${at}\n${toB64(await sha256(utf8(body)))}`
}

export async function signText(privateKey: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    fromB64(privateKey),
    { name: "Ed25519" },
    false,
    ["sign"],
  )
  return toB64(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, utf8(message))))
}

const aes = (key: Bytes, use: KeyUsage) =>
  crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, [use])

/** AES-256-GCM. `bind` is authenticated but not secret: the wrong context fails to open. */
export async function seal(key: Bytes, plain: string, bind: string): Promise<string> {
  const iv = randomBytes(12)
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8(bind) },
    await aes(key, "encrypt"),
    utf8(plain),
  )
  return toB64(concat(iv, new Uint8Array(sealed)))
}

export async function open(key: Bytes, sealed: string, bind: string): Promise<string> {
  const raw = fromB64(sealed)
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.slice(0, 12), additionalData: utf8(bind) },
    await aes(key, "decrypt"),
    raw.slice(12),
  )
  return text(new Uint8Array(plain))
}

async function dh(privateKey: string, publicKey: string): Promise<Bytes> {
  const priv = await crypto.subtle.importKey(
    "pkcs8",
    fromB64(privateKey),
    { name: "X25519" },
    false,
    ["deriveBits"],
  )
  const pub = await crypto.subtle.importKey(
    "raw",
    fromB64(publicKey),
    { name: "X25519" },
    false,
    [],
  )
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: pub }, priv, 256))
}

/**
 * Who a box is proven to come from: a known device's agreement key, or a secret
 * only the two ends share (an invite). Without one of these anybody, the mailbox
 * included, could make a box, so the type asks for one.
 */
export type BoxProof = { device: string } | { secret: Bytes }

const boxKey = async (ephemeral: Bytes, proof: Bytes, bind: string) =>
  hkdf(concat(ephemeral, proof), `dk1 box ${bind}`)

/** Seal for one device. `proof.device` is the sender's own private agreement key. */
export async function sealTo(
  recipient: string,
  proof: BoxProof,
  plain: string,
  bind: string,
): Promise<string> {
  const once = await generateDeviceKeys()
  const shared = "secret" in proof ? proof.secret : await dh(proof.device, recipient)
  const key = await boxKey(await dh(once.agreePrivate, recipient), shared, bind)
  return `${once.agree}.${await seal(key, plain, bind)}`
}

/** Open a box. `proof.device` is the sender's public agreement key. */
export async function openBox(
  privateKey: string,
  proof: BoxProof,
  box: string,
  bind: string,
): Promise<string> {
  const [once = "", sealed = ""] = box.split(".")
  const shared = "secret" in proof ? proof.secret : await dh(privateKey, proof.device)
  return open(await boxKey(await dh(privateKey, once), shared, bind), sealed, bind)
}
