### create-dobby-kit: new web apps show Dobby Kit's labels as words, not keys

- A new web app showed text such as `dobbykit.close` in place of "Close", and
  its own test failed. The labels in `src/locales/en.json` were still grouped
  under the old name.
- The 62 labels missing from `en.json`, such as the date picker's and the log
  view's, also showed as keys. They now stay in English until you add them.
- To fix an existing app: in `src/locales/*.json` rename the `"signet"` group to
  `"dobbykit"`, and copy the new
  [`kit-labels.tsx`](https://github.com/dapplelight/dobby-kit/blob/main/packages/create-dobby-kit/template/src/components/kit-labels.tsx).
