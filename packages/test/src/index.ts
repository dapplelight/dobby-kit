/**
 * Fake providers with the real interfaces. Each records its calls for tests to
 * assert on. The notify fakes need `@dobbykit/kit-server` (they throw its
 * `NotifyError`); the other fakes that need a peer are subpaths: `./payments` (kit-payments), `./stores` (node:crypto),
 * `./ai` (`ai/test`), `./demo`, `./playwright`, `./overlay`.
 */
export * from "./clock.js"
export * from "./fetch.js"
export * from "./notify.js"
