### ui: QrCode component and standalone SVG export

- Added `@dobbykit/ui/components/qr-code` (`QrCode`, `encodeQr`, `renderQrSvg`, `qrMatrixToPath`, `QrCapacityError`, `QR_CAPACITY_BYTES`, `QR_QUIET_ZONE`) with all four ISO/IEC 18004 error-correction levels (defaulting to `medium`), a built-in four-module quiet zone, responsive mobile/tablet/desktop and `@media print` styling, loading/empty/capacity-error states, `LabelsProvider` copy defaults, and an optional standalone `#000000`-on-`#ffffff` SVG download control.
