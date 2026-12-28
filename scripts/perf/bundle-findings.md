# Bundle findings (PR3 study)

Measured on 2026-12-28 from `7615371` with
`node scripts/perf/bundle-report.mjs --top 400`. The report attributes generated
(minified) characters from `app.js.map`, so it shows what the bundle contains, not source
size. Treat it as an approximation: a minified line that holds code from
several modules is charged to the segment that starts it.

`app.js` is 3,174,186 bytes raw, 855,350 gzip, 756,635 brotli.

## Composition

| Bucket | Minified | Share |
| --- | ---: | ---: |
| `@standardnotes/web` (this app) | 1,151,427 | 36.3% |
| `node_modules` | 1,120,095 | 35.3% |
| `@standardnotes/snjs` | 323,283 | 10.2% |
| `@standardnotes/services` | 193,005 | 6.1% |
| `@standardnotes/models` | 137,665 | 4.3% |
| `@standardnotes/ui-services` | 75,532 | 2.4% |
| rest (api, encryption, features, responses, utils, i18n) | ~100,000 | 3.2% |

Largest single modules:

| Module | Minified |
| --- | ---: |
| `libsodium` | 469,834 |
| `react-dom` | 128,958 |
| `libsodium-wrappers` | 83,547 |
| `lodash` | 70,140 |
| `mobx` | 51,933 |
| `@standardnotes/icons` | 48,889 |
| `dompurify` | 21,601 |
| `qrcode.react` | 15,241 |

`libsodium` plus `libsodium-wrappers` is 553 KiB of the bundle and is required
for encryption. `react-dom`, `mobx` and the icon set are required for the UI.
None of that is removable without changing the product or its crypto.

## Candidates examined

- **`@react-pdf/renderer`** is a declared web dependency but appears nowhere in
  the bundle or in source imports. Removing it from `package.json` changes no
  bytes; it is only an install-time cleanup.
- **`lodash`** (70 KiB) enters through barrel imports in
  `packages/models`, `packages/utils` and `packages/api`
  (`import { remove } from 'lodash'`). Switching to per-method imports would
  keep most of the library out. Estimated saving after shared helpers: 40 to 50
  KiB, or 1.3% to 1.6% of `app.js`.
- **`dompurify`** (21.6 KiB) is pulled by `sanitizeHtmlString` in
  `packages/utils/src/Domain/Utils/Utils.ts`. That function has no caller in
  web, snjs, services, models, ui-services or api. Deleting it would save 0.7%,
  but it is a public helper in a shared package and a future editor import would
  bring it back.
- **Premium, vault, files and purchase UI** still included, but module by module it
  is small. The largest affected modules are `FilesController` (13.6 KiB),
  `SuperExportModal` (4.7 KiB), `EditVaultModal` (5.8 KiB), `Vaults` (5.3 KiB)
  and `FilePreviewModal` (6.5 KiB). Removing the whole set is unlikely to reach
  100 KiB, and each removal has to unpick dependency wiring.

## Conclusion

The initial PR3 target, a 5% reduction in `app.js`, is not reachable with a
safe batch. The only two clean cuts found, lodash per-method imports and the
unused sanitizer, add up to roughly 2% and touch shared packages for a small
transfer win. Per the plan, PR3 ends as a study instead of forcing removal.

If this work resumes, the order that pays is:

1. per-method lodash imports, verified with the web test suite and the same
   source-map report;
2. delete `sanitizeHtmlString` only if a grep across all packages still shows no
   caller;
3. revisit feature-module removal only when a feature is already being deleted
   for product reasons, not for bytes.

Lazy loading (PR4) was not attempted. The surfaces it targets, preferences,
history, import and the command palette, are tens of kilobytes combined, far
from the 15% eager-JS target and below the noise of this bundle. The command
registration problem described in the plan also makes it a behavior change with
little payoff.
