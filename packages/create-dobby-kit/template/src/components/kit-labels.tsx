// Dobby Kit's components say a few words by themselves ("Close", "Search…", table
// headers, aria labels). This passes them through t(), so they live in
// src/locales/*.json under "dobbykit" with the rest of the app's text. A label
// that is not in the file stays in English: add its key (they are all in
// `defaultLabels`) to translate it.
import { defaultLabels, type Labels, LabelsProvider } from "@dobbykit/ui"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

export function KitLabels({ children }: { children: React.ReactNode }) {
  const { t, i18n } = useTranslation()
  const labels = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(defaultLabels)
          .filter(([key]) => i18n.exists(`dobbykit.${key}`))
          .map(([key, en]) => [
            key,
            typeof en === "function"
              ? (value: string) => t(`dobbykit.${key}`, { value })
              : t(`dobbykit.${key}`),
          ]),
      ) as Partial<Labels>,
    [t, i18n],
  )
  return <LabelsProvider labels={labels}>{children}</LabelsProvider>
}
