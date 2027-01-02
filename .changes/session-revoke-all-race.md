### dobby-kit-server: sign out everywhere no longer misses a racing sign-in

- `kvSessionStore().revokeAll` now stores a per-user "signed out at" time and rejects every session created at or before it, so a device signing in at the same moment can no longer stay signed in.
