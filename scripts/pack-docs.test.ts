#!/usr/bin/env bun
// Checks scripts/pack-docs.ts: the MDX pieces it rewrites, then every real page of every package.
import { readdirSync, readFileSync } from "node:fs"
import { join, posix } from "node:path"
import { packageDocs, toMarkdown } from "./pack-docs.ts"

let fail = 0
const ok = (name: string, c: boolean, detail?: unknown) => {
  if (!c) fail++
  console.log(c ? "  PASS" : "  FAIL", name, c ? "" : (detail ?? ""))
}
const page = (body: string) => `---\ntitle: "T"\ndescription: "Has \\"quotes\\"."\n---\n\n${body}`
const throws = (body: string) => {
  try {
    toMarkdown(page(body))
    return false
  } catch {
    return true
  }
}

const preview = toMarkdown(
  page(
    'import {\n  Demo,\n} from "@/demo"\n\n<Preview>\n  <Demo />\n\n```tsx\nimport { A } from "a"\n\n\n<A />\n```\n\n</Preview>\n',
  ),
)
ok(
  "a preview keeps its code exactly, and nothing else",
  preview === '# T\n\nHas "quotes".\n\n```tsx\nimport { A } from "a"\n\n\n<A />\n```\n',
  preview,
)
const parts = toMarkdown(
  page(
    '<Tabs items={["npm"]}>\n<Tab value="npm">\nrun\n</Tab>\n</Tabs>\n<Card title="B" href="/docs/b" description="Say &quot;b&quot;." />\n\nSee [b](/docs/b#x) and `<Raw>`.\n',
  ),
  (h) => `L${h}`,
)
ok("a tab is a bold label", parts.includes("\n**npm**\n\nrun\n"), parts)
ok("a card is a link", parts.includes('- [B](L/docs/b): Say "b".'), parts)
ok("links in text go through the resolver", parts.includes("[b](L/docs/b#x) and `<Raw>`."), parts)
const files = toMarkdown(
  page(
    '<Files>\n  <Folder name="app" defaultOpen>\n    <File name="a.ts" />\n    <Folder name="db" />\n  </Folder>\n\n  <File name="b.ts" />\n</Files>\n',
  ),
)
ok(
  "files become an indented tree",
  files.includes("```text\napp/\n  a.ts\n  db/\nb.ts\n```\n"),
  files,
)
ok("an unknown component fails", throws("<Mystery />\n"))
ok("a component inside a sentence fails", throws("Press <Button>Go</Button> now.\n"))
ok("a code block that never closes fails", throws("```ts\nx\n"))

const root = join(import.meta.dirname, "..")
for (const pkg of readdirSync(join(root, "packages"))) {
  const json = JSON.parse(readFileSync(join(root, "packages", pkg, "package.json"), "utf8"))
  ok(
    `${pkg} packs its docs`,
    json.files.includes("docs") &&
      json.scripts.prepack === `bun run ../../scripts/pack-docs.ts ${pkg}`,
  )
  const docs = packageDocs(pkg)
  const broken: string[] = []
  for (const [md, text] of docs) {
    // Code is not prose: drop blocks and inline code before looking for links.
    const prose = text.replace(/^(`{3,}).*\n[\s\S]*?^\1$/gm, "").replace(/(`+).*?\1/g, "")
    for (const [, href] of prose.matchAll(/\]\(([^)]*)\)/g)) {
      if (/^(https?:|#)/.test(href)) continue
      if (!docs.has(posix.join(posix.dirname(md), href.split("#")[0])))
        broken.push(`${md}: ${href}`)
    }
  }
  ok(`${pkg}: ${docs.size} pages, every relative link resolves`, broken.length === 0, broken)
}
const ui = packageDocs("ui")
ok("ui carries the component pages", ui.has("components/button.md"))
ok("ui's index lists them", ui.get("index.md")?.includes("(components/button.md)") === true)
ok("a guide ships where it is used", packageDocs("server").has("guides/add-auth.md"))
ok("and nowhere else", !ui.has("guides/add-auth.md"))

if (fail) {
  console.error(`\n${fail} failed`)
  process.exit(1)
}
console.log("\nall passed")
