<!-- Copyright (c) the project owner -->
# @open-instinct/arabic-ux

Backward-compatible Arabic UX facade re-exporting the `"ar"` locale pack from `@open-instinct/language-ux`.

New global and multilingual callers should import `@open-instinct/language-ux` directly (`detectLanguage`, `parseDateTime`, `parseApprovalVerdict`, `isolateBidi`, `formatSafeNumber`, `LOCALE_PACKS`). Existing callers of `@open-instinct/arabic-ux` continue to receive `detectDialect`, `parseArabicDateTime`, `isolateBidi`, `parseApprovalVerdict`, and `EGYPTIAN_STYLE_PRESETS` without breaking changes.
