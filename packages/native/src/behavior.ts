// The one file that knows where behaviour comes from, like packages/ui's
// behaviors/index.ts. UI SDK's React Native renderer supplies it today; swap
// the source here and no component changes. Parts keep UI SDK's shape
// (`style` and `children` as functions of state) but get Signet names.
// The renderer has no root export, only one subpath per component.

export type { MenuItemState } from "@ui-sdk/react-native/menu"
export {
  Menu as MenuRoot,
  MenuContent as MenuPopup,
  MenuItem as MenuRow,
  MenuSeparator as MenuDivider,
  MenuTrigger as MenuButton,
} from "@ui-sdk/react-native/menu"
export type { SwitchState } from "@ui-sdk/react-native/switch"
export { Switch as SwitchRoot, SwitchThumb } from "@ui-sdk/react-native/switch"
export type { TabsTabState } from "@ui-sdk/react-native/tabs"
export {
  Tabs as TabsRoot,
  TabsList as TabsBar,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react-native/tabs"
