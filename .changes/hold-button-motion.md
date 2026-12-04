### kit-ui (minor): HoldButton and motion behaviours

- New `./components/hold-button`: `HoldButton`, hold to confirm without a dialog. Fills over `holdMs` (default 1200), drains on early release, pops a check when done; Space / Enter hold too. Tones `danger` and `default`, sizes `sm`, `md`, `lg`, an `icon` slot. Reduced motion keeps the fill and turns the pop and drain off.
- `./behaviors` adds `usePrefersReducedMotion`, `useRowSlide` (FLIP), `NumberRoll`, `useReorder` (handle drag, Alt+Up/Down, long press on touch), `useSwipeActions` and `usePresence`, built on UI SDK. All stop moving under reduced motion.
