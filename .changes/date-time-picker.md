### ui: DatePicker and TimePicker components

- Added `@dobbykit/ui/components/date-picker` (`DatePicker`, `formatDate`): a field button that shows the date in words and opens a UI SDK month calendar (keyboard grid, min/max, today marker, bottom sheet on small touch screens). Value is an ISO date string or null, like a native date input.
- Added `@dobbykit/ui/components/time-picker` (`TimePicker`, `formatTime`, `timeSlots`): UI SDK hour, minute and AM/PM segments plus a clock button listing times every `step` minutes. Value is a 24-hour `"HH:mm"` string or null.
- Both expose `data-value` and `data-slot` for styling and tests; new `pickDate` and `chooseTime` labels in `LabelsProvider`.
