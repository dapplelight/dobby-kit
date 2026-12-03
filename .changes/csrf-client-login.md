### signet-server: command-line and extension sign-in behind `csrfMiddleware`

- `csrfMiddleware` no longer refuses form posts to `/token`, `/device/code` and
  `/revoke` of `clientLoginRoutes`. These routes never read a cookie, and a CLI
  or extension has no trusted `Origin` to send. `/device/approve` and your own
  routes are checked as before.
