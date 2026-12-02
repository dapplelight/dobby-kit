### signet-ui: defineComponent

- New `defineComponent` in `./behaviors`: define a component's state, api and parts with Signet's own types (UI SDK runs it underneath).

### signet-tokens (minor): motion values in the theme contract

- The contract now requires `--duration-fast`, `--duration-base`, `--duration-slow`, `--motion-distance` and `--motion-stagger` (83 required variables). Both bundled themes set them; a custom theme must add the two new ones. `./native` returns them as `motion`. The reduced-motion rule in `base.css` zeroes the distance and stagger.
