# UI SDK core for the native renderer

The archive contains the Apache-2.0 UI SDK core built from
[dapplelight/ui-sdk at 48d03005](https://github.com/dapplelight/ui-sdk/tree/48d0300571e76eb37e3cbed3da3a39a75e48c4c5/packages/core).
This is the same commit as the unchanged native renderer in
`../src/vendor/ui-sdk`. Published core builds tested at beta.19 and beta.24
lack the native popup driver.

To regenerate from that commit, run the fork's core package build. Pack its
`dist` and the fork's license with the package manifest's `publishConfig`
exports and imports applied. Keeping the archive here lets a clean checkout
resolve the exact core without a local fork checkout or a registry release.
The web kit retains its own core dependency.

SHA-256: `964aa6d2a50f8c352cf25fcdcea92e172cb34c977a3cc4ec7139d9a43b08ccf4`.

Switch to the matching published packages when both the renderer and its
popup driver can be installed together.

## Updating the fork

Compare the fork's `feat/react-native` with upstream UI SDK's `main` on a
weekly cadence and before pulling in a new primitive. Treat a new upstream
release as a prompt to review the changes. Bring those changes into an
integration branch in the fork, resolve conflicts there, and run core and
React Native checks before promoting the fork revision.

Refresh the unchanged renderer sources and the matching core build in the
same Dobby Kit draft PR. Record the fork commit in the renderer provenance
and the core archive checksum in this file. Review the changed exports and
behavior, run the native tests and typecheck, and bundle the Expo demo.
Exercise any changed touch, focus, dismissal, and back behavior on a phone.
Keep the previous revision available until the update passes those checks.
