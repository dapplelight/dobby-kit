<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/dobby-mark-dark.svg">
    <img src="docs/brand/dobby-mark-light.svg" width="72" height="72" alt="Dobby Kit">
  </picture>
</p>

<h1 align="center">Dobby Kit</h1>

<p align="center">
  <strong>One TypeScript kit for web, Expo (iOS &amp; Android), and Tauri desktop.</strong><br />
  Shared theme tokens, component behavior, and reusable Hono + Drizzle backend modules — shipped as 14 versioned MIT packages.
</p>

<p align="center">
  <a href="https://dobbykit.dapplelight.in"><strong>Docs &amp; Playground</strong></a> &nbsp;·&nbsp;
  <a href="https://dobbykit.dapplelight.in/llms.txt"><strong>llms.txt</strong></a> &nbsp;·&nbsp;
  <a href="https://www.npmjs.com/org/dobbykit"><strong>npm (@dobbykit)</strong></a> &nbsp;·&nbsp;
  <a href="https://dobby.dapplelight.in"><strong>Dobby</strong></a> &nbsp;·&nbsp;
  <a href="LICENSE"><strong>MIT License</strong></a>
</p>

<p align="center">
  <a href="https://dobbykit.dapplelight.in">
    <img src="docs/brand/banner.png" alt="Dobby Kit — One TypeScript kit for web, mobile & desktop" width="100%" />
  </a>
</p>

---

## Start with your coding agent

Paste this into your coding agent (Dobby, Codex, Cursor, etc.):

```text
Read https://dobbykit.dapplelight.in/llms.txt and set up Dobby Kit in this project.
```

You can also connect the docs & recipes MCP server directly:

```bash
bunx @dobbykit/mcp
```

## Or scaffold from the CLI

