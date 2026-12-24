/**
 * Reach a computer at home from outside through the user's own Tailscale
 * network: find Tailscale, say what is missing in words an app can show as the
 * next step, and give the address. Installing and signing in stay with the user.
 */

export type TailscaleState =
  | { state: "not_installed"; install: string }
  | { state: "not_running" }
  | { state: "signed_out"; signIn: string | null }
  | { state: "connected"; ip: string; name: string | null }

/** Run a program and give its output; reject when it cannot start or fails. */
export type Run = (command: string, args: string[]) => Promise<string>

const PLACES = [
  "tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
]

export const tailscaleInstall = (platform: string): string =>
  `https://tailscale.com/download/${platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "linux"}`

async function find(run: Run): Promise<string | null> {
  for (const path of PLACES) {
    try {
      await run(path, ["version"])
      return path
    } catch {}
  }
  return null
}

export async function tailscaleState(run: Run, platform: string): Promise<TailscaleState> {
  const cli = await find(run)
  if (!cli) return { state: "not_installed", install: tailscaleInstall(platform) }
  let status: {
    BackendState?: string
    AuthURL?: string
    Self?: { TailscaleIPs?: string[]; DNSName?: string }
  }
  try {
    status = JSON.parse(await run(cli, ["status", "--json"]))
  } catch {
    return { state: "not_running" }
  }
  if (status.BackendState === "NeedsLogin" || status.BackendState === "NeedsMachineAuth")
    return { state: "signed_out", signIn: status.AuthURL || null }
  const ip = status.Self?.TailscaleIPs?.find((a) => a.startsWith("100."))
  if (status.BackendState !== "Running" || !ip) return { state: "not_running" }
  return { state: "connected", ip, name: status.Self?.DNSName?.replace(/\.$/, "") || null }
}

type Interfaces = Record<
  string,
  { address: string; family: string | number; internal: boolean }[] | undefined
>

/** This computer's addresses on home networks. Pass `os.networkInterfaces()`. */
export function homeAddresses(interfaces: Interfaces): string[] {
  return Object.values(interfaces)
    .flatMap((list) => list ?? [])
    .filter((a) => !a.internal && (a.family === "IPv4" || a.family === 4))
    .map((a) => a.address)
    .filter((a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a))
}
