### ui: npm scope is now @dobbykit

All Dobby Kit packages publish as `@dobbykit/<name>`, for example `@dobbykit/ui` (the `@dobby-ai` scope on npm belongs to another company). Replace `@dobby-ai/kit-` with `@dobbykit/` in imports and package.json.

### create-dobby-kit: new apps typecheck again

The generated `kit-labels.tsx` no longer fails `tsc` with a type conversion error.
