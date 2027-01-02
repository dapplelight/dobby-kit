---
name: upgrade-server
description: Plan and verify an @dobbykit/server upgrade, including pre-1.0 apps with shared headers, stored sessions, or queued jobs.
---

# Upgrade the server safely

1. Read the resolved server version from the app's lockfile. Confirm the target and call `migration` with `package: "server"`, `from` and `to`. If it returns a warning, identify the uncovered range and consult the target release notes before claiming coverage.
2. Inspect entry bodies as well as breaking bullets. Match changes to actual imports and peers. Use `list_exports` and `get_export` to check replacement paths and signatures against the indexed version.
3. When upgrading from before 0.7.13, check which header producers, CORS allowlists, KV keys, cookies and queued jobs still use the old prefixes. Match them to the new names in the 0.7.13 release notes. Test an existing session and pending job against a disposable copy. Plan compatibility or a coordinated cutover with rollback before touching live state.
4. Update the package and lockfile together. Run typecheck, `check_app`, and focused route tests, including a rejected request and a successful authenticated request. Report versions, remaining rollout steps and any untested state transitions.
