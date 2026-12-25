# @dobbykit/spec

The wire contract of [Dobby Kit](https://github.com/dapplelight/dobby-kit) as Zod: the error envelope and every error code with its HTTP status.

```bash
bun add @dobbykit/spec
```

Docs for the installed version ship inside the package: start at
`node_modules/@dobbykit/spec/docs/index.md`.

Generated, versioned JSON files in `schemas/`:

- `error-envelope.schema.json`
- `error-codes.json`
- `analytics-ingest-request.schema.json`
- `analytics-ingest-response.schema.json`
- `tracked-event.schema.json`
- `webhook-delivery.schema.json`
- `contract.json`: the theme contract's variable names, parsed from `packages/tokens/CONTRACT.md`. Names only; a DTCG export is a deliberate non-goal, since the contract has no values.

OpenAPI documents in `openapi/`:

- `auth.openapi.json`

Conformance cases in `conformance/`:

- `cases.json`

How to run them from any language: dobbykit.dapplelight.in/docs/packages/spec/conformance

Building a Python or Go backend against Dobby Kit: dobbykit.dapplelight.in/docs/packages/spec/conformance#python-or-go-backend

Docs: dobbykit.dapplelight.in/docs/packages/spec
