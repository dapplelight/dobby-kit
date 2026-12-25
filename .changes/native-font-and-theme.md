### native (minor), tokens (minor): your own font and theme on the phone

- native: new `FontProvider`. Every part inside it draws its words in your `fontFamily`; code stays monospace.
- tokens: new `defineNativeTheme(name, { base, light, dark, radius, fontSize })` in `./native`. Register over `"dobby"` to restyle every part at once.
- native: `Button`, `HoldButton`, `Tabs` and `TextField` grow with the phone's text size instead of cutting it off.
- native: a `ListRow` without `onPress` is no longer announced as a button.
- native: `MoneyAmount` shows ₹12,34,567 in every Indian language. Kannada showed ₹1,234,567, and Bengali and Marathi used their own digits.
