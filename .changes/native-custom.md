### native: customise the first five parts

- `HoldButton`, `LogView`, `DiffView`, `TraceWaterfall` and `ScreenTile` take render props for their visual pieces (`renderLabel`, `renderRow`, `renderLine`, `renderFileHeader`, `renderBar`, `renderCaption`, `renderViewerControls`), inner style props (`labelStyle`, `fillStyle`, `headerStyle`, `rowStyle`, `bodyStyle`, `fileStyle`, `lineStyle`, `trackStyle`, `barStyle`, `detailStyle`, `cardStyle`, `captionStyle`, `controlsStyle`) and a `labels` object for the text. Defaults draw exactly as before.
