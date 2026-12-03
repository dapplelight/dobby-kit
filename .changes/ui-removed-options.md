### signet-ui (minor): BREAKING, options removed by the move to UI SDK, with upgrade steps

No code changes in this entry. It corrects the notes for `Checkbox` (0.5.10), `Tooltip` (0.5.11), `Popover` and `DropdownMenu` (up to 0.6.0): comparing their props with 0.5.9, the last version on Radix, shows that more was removed than those notes said, and some of it in patch releases. TypeScript rejects each option below.

**`Checkbox`**

- `Checkbox`: `asChild` has no replacement; style it with `className`.
- `Checkbox`: use `onCheckedChange` instead of `onChange`, and `defaultChecked` instead of `defaultValue`. Delete `onSelect`.

**`Tooltip`**

- `Tooltip` and `TooltipProvider`: delete `disableHoverableContent`; there is no replacement.
- `TooltipProvider`: delete `skipDelayDuration`; the next tooltip still opens at once just after another, but you cannot set how long that lasts.
- `TooltipTrigger`: for `value`, `defaultValue` or `onChange`, use `asChild` and set them on your own element.
- `TooltipContent`: instead of `asChild`, put your element inside it. Delete `forceMount`; a closed tooltip already stays in the page, hidden.
- `TooltipContent`: instead of `onEscapeKeyDown` or `onPointerDownOutside`, use `<Tooltip onOpenChange={(open, details) => …}>`: check `details.reason` (`"escape-key"`, `"outside-press"`) and call `details.cancel()` to stay open.
- `TooltipContent`: delete `avoidCollisions`, `collisionBoundary`, `sticky`, `hideWhenDetached` and `updatePositionStrategy`. It always flips when there is no room; `collisionPadding` sets the gap to the viewport edge.

**`Popover`**

- `PopoverAnchor`: instead of `virtualRef`, pass the point or the object with `getBoundingClientRect` as `anchor` on `PopoverContent`.
- `PopoverAnchor`: instead of `ref`, use `asChild` and put the ref on your own element.
- `PopoverTrigger`: for `value`, `defaultValue` or `onChange`, use `asChild` and set them on your own element.
- `PopoverContent`: instead of `asChild`, put your element inside it. Use `keepMounted` instead of `forceMount`.
- `PopoverContent`: instead of `onOpenAutoFocus`, pass `initialFocus` (a selector or element inside the popover); focus still moves in. Instead of `onCloseAutoFocus`, pass `finalFocus` (`"none"`, a selector or an element).
- `PopoverContent`: instead of `onEscapeKeyDown`, `onPointerDownOutside`, `onFocusOutside` or `onInteractOutside`, use `<Popover onOpenChange={(open, details) => …}>`: check `details.reason` (`"escape-key"`, `"outside-press"`, `"focus-out"`) and call `details.cancel()` to stay open.
- `PopoverContent`: delete `avoidCollisions`, `collisionBoundary`, `sticky`, `hideWhenDetached`, `updatePositionStrategy` and `deferPointerDownOutside`. It always flips when there is no room; `collisionPadding` sets the gap to the viewport edge.

**`DropdownMenu`**

- `DropdownMenu`: instead of `dir`, set the `dir` attribute on an element around the menu.
- `DropdownMenuPortal`: pass `container` to `DropdownMenuContent` instead, and `keepMounted` there instead of `forceMount`.
- `DropdownMenuContent` and `DropdownMenuSubContent`: move `loop` to `DropdownMenu` and `DropdownMenuSub`. Use `keepMounted` instead of `forceMount`. Instead of `asChild`, put your element inside.
- `DropdownMenuContent`: instead of `onCloseAutoFocus`, pass `finalFocus` (`"none"`, a selector or an element).
- `DropdownMenuContent` and `DropdownMenuSubContent`: instead of `onEscapeKeyDown`, `onPointerDownOutside`, `onFocusOutside` or `onInteractOutside`, use `onOpenChange={(open, details) => …}` on `DropdownMenu` or `DropdownMenuSub`: check `details.reason` and call `details.cancel()` to stay open.
- `DropdownMenuContent` and `DropdownMenuSubContent`: delete `avoidCollisions`, `collisionBoundary`, `sticky`, `hideWhenDetached` and `updatePositionStrategy`. They always flip when there is no room; `collisionPadding` sets the gap to the viewport edge.
- `DropdownMenuItem`, `DropdownMenuCheckboxItem` and `DropdownMenuRadioItem`: use `label` instead of `textValue`.
- `DropdownMenuSubTrigger`: delete `textValue`; there is no replacement.
- `DropdownMenuCheckboxItem`: instead of `onSelect`, use `onCheckedChange`, with `closeOnSelect={false}` to keep the menu open.
- `DropdownMenuRadioItem`: instead of `onSelect`, use `onValueChange` on `DropdownMenuRadioGroup`, with `closeOnSelect={false}` on the item to keep the menu open.
- `DropdownMenuCheckboxItem`, `DropdownMenuRadioItem`, `DropdownMenuSubTrigger`, `DropdownMenuGroup`, `DropdownMenuRadioGroup`, `DropdownMenuLabel` and `DropdownMenuSeparator`: instead of `asChild`, drop it and put your element inside (nothing goes inside a separator).
- `DropdownMenuTrigger`: for `value`, `defaultValue`, `defaultChecked`, `onChange` or `onSelect`, use `asChild` and set them on your own element.
- `DropdownMenuSubTrigger`: delete `onSelect`; use `onOpenChange` on `DropdownMenuSub`.
- `DropdownMenuItem`, `DropdownMenuRadioItem` and `DropdownMenuSubTrigger`: delete `defaultChecked`, `defaultValue` and `onChange`.
- `DropdownMenuCheckboxItem`: delete `defaultValue` and `onChange` (`defaultChecked` stays).
- `DropdownMenuRadioGroup`: delete `defaultChecked`, `onChange` and `onSelect` (`defaultValue` and `onValueChange` stay).
