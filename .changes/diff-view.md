### ui: DiffView

New `DiffView` (`@dobby-ai/kit-ui/components/diff-view`, also in the barrel): a unified diff, file by file, parsed in-house (`parseDiff`). Files open and close from their header (Enter and Space work), rows are tinted with a strong gutter strip, long lines scroll inside the file, and `annotations` put a toned note with the app's own buttons under any line. `layout` is `unified`, `split` or `auto` (two columns at 834px and up; phones always one). New labels: `diffSummary`, `diffLineCounts`, `diffStatus`, `diffAdded`, `diffRemoved`, `diffNoNewline`, `copyPath`, `copied`.
