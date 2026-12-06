### ui (minor): BREAKING — rename SignetMention and signet-* storage keys to DobbyKit

- Renamed `SignetMention` to `DobbyKitMention` and default localStorage keys (`signet-theme`, `signet-privacy-mask`, `signet:local-storage`) to `dobbykit-*` / `dobbykit:*`.
- Removed page block exports (`./blocks/analytics-dashboard`, `./blocks/list-detail`, `./blocks/settings`, `./blocks/auth-page`, `./blocks/onboarding`, `./blocks/pricing`, `./blocks/checkout-summary`, `./blocks/empty-page`, `./blocks/error-page`); compose from `@dobbykit/ui/screens/*` and primitives instead.
