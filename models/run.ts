/**
 * Checks every model with TLA-ts, then breaks each one on purpose and expects the checker to notice.
 * A model that still passes when broken proves nothing.
 *
 *   bun run test:models
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

type Fault = { name: string; from: string; to: string }
const MODELS: { file: string; faults: Fault[] }[] = [
  {
    file: "device-join.tla.ts",
    faults: [
      {
        name: "a new device is not told that mail expired",
        from: 'if (message === "expired") asked = true',
        to: "",
      },
      {
        name: "the mailbox sweeps without waiting for the new device",
        from: "!aHas || (nIn && !nRead)",
        to: "!aHas",
      },
    ],
  },
  {
    file: "device-removal.tla.ts",
    faults: [
      {
        name: "nobody replaces a key a removed device was given",
        from: "    makeKey(who)\n}\n\n/** Make the mailbox",
        to: "    return\n}\n\n/** Make the mailbox",
      },
      {
        name: "the mailbox forgets removed ids",
        from: "!box[d] && !refused[d]",
        to: "!box[d]",
      },
    ],
  },
]

// Beside the models, so the broken copy resolves the same config.
const dir = mkdtempSync(join(import.meta.dir, ".run-"))
async function check(name: string, source: string) {
  const file = join(dir, name)
  writeFileSync(file, source)
  const p = Bun.spawn(["bunx", "tla", "-noTE", file], { cwd: dir, stdout: "pipe", stderr: "pipe" })
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text())
  return { code: await p.exited, out }
}

let failed = false
try {
  const jobs = MODELS.flatMap(({ file, faults }) => {
    const source = readFileSync(join(import.meta.dir, file), "utf8")
    return [
      check(file, source).then(({ code, out }) => {
        const states = out.match(/(\d[\d,]*) distinct states/)?.[1] ?? "?"
        if (code === 0) return `ok    ${file} (${states} states)`
        failed = true
        return `FAIL  ${file} (exit ${code})\n${out.slice(-3000)}`
      }),
      ...faults.map(async (f, i) => {
        if (!source.includes(f.from)) {
          failed = true
          return `FAIL  ${file}: "${f.name}" no longer matches the model`
        }
        const { code, out } = await check(`fault${i}-${file}`, source.replace(f.from, f.to))
        // 12: a rule about every state was broken. 13: a rule about where runs end up was.
        if (code === 12 || code === 13) return `ok    ${file} rejects: ${f.name}`
        failed = true
        return `FAIL  ${file} accepts: ${f.name} (exit ${code})\n${out.slice(-1500)}`
      }),
    ]
  })
  for (const line of await Promise.all(jobs)) console.log(line)
} finally {
  rmSync(dir, { recursive: true })
}
process.exit(failed ? 1 : 0)
