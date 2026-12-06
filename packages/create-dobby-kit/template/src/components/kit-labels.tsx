// Dobby Kit's components say a few words by themselves ("Close", "Search…", table
// headers, aria labels). This passes them through t(), so they live in
// src/locales/*.json under "signet" with the rest of the app's text.
import { defaultLabels, type Labels, LabelsProvider } from "@dobbykit/ui"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

export function KitLabels({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const labels = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(defaultLabels).map(([key, en]) => [
          key,
          typeof en === "function"
            ? (value: string) => t(`dobbykit.${key}`, { value })
            : t(`dobbykit.${key}`),
        ]),
      ) as unknown as Labels,
    [t],
  )
  return <LabelsProvider labels={labels}>{children}</LabelsProvider>
}
