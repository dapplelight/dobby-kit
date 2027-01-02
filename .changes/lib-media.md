### lib: prepare and compare photos in the browser

- New `./media`: `preparePhoto` resizes and re-encodes as JPEG or WebP,
  `analyzePhoto` returns a 64-bit fingerprint, blur and brightness scores and an
  opt-in screenshot hint, `fingerprintDistance` compares two fingerprints.
