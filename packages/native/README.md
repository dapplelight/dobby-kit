# signet-native

Signet's look on React Native: `Switch`, `Tabs` and `Menu`, styled only from
`nativeTheme()` tokens, light and dark.

**Status: experimental, private, not published.** The behaviour (state, roles,
keyboard) comes from `@ui-sdk/react-native`, which is still being built. Until
it ships, the package type-checks against stand-in types (`types/peers.d.ts`)
and the tests run against stub renderers (`test/stubs.tsx`). Nothing here has
run on a device yet.

```tsx
import { SignetNativeProvider, Switch, Tabs, TabsList, TabsTrigger, TabsContent } from "@dapplelight/signet-native"

<SignetNativeProvider theme="editorial">{/* scheme follows the device */}
  <Switch aria-label="Wi-Fi" defaultChecked onCheckedChange={setOn} />
</SignetNativeProvider>
```

## Where the behaviour comes from

`src/behavior.ts` is the only file that imports `@ui-sdk/react-native` (an
optional peer), as `packages/ui/src/behaviors` does for `@ui-sdk/react`. The
renderer has no root export, only one subpath per component
(`@ui-sdk/react-native/switch`, `/tabs`, `/menu`). Parts keep UI SDK's shape:
`style` and `children` are values or functions of the part's state. Swap the
source there and no component changes. Once the package is published: install
it and delete `types/peers.d.ts` and the stub branch in `test/stubs.tsx`.

Known gap: the renderer's types do not list `hitSlop` (it reaches the host at
runtime, which the real-adapter tests check), so type-checking against its real
types fails on `Switch`. `Menu` is not in the adapter yet (branch `feat/rn-menu`).

## How `nativeTheme()` maps to the components

| Need | Token |
|---|---|
| Switch track on / off | `colors.primary` / `colors.input` |
| Switch knob | `colors.bgBase`, `radius.full` |
| Tab list, selected tab | `colors.bgElevated`, `colors.bgBase`, `radius.lg` / `radius.md` |
| Tab label | `fontSize.sm`, `colors.textPrimary` selected, `colors.textMuted` otherwise |
| `line` tab underline | `colors.foreground` |
| Menu popup | `colors.popover`, `colors.border`, `radius.lg` |
| Menu item | `colors.accent` highlighted, `colors.popoverForeground`, `colors.destructive`, `radius.md` |
| Sizes, padding, gaps | multiples of `spacing` |

Mode: `SignetNativeProvider scheme` or the device scheme; anything but `"dark"`
is light, as in `nativeTheme()`.

Not in `nativeTheme()` yet, so held in one object, `gaps` in `src/theme.tsx`:
the 44pt minimum target, animation duration, disabled opacity, border width and
font weights. Each is a candidate token.

## Accessibility and motion

Roles, `aria-checked`, `aria-selected` and `aria-disabled` come from the
behaviour layer. Every control reaches 44pt: tabs, items and the menu trigger
by `minHeight`/`minWidth`, the switch by `hitSlop`. The knob animates for
`gaps.duration`, or 0 when the system asks to reduce motion.

## Customising

1. Tokens: pick `theme` and `scheme` on the provider.
2. Props and text: `label`, `variant`, `size`, `disabled`, `aria-label`.
3. Style: `style` (plus `thumbStyle`, `knobStyle`, `labelStyle`) merges over the token styles.
4. Parts: `Tabs*` and `Menu*` are separate parts you compose; wrap or replace any of them.

## Tests

`bun run test` renders every component with stubbed `react-native` and
`@ui-sdk/react-native` in happy-dom (no React Native install needed, so CI is
unchanged). React Native Testing Library cannot run under bun, so tests assert
on resolved styles and `aria-*` props instead.

### Against the real adapter (local only)

`@ui-sdk/react-native` is unpublished, so CI uses the stubs. To run the same
suite on the adapter's source (Switch and Tabs; Menu stays stubbed until the
adapter ships it):

```sh
bun run test:real                                   # expects ../ui-sdk next to this repo
SIGNET_RN_ADAPTER=/path/to/ui-sdk/packages/react-native bun run test:real
```

Only the host primitives (`View`, `Pressable`, ...) are stubbed in that mode.
No link or path goes into `package.json` or the lockfile.
