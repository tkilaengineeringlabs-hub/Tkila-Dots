# Interface translations

`en.ts` defines semantic keys and the `TranslationKey` type. `es.ts` must cover
all those keys; TypeScript catches missing translations. Reuse common keys for
shared actions. Use `{{name}}` interpolation rather than assembling sentences.
For counts, select the `_one` or `_other` key and pass `count`.

React components call `useLanguage()` to subscribe and `t(key, values)` to render
labels. `setLanguage()` persists `tkila-language`, updates the HTML `lang`, and
notifies consumers without reloading or remounting the application. Initial
selection uses a valid saved preference, then `navigator.language` (`es*` means
Spanish; otherwise English). Disabled storage does not prevent switching.
Other tabs follow storage events.

`localizeNotice()` is for application errors/notices that were stored before a
language change, including known server errors. It preserves unknown technical
diagnostics. Do not apply it to messages, model/tool output, names, documents,
Dot instructions, or other user content. Protocol values and AI instructions
must stay independent of the interface language. Date formatting uses the
selected locale. Editor labels are evaluated lazily so drafts remain intact.

To add a language, create its typed catalog, add it to `Language` and `catalogs`
in `index.ts`, update detection/validation, and add its native name to
`LanguageSelector.tsx`. Extend the catalog parity tests in `tests/i18n.test.tsx`.
No backend, database, or model configuration changes are needed.
