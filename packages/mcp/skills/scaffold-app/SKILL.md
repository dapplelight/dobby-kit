---
name: scaffold-app
description: Start a Dobby Kit web app, Hono Worker API, or composed starter and verify its first working route.
---

# Scaffold a Dobby Kit app

1. Check the destination and existing workspace scripts. Pick a new directory and a lowercase package name. Use `template: "web"` for Vite and React or `template: "api"` for a Worker. For a paired app, check the starter choices in `scaffold_app`.
2. Call `scaffold_app` with the name and template or starter. Review its command and next steps before running them. Without a shell, use `scaffold_files` for a single template and write its relative paths under the new root only. Composed starters require the CLI.
3. For the first screen, call `plan_page` with a short description, then confirm the selected parts with `get_component`. For an API feature, call `recipe` with the task and follow its verification steps.
4. Run the generated project's checks and smoke-test the route. Run `check_app` with the local project path over stdio, or a map of relevant files with secrets removed over HTTP. Report the app root, startup command, and any checks still pending.
