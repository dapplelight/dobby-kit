### server: insecureCookie for local Safari sign-in

- `SessionOptions` gains `insecureCookie` (and `appEnv`): omits `Secure` so Safari keeps the cookie on http://localhost. Throws when `appEnv` (else APP_ENV, else NODE_ENV) is production, staging or unset. Ignored with `sameSite: "none"`.
