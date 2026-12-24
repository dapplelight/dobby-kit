### lib (minor) and server (minor): sync a user's devices without accounts or a readable server

- New `@dobbykit/lib/devices`. `createDeviceGroup` joins devices with an invite link and a member's
  approval, then passes sealed messages between them; `createReplica` keeps an app's own tables the
  same on all of them, using the conflict rules in `./sync`.
- New `@dobbykit/server/mailbox`: holds sealed messages until every device has them. Run it as a
  Durable Object (`./mailbox/cloudflare`) or on a computer at home (`./mailbox/bun`).
- New `@dobbykit/server/net/tailscale`: `tailscaleState` says what is missing to reach a home computer
  from outside, and `homeAddresses` lists its addresses on the local network.
- New `bun run test:models`: TLA-ts checks the joining and removal protocols, and must reject broken
  copies of each.
