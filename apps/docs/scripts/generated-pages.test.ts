import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ignoreGeneratedPages } from "./generated-pages"

test("sync ignores its own pages and preserves local rules and new handwritten pages", () => {
  const dir = mkdtempSync(join(tmpdir(), "docs-sync-"))
  try {
    const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: dir })
    expect(git("init", "-q").exitCode).toBe(0)
    const file = join(dir, ".gitignore")
    writeFileSync(file, "local.mdx")
    ignoreGeneratedPages(dir, ["demo.mdx", "old.mdx"])
    const first = readFileSync(file, "utf8")
    ignoreGeneratedPages(dir, ["old.mdx", "demo.mdx"])
    expect(readFileSync(file, "utf8")).toBe(first)
    writeFileSync(file, `${first}other.mdx\n`)
    ignoreGeneratedPages(dir, ["demo.mdx"])
    for (const name of ["local", "other", "old", "demo", "new"]) {
      writeFileSync(join(dir, `${name}.mdx`), "page")
    }
    expect(git("add", "-A").exitCode).toBe(0)
    expect(git("ls-files").stdout.toString()).toBe("new.mdx\nold.mdx\n")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
