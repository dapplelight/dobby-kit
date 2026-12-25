### server: insecureCookie for local Safari sign-in

- `SessionOptions` gains `insecureCookie` (and `appEnv`): omits `Secure` so Safari keeps the cookie on http://localhost. Throws when `appEnv` is production or staging. Ignored with `sameSite: "none"`.
