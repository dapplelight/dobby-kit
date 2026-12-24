// The main entry must build in an app that installed only the required peers:
// a component that needs an optional one (recharts, Tiptap, LegendList) has its
// own export path instead. Walks every import reachable from src/index.ts.
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"

const root = resolve(import.meta.dir, "..")
const { peerDependenciesMeta } = await Bun.file(`${root}/package.json`).json()
const optional = Object.keys(peerDependenciesMeta).filter((p) => peerDependenciesMeta[p].optional)

const transpiler = new Bun.Transpiler({ loader: "tsx" })
const seen = new Set<string>()
const bad: string[] = []
const queue = [`${root}/src/index.ts`]
for (let file = queue.pop(); file; file = queue.pop()) {
  if (seen.has(file)) continue
  seen.add(file)
  // scanImports drops type-only imports, which leave nothing in the build.
  for (const { path } of transpiler.scanImports(readFileSync(file, "utf8"))) {
    if (path.startsWith(".")) queue.push(Bun.resolveSync(path, dirname(file)))
    else if (optional.some((p) => path === p || path.startsWith(`${p}/`)))
      bad.push(`${file.slice(root.length + 1)} imports ${path}`)
  }
}

if (seen.size < 50) throw new Error(`main-entry: walked only ${seen.size} files`)
if (bad.length) {
  console.error(`main-entry: optional peers reachable from @dobbykit/ui:\n  ${bad.join("\n  ")}`)
  process.exit(1)
}
console.log(`main-entry: ${seen.size} files, no optional peer`)