Needs [Bun](https://bun.sh) 1.3 or later.

```bash
# Full-stack web app + Hono API
bunx create-dobby-kit@latest my-app --starter full

# Expo (iOS & Android) + Hono API
bunx create-dobby-kit@latest my-app --starter mobile

# Tauri v2 desktop app
bunx create-dobby-kit@latest my-app --platform desktop
```

See [packages/create-dobby-kit](packages/create-dobby-kit/README.md) for all starters (`full`, `api`, `mobile`, `desktop`) and flags.

### Add to an existing app

Install only the packages you need and keep them updated with `bun update`:

```bash
bun add @dobbykit/ui @dobbykit/tokens
```

```css
/* src/app.css */
@import "tailwindcss";
@import "@dobbykit/tokens/dobby.css";
@import "@dobbykit/tokens/base.css";
/* Tailwind v4 does not scan node_modules by default */
@source "../node_modules/@dobbykit/ui/dist";
```

```tsx
import { Button, DataTable, EmptyState } from "@dobbykit/ui"
// or import a single component to keep the module graph small:
import { Button } from "@dobbykit/ui/components/button"
```

When you want to own and customize a component's source in your repo, copy it in and pull upstream fixes with a 3-way git merge:

```bash
bunx @dobbykit/cli add button
# later, after customizing button.tsx locally:
bunx @dobbykit/cli upgrade button
```

---

## What's inside

- **UI & Native (`@dobbykit/ui`, `@dobbykit/native`, `@dobbykit/tokens`)** — React + Tailwind v4 components on Vercel's `ui-sdk`, React Native (Expo) components, Tauri v2 desktop starter, and shared theme tokens (CSS on web/desktop, generated JS tokens on native).
- **Backend & DB (`@dobbykit/server`, `@dobbykit/db`, `@dobbykit/lib`)** — Reusable Hono + Drizzle modules for Cloudflare Workers, D1, SQLite, and Postgres: sessions & device revocation, API keys, CSRF, rate limits, bot/disposable-email checks, field encryption, DB-backed workflows with retries & human approvals, and Hono routes exposed as MCP tools.
- **Payments & Growth (`@dobbykit/payments`)** — 10 web payment adapters (Stripe, Razorpay, Paddle, and more) plus App Store & Google Play verification feeding one double-entry ledger, with remote paywalls, feature flags, and signed webhook test fakes.
- **AI & MCP (`@dobbykit/ai`, `@dobbykit/mcp`)** — Streaming chat on Vercel's AI SDK, provider failover, pre-call spend caps, caching, and a docs MCP server for coding agents.

---

## Packages

All 14 packages are published to npm under `@dobbykit/*` (`create-dobby-kit` unscoped). Every export path and symbol is listed in [API.md](API.md).

| Package | What it does |
| --- | --- |
| [`@dobbykit/tokens`](packages/tokens) | Theme contract (`dobby` light/dark), OKLCH theme builder, CSS base styles, and generated native tokens |
| [`@dobbykit/ui`](packages/ui) | 70 token-driven React + Tailwind v4 components, behaviors, and 19 screen modules (including auth, account, billing, and admin) on `ui-sdk` |
| [`@dobbykit/native`](packages/native) | React Native / Expo components sharing theme tokens and interaction behavior with web |
| [`@dobbykit/lib`](packages/lib) | Typed API client, shared error envelope, formatters, forms, analytics, and crypto helpers |
| [`@dobbykit/server`](packages/server) | Hono / Workers modules: auth, sessions, API keys, CSRF, rate limits, abuse checks, notify, OAuth, and Hono-to-MCP |
| [`@dobbykit/db`](packages/db) | Drizzle helpers: user-scoped queries, money, field encryption, audit log, outbox, workflows, and entitlements |
| [`@dobbykit/payments`](packages/payments) | 10 web payment adapters + App Store & Google Play billing, double-entry ledger, webhooks, and GST |
| [`@dobbykit/ai`](packages/ai) | AI SDK streaming, provider failover, pre-call spend limits, caching, and structured LLM calls |
| [`@dobbykit/mcp`](packages/mcp) | MCP server giving coding agents Dobby Kit's docs, exports, components, themes, checks, and recipes |
| [`@dobbykit/cli`](packages/cli) | CLI for copying and upgrading UI source (`add`, `upgrade` 3-way merge, `diff`, `list`, `theme`, `check`) |
| [`create-dobby-kit`](packages/create-dobby-kit) | Scaffolder for web + API (`full`), API-only (`api`), Expo (`mobile`), and Tauri v2 (`desktop`) |
| [`@dobbykit/spec`](packages/spec) | Wire contract schemas, OpenAPI helpers, and conformance test cases |
| [`@dobbykit/test`](packages/test) | Local test fakes, signed webhook helpers, Playwright visual-regression helpers, and demo mode |
| [`@dobbykit/config`](packages/config) | Shared Biome preset and strict `tsconfig` bases (`react`, `worker`) |

---

## Theme contract

[CONTRACT.md](packages/tokens/CONTRACT.md) defines the interface between components and design: **83 required CSS variables** (color roles, radius, spacing, type ramp, shadows, motion) plus **16 optional slots** (charts, focus ring, brand accents).

- Swap one CSS import on web/desktop to re-theme every component.
- Generate custom light and dark themes from a single brand color with `@dobbykit/tokens/theme` (WCAG contrast checked).
- Run `bun run gen:native` in `packages/tokens` to generate matching React Native token objects from the theme CSS.

## Security checklist

Before shipping an API with `@dobbykit/server`, review the [server README](packages/server/README.md):

- [Middleware](packages/server/README.md#middleware): request IDs, secure headers, CORS, CSRF, and rate limits.
- [Rate-limit stores & IP trust](packages/server/README.md#rate-limiting-has-a-pluggable-store-on-purpose): set `trust` and use a durable store for auth routes.
- [Sessions & auth](packages/server/README.md#stored-sessions-devices-and-revocation): stored sessions, device revocation, signing-key rotation, and API keys.
- [Abuse protection](packages/server/README.md#bot-checks): bot checks, disposable-email blocking, and AI spend caps.
- [Workers-safe env](packages/server/README.md#env--workers-safe-configuration): validated config read lazily at request time.

## Conventions

Stack decisions live in [CONVENTIONS.md](CONVENTIONS.md): strict TypeScript, Vite + React, Tailwind v4, Hono, Drizzle, TanStack Form + Zod, and Biome. Everywhere Dobby Kit owns a behavior (error messages, retries, guard failures), it ships a working default and an override point.

## Status & Contributing

Dobby Kit 1.0 is the current release (see [CHANGELOG.md](CHANGELOG.md)). Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [PUBLISHING.md](PUBLISHING.md).

## License

[MIT](LICENSE)
