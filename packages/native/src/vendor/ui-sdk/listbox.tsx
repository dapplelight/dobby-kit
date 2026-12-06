import {
  listbox as listboxPrimitive,
  type ListData,
  type ListboxItemProps,
  type ListboxItemState,
  type ListboxOptions,
  type ListboxState,
} from "@ui-sdk/core/listbox"
import type * as React from "react"
import { Pressable, View } from "react-native"
import { notLabel } from "./children"
import { ListItems, type ListParts } from "./list-items"
import {
  createParts,
  useHandle,
  usePart,
  usePrimitive,
  type PartProps,
} from "./use-primitive"

const parts = createParts(listboxPrimitive, {
  item: Pressable,
  "item-indicator": View,
  "item-icon": View,
  group: View,
  "group-label": View,
  separator: View,
})

// Element props that mean something else on a listbox part.
type Clashing = "value" | "defaultValue" | "onChange" | "onSelect"

/**
 * The props of `Listbox`.
 * @stable
 */
type ListboxProps<
  T = string,
  Multiple extends boolean | undefined = false,
> = Omit<
  PartProps<typeof View, ListboxState>,
  Clashing | keyof ListboxOptions
> &
  ListboxOptions<T, Multiple> & {}

/**
 * An always-visible list to choose one option from, or several. It keeps its value in state, with no hidden native input, so `name`, `form` and `required` are accepted and ignored, and it does not join a `Field`.
 * `T` is inferred from `value`, `defaultValue`, `items` or `onValueChange`, and
 * `multiple` makes the value a list.
 * @stable
 */
function Listbox<T = string, Multiple extends boolean | undefined = false>({
  value,
  defaultValue,
  onValueChange,
  multiple,
  activation,
  deselectable,
  orientation,
  loop,
  virtualFocus,
  keepInView,
  items,
  itemToValue,
  isItemEqualToValue,
  onHighlight,
  disabled,
  readOnly,
  required,
  name,
  form,
  controller,
  debug,
  children,
  ...props
}: ListboxProps<T, Multiple>) {
  const listbox = usePrimitive(listboxPrimitive, {
    value,
    defaultValue,
    onValueChange,
    multiple,
    activation,
    deselectable,
    orientation,
    loop,
    virtualFocus,
    keepInView,
    items,
    itemToValue,
    isItemEqualToValue,
    onHighlight,
    readOnly,
    required,
    form,
    controller,
    debug,
    name,
    disabled,
  } as ListboxOptions<any, any>)
  // Without children, a data listbox renders its items.
  const content = (state: ListboxState) =>
    typeof children === "function"
      ? children(state)
      : (children ?? (items && <ListboxItems items={state.items} />))
  // The props left once the options are taken out, which TypeScript can't see for every `Multiple`.
  const element = props as PartProps<typeof View, ListboxState>
  return usePart(listbox, "root", {}, { ...element, children: content }, View)
}

/**
 * An option. Pressing it selects it, or toggles it with `multiple`. Put its text in a `Text`.
 * @stable
 */
const ListboxItem = parts.Item as <T = string>(
  props: Omit<PartProps<typeof Pressable, ListboxItemState>, Clashing> &
    ListboxItemProps<T>
) => React.ReactNode

/**
 * The check inside a selected item. Rendered while it's selected, or always with `keepMounted`.
 * @stable
 */
const ListboxItemIndicator = notLabel(parts.ItemIndicator)

/**
 * An icon inside an item. Screen readers and typeahead skip it, and `mirror` flips it in right-to-left text.
 * @stable
 */
const ListboxItemIcon = notLabel(parts.ItemIcon)

/**
 * A group of items, named by its `ListboxGroupLabel`.
 * @stable
 */
const ListboxGroup = parts.Group

/**
 * The group's heading, which names the group. Put its text in a `Text`.
 * @stable
 */
const ListboxGroupLabel = parts.GroupLabel

/**
 * A line between items or groups, hidden from screen readers.
 * @stable
 */
const ListboxSeparator = parts.Separator

/**
 * Renders data items. Used by data listboxes, and available for custom layouts.
 * @stable
 */
function ListboxItems({ items }: { items: ListData<unknown> }) {
  const listbox = useHandle(listboxPrimitive)
  return (
    <ListItems
      items={items}
      parts={listParts}
      keyOf={listbox.api.internal.keyOf}
    />
  )
}

const listParts: ListParts = {
  Item: ListboxItem,
  Group: ListboxGroup,
  GroupLabel: ListboxGroupLabel,
  Separator: ListboxSeparator,
}

export { createListboxController } from "@ui-sdk/core/listbox"
export type {
  ListData,
  ListGroup,
  ListHighlightDetails,
  ListItem,
  ListSeparator,
  ListboxApi,
  ListboxChangeOptions,
  ListboxController,
  ListboxItemIconProps,
  ListboxItemIconState,
  ListboxItemIndicatorProps,
  ListboxItemIndicatorState,
  ListboxItemProps,
  ListboxItemState,
  ListboxOptions,
  ListboxPrimitive,
  ListboxState,
  ListboxValue,
  ListboxValueChangeReason,
} from "@ui-sdk/core/listbox"

export {
  Listbox,
  ListboxGroup,
  ListboxGroupLabel,
  ListboxItem,
  ListboxItemIcon,
  ListboxItemIndicator,
  ListboxItems,
  type ListboxProps,
  ListboxSeparator,
}
