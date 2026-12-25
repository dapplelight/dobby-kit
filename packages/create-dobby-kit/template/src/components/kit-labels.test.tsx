import { expect, test } from "bun:test"
import { defaultLabels, type Labels, useLabels } from "@dobbykit/ui"
import { renderToStaticMarkup } from "react-dom/server"
import "../lib/i18n"
import en from "../locales/en.json"
import { KitLabels } from "./kit-labels"

test("Dobby Kit's labels show words, never their keys, also ones not in en.json", () => {
  let labels = defaultLabels
  function Probe() {
    labels = useLabels()
    return null
  }
  renderToStaticMarkup(
    <KitLabels>
      <Probe />
    </KitLabels>,
  )
  const keys = Object.keys(defaultLabels) as (keyof Labels)[]
  expect(keys.filter((key) => String(labels[key]).startsWith("dobbykit."))).toEqual([])
  expect(labels.close).toBe(en.dobbykit.close)
  expect(labels.deleteView("Q3")).toBe(en.dobbykit.deleteView.replace("{{value}}", "Q3"))
})
