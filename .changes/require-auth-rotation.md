### signet-server: key rotation on routes that also accept API tokens

- `requireAuth` now re-sends a cookie signed with one of `previousSecrets`,
  signed with the current secret, as `requireSession` already did. Before, the
  old cookie was accepted but never replaced, so its holder was signed out once
  the old key was dropped.
