import { createBudgetLedger, memoryBudgetStore } from "../src/budget"

const warns: string[] = []
const orig = console.warn
console.warn = (m: string) => void warns.push(m)
const env = process.env.NODE_ENV
let fail = 0
const ok = (n: string, c: boolean) => {
  console.log(c ? "  PASS" : "  FAIL", n)
  if (!c) fail++
}

process.env.NODE_ENV = "development"
createBudgetLedger(1)
ok("no warning outside production", warns.length === 0)

process.env.NODE_ENV = "production"
createBudgetLedger(1, 60, { store: memoryBudgetStore() })
ok("no warning when a store is given", warns.length === 0)
createBudgetLedger(1)
createBudgetLedger(2)
ok("warns once in production with no store", warns.length === 1)

console.warn = orig
process.env.NODE_ENV = env
if (fail) process.exit(1)
