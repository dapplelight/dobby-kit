import type { Metadata } from "next"
import { Geist_Mono, Hanken_Grotesk } from "next/font/google"
import { Provider } from "@/components/provider"
import { appName } from "@/lib/shared"
import "./global.css"

export const metadata: Metadata = {
  metadataBase: new URL("https://dobbykit.dapplelight.in"),
  title: {
    default: `${appName} — Write the business logic. Dobby Kit ships the rest.`,
    template: `%s | ${appName}`,
  },
  description:
    "Open-source full-stack TypeScript kit from Dobby: UI built on Vercel ui-sdk, Hono auth, 12-gateway payments, encrypted Drizzle DB, AI spend caps, workflows, and MCP by default.",
  openGraph: {
    type: "website",
    siteName: appName,
    url: "https://dobbykit.dapplelight.in",
    title: "Dobby Kit — Write the business logic. Dobby Kit ships the rest.",
    description:
      "Full-stack TypeScript for Web, React Native, Desktop, and Workers — UI on Vercel ui-sdk, Hono auth, 12-gateway payments, encrypted DB, AI budgets, and MCP.",
  },
  twitter: {
    card: "summary_large_image",
    site: "@trydobby",
    creator: "@trydobby",
    title: "Dobby Kit — Write the business logic. Dobby Kit ships the rest.",
    description:
      "Open-source full-stack TypeScript kit from Dobby: Vercel ui-sdk, Hono auth, 12-gateway payments, encrypted Drizzle DB, AI spend caps, and MCP.",
  },
}

const sans = Hanken_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans-ui",
})
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" })

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col antialiased">
        <Provider>{children}</Provider>
      </body>
    </html>
  )
}
