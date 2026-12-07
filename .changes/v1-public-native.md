### native (minor): publish @dobbykit/native publicly using @dobbykit/ui-sdk-react-native

- Removed the vendored UI SDK copy and local `.tgz` tarball in favor of the published `@dobbykit/ui-sdk-core` and `@dobbykit/ui-sdk-react-native` packages.
- Removed `"private": true`, enabled `dist/` compilation and exports, and wired `@dobbykit/native` into CI, `build:all`, `verify:publish`, and `release`.
