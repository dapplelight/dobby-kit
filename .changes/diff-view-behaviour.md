### ui: DiffView draws a shared behaviour

- New `./behaviors/diff`: `parseDiff`, `pairLines`, `notesAt`, `splitPath` and `diffView` (which files are open, plus `onFileToggle`), for renderers that are not the web DiffView. `DiffView`'s props, classes and markup are unchanged.
