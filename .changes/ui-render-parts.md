### ui: Badge and the ready-made screens no longer use Base UI's render helpers

`Badge` and the screen parts that take a `render` prop now build on UI SDK.
Exports, props, markup, `data-*` state attributes and handler order are the
same.

One thing goes away: Base UI's `event.preventBaseUIHandler()` is no longer on
the events these parts pass to your handlers. If a handler on a `render`
element called it to stop the part's own action (for example an `InboxItem`
link that should not mark the item read), remove the call, which would now
throw. The part's handler always runs.
