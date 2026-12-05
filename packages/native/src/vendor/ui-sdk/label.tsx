import type * as React from "react"
import { Text } from "react-native"

/**
 * Text that names a control. Native has no `<label for>`, so wrap the control in a Pressable part, like a Checkbox, and a press on the label presses it, or give the label an `id` and list it in the control's `aria-labelledby`.
 * @experimental
 */
function Label({
  id,
  ...props
}: React.ComponentProps<typeof Text> & { id?: string }) {
  return <Text nativeID={id} {...props} />
}

export { Label }
