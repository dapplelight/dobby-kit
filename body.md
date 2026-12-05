Native PinComment, last of the native ports. Based on native-compare.

- Pin placement maths (`pointToFraction`, `pinPercent`, `firstWords`) moved to `ui/behaviors/pin-comment`; web PinComment is unchanged (web shots before and after are pixel-identical at 390 and 1440, light and dark).
- Native: numbered pins by percentage position, add mode (tap the image to drop a pin), tap a pin to open its thread in a bottom sheet (Modal, slides up, no slide with reduced motion) with comments, text input, Post and Resolve.
- Pins are buttons labelled "Pin N, first words". Colours and radii from tokens.
- Customising: `renderPin`, `pinColor`, `pinSize`, `pinIcon`, `renderSheetHeader`, `renderComment`, `hideHint`, `hideAddButton`, `style`, `pinStyle`, `sheetStyle`, and a `labels` object for all text.

Checked on a real Android phone, light and dark.

| Rest | Sheet open | Adding |
|---|---|---|
| <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-rest-dark.png" width=200> | <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-sheet-dark.png" width=200> | <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-add-dark.png" width=200> |
| <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-rest-light.png" width=200> | <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-sheet-light.png" width=200> | <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-add-light.png" width=200> |

Custom marker: <img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/pr-shots/native-pins/pins-custom-light.png" width=200>

Tests: ui and native suites pass, tsc clean, Biome clean.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
