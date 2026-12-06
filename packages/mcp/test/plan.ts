// plan_page: page descriptions and the components and recipes each must match.
import { INDEX } from "../src/generated/index"
import { type PlanTarget, planPage } from "../src/plan"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c
    ? (pass++, console.log("  PASS", n))
    : (fail++, console.log("  FAIL", n, typeof d === "string" ? d : JSON.stringify(d, null, 1)))
}

// [description, expected component or null, top recipe]
const FIXTURES: [string, string | null, string | null][] = [
  ["a pricing page with monthly and yearly plans", "monetisation-screens", "add-plans"],
  ["an analytics dashboard with a visitors chart and a date range", "chart", "add-analytics"],
  ["a sign in page with a password field", "field", "add-auth"],
  ["a login and sign up screen", null, "add-auth"],
  ["a checkout page that shows the order total", "funnel-screens", "payments"],
  ["a searchable table of records with a detail dialog", "data-table", null],
  ["an onboarding checklist with steps", "stepper", "add-growth"],
  ["an error state page", "error-state", "add-error-envelope"],
  ["an empty state page with a button", "empty-state", "add-realtime"],
]
for (const [description, comp, recipe] of FIXTURES) {
  const p = planPage(INDEX, description, "web")
  if (comp)
    ok(
      `"${description}": includes ${comp}`,
      p.components.some((c) => c.name === comp),
      p.components,
    )
  ok(`"${description}": recipe ${recipe}`, p.recipe === recipe, p.recipe)
}

const web = planPage(INDEX, "a pricing page with monthly and yearly plans", "web")
ok(
  "keys come in the documented order",
  Object.keys(web).join() === "target,recipe,components,modules,data,files,next",
  Object.keys(web),
)
ok(
  "web: matched components with import paths, no modules",
  web.components.length > 0 &&
    web.components.every((c) => c.name && c.importPath.startsWith("@dobbykit/ui/")) &&
    web.modules.length === 0,
  web,
)
ok(
  "web: every file has a path and a purpose",
  web.files.length >= 1 && web.files.every((f) => f.path && f.purpose),
  web.files,
)
ok(
  "web: next points at get_component, recipe and check_app",
  JSON.stringify(web.next) ===
    JSON.stringify([
      'get_component({ name: "monetisation-screens" })',
      'recipe({ task: "add-plans" })',
      "check_app",
    ]),
  web.next,
)
ok(
  "pricing query ranks pricing screens ahead of experiment-screens",
  (() => {
    const p = planPage(INDEX, "pricing", "web")
    const names = p.components.map((c) => c.name)
    return (
      (names[0] === "billing-screens" || names[0] === "monetisation-screens") &&
      names.indexOf("monetisation-screens") < names.indexOf("experiment-screens") &&
      names.indexOf("billing-screens") < names.indexOf("experiment-screens")
    )
  })(),
  planPage(INDEX, "pricing", "web").components,
)

const api = planPage(INDEX, "a pricing page with monthly and yearly plans", "api")
ok(
  "api: components are empty, modules exist in the index",
  api.components.length === 0 &&
    api.modules.length > 0 &&
    api.modules.every((m) => INDEX.exports.some((e) => e.path === m)),
  api,
)
const full = planPage(INDEX, "a pricing page with monthly and yearly plans", "full")
ok(
  "full: components and modules both",
  full.components.length > 0 && full.modules.length > 0 && full.files.length > web.files.length,
  full,
)

for (const t of ["web", "api", "full"] as PlanTarget[]) {
  const none = planPage(INDEX, "zzzz qqqq", t)
  ok(
    `no match (${t}): every key, all empty, with a hint`,
    Object.keys(none).join() === "target,recipe,components,modules,data,files,next,hint" &&
      none.recipe === null &&
      [none.components, none.modules, none.data, none.files, none.next].every(
        (a) => a.length === 0,
      ) &&
      none.hint ===
        "No components or recipes matched. Try compose_component for the parts, or search_docs.",
    none,
  )
}

const once = JSON.stringify(planPage(INDEX, "a pricing page", "full"))
const again = JSON.stringify(planPage(INDEX, "a pricing page", "full"))
ok("same description, same plan", once === again)
ok(
  "a long description is read whole",
  planPage(INDEX, `${"filler words here ".repeat(500)} pricing plans`, "web").recipe ===
    "add-plans",
)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
