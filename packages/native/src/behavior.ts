// The one file that knows where behaviour comes from, like packages/ui's
// behaviors/index.ts. UI SDK's React Native renderer supplies it today; swap
// the source here and no component changes. Parts keep UI SDK's shape
// (`style` and `children` as functions of state) but get Signet names.

export type { MenuItemState, SwitchState, TabsTabState } from "@ui-sdk/react-native"
export {
  Menu as MenuRoot,
  MenuContent as MenuPopup,
  MenuItem as MenuRow,
  MenuSeparator as MenuDivider,
  MenuTrigger as MenuButton,
  Switch as SwitchRoot,
  SwitchThumb,
  Tabs as TabsRoot,
  TabsList as TabsBar,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react-native"
