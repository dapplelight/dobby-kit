### ui (minor), create-dobby-kit: apps build again without `@legendapp/list`

- `LogView` moved out of the main `@dobbykit/ui` entry, with its types `LogViewProps`, `LogViewPart`, `LogEntry`, `LogLevel` and `LogLine`. Import them from `@dobbykit/ui/components/log-view`, and add `@legendapp/list` to the app.
- Since 1.1.0 it needed that optional package, so a Vite app that imported anything from `@dobbykit/ui` without it failed to build with `"LegendList" is not exported`. That included new `--platform web` apps.
- New apps pass their own `lint` again: two generated files were not formatted.
