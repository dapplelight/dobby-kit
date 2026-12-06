### cli, test, create-dobby-kit: prepare `@dobbykit/cli` and `@dobbykit/test` for public npm publishing

- Remove `"private": true` from `@dobbykit/cli` and `@dobbykit/test`.
- Compile `@dobbykit/cli` to `dist/index.js`, point `bin["dobby-kit"]` at `./dist/index.js`, ship `dist/` only, and import `@dobbykit/tokens/theme` instead of a monorepo-relative path.
- Update `create-dobby-kit --describe` plans to emit `npx @dobbykit/cli` commands.
