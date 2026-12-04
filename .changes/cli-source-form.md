### create-dobby-kit, mcp, tokens, ui, lib: commands you can run while the CLI is not on npm

`PLAN.md` and the `plan_page` tool printed `npx @dobby-ai/kit-cli`, and the `recipe` tool, theme output and docs showed a bare `dobby-kit` command, but the CLI is not on npm, so none of them ran. They now show the run-from-source form, `bun path/to/dobby-kit/packages/cli/src/index.ts`, and say that `path/to/dobby-kit` is your clone of the repo.
