/**
 * `plan_page`: a page described in words to a file plan. Deterministic word-stem
 * ranking over the generated index (components, screens, recipes, server exports);
 * no LLM call, so the same description always gives the same plan.
 */

import type { DobbyKitIndex } from "./types.js"

export type PlanTarget = "web" | "api" | "full"

export type PagePlan = {
  target: PlanTarget
  recipe: string | null
  components: { name: string; importPath: string }[]
  modules: string[]
  data: string[]
  files: { path: string; purpose: string }[]
  next: string[]
  hint?: string
}

const SERVER = "@dobbykit/server"

/** Explicit domain capabilities so pricing queries rank pricing screens ahead of incidental summary mentions. */
const COMPONENT_KEYWORDS: Record<string, string> = {
  "monetisation-screens": "pricing plans paywall subscription tiers",
  "billing-screens": "pricing plans billing paywall invoice subscription",
}

const STOP = new Set(
  "page pages screen view the and for with from that this each into about our your app site show shows need needs want like new add make build create".split(
    " ",
  ),
)
const stem = (w: string) => {
  const s = w.replace(/(?:ing|(?<=[sxz]|ch|sh)es|s)$/, "")
  return s.length >= 3 ? s : w
}
const tokens = (text: string) => text.toLowerCase().match(/[a-z]{3,}/g) ?? []
const stems = (text: string) => [
  ...new Set(
    tokens(text)
      .filter((w) => !STOP.has(w))
      .map(stem),
  ),
]
/** `weight` for each word of the description whose stem is a stem of a word in `text`. */
const hits = (words: string[], text: string, weight: number) => {
  const have = new Set(stems(text))
  return words.filter((w) => have.has(w)).length * weight
}
const rank = <T>(items: { item: T; name: string; score: number }[], limit: number) =>
  items
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)

const slug = (s: string) => s.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

export function planPage(index: DobbyKitIndex, description: string, target: PlanTarget): PagePlan {
  const words = stems(description)
  const wantWeb = target !== "api"
  const wantApi = target !== "web"

  const comps = wantWeb
    ? rank(
        index.components
          .filter((c) => !c.domain)
          .map((c) => ({
            item: c,
            name: c.name,
            score:
              hits(words, c.name, 5) +
              hits(words, COMPONENT_KEYWORDS[c.name] ?? "", 4) +
              hits(words, c.summary, 2) +
              hits(words, c.exports.join(" "), 1),
          })),
        6,
      ).map((x) => x.item)
    : []

  const recipe = rank(
    index.recipes.map((r, i) => ({
      item: r,
      // A tie goes to the recipe listed first: they run from general to specific.
      name: String(i).padStart(3, "0"),
      // A word counts 3 as a keyword, else 1 in the id or title; never both.
      score: (() => {
        const kw = stems(r.keywords.join(" "))
        const head = stems(`${r.id} ${r.title}`)
        return words.reduce((n, w) => n + (kw.includes(w) ? 3 : head.includes(w) ? 1 : 0), 0)
      })(),
    })),
    1,
  ).filter((x) => x.score >= 3)[0]?.item

  const modules: string[] = []
  if (wantApi) {
    const scored = rank(
      index.exports
        .filter((e) => e.package === SERVER && !e.stylesheet)
        .map((e) => ({
          item: e.path,
          name: e.path,
          score: hits(words, e.path.slice(SERVER.length), 5) + hits(words, e.summary, 1),
        })),
      3,
    ).map((x) => x.item)
    modules.push(...scored.slice(0, 4))
    if (!modules.length && (comps.length > 0 || recipe)) modules.push(`${SERVER}/http`)
  }

  const matched = wantWeb ? comps.length > 0 || !!recipe : modules.length > 0 || !!recipe
  const base: PagePlan = {
    target,
    recipe: null,
    components: [],
    modules: [],
    data: [],
    files: [],
    next: [],
  }
  if (!matched)
    return {
      ...base,
      hint: "No components or recipes matched. Try compose_component for the parts, or search_docs.",
    }

  const name = recipe?.id ?? comps[0]?.name ?? "page"
  const route = slug(name)
  const files: PagePlan["files"] = []
  if (wantWeb) {
    files.push({
      path: `src/routes/${route}.tsx`,
      purpose: "Page route composed from the matched components",
    })
  }
  if (wantApi)
    files.push({
      path: `src/api/${route}.ts`,
      purpose: "API route that returns the page data as JSON",
    })

  const next = [
    ...(wantWeb && comps[0] ? [`get_component({ name: "${comps[0].name}" })`] : []),
    ...(recipe ? [`recipe({ task: "${recipe.id}" })`] : []),
    "check_app",
  ]
  return {
    target,
    recipe: recipe?.id ?? null,
    components: wantWeb ? comps.map((c) => ({ name: c.name, importPath: c.importPath })) : [],
    modules,
    data: [],
    files,
    next,
  }
}
