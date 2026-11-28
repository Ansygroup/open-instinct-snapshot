<!-- Copyright (c) the project owner -->
# @open-instinct/language-ux

Global, English-first internationalization (i18n) and locale UX layer for Open Instinct. Zero network dependencies, pure deterministic TypeScript functions.

## Capabilities

- **Typed Locale Packs (`LocalePack`)**: Pluggable packs for `en` (English default), `ar` (Arabic with Egyptian, Gulf, Levantine, MSA dialects + Arabizi), `es` (Spanish), `fr` (French), `hi` (Hindi Devanagari + romanized Hinglish), `pt` (Portuguese), and `de` (German). Each pack declares `id`, `direction` (`ltr | rtl`), language/dialect cues, numeral systems, date-time phrase grammar, strict approval/denial words, an explicit blocklist of casual filler words that must never approve money or phone calls, reply-style presets, and BiDi isolation rules.
- **Language & Dialect Detection (`detectLanguage(text)`)**: Returns `{ language, dialect?, direction, confidence, matchedCues, isCodeSwitched, scores }` across all 7 packs plus `mixed` code-switching awareness.
- **Timezone-Aware Date-Time Parsing (`parseDateTime(text, now, tz, localeHint)`)**: Delegates to locale packs (`en` primary, plus `ar`, `es`, `fr`, `pt`, `de`, `hi`). Ambiguous phrases (such as bare 12-hour times without AM/PM, weekend spans, or post-midnight relative day words) return explicit `candidates` and `ambiguous: true`—never silently guessing.
- **Strict Multilingual Approval Verdicts (`parseApprovalVerdict(text, token, localeHintOrOptions)`)**: Token-bound verification (`approve K7P2`, `yes K7P2`, `apruebo K7P2`, `approuve K7P2`, `موافق K7P2`, `reject K7P2`). Enforces that casual filler phrases in every locale (`ok`, `sure`, `sounds good`, `vale`, `dale`, `d'accord`, `ماشي`, `تمام`, `thik hai`, `alles klar`, `beleza`) **never** approve money or phone calls, and never settle bare approvals.
- **RTL BiDi & Safe Number Helpers (`isolateBidi`, `normalizeLocaleDigits`, `formatSafeNumber`)**: Wraps LTR islands (URLs, emails, E.164 phone numbers, `@handles`, approval codes) in Unicode `LRI..PDI` isolates (`\\u2066...\\u2069`) and converts Arabic-Indic (`٠-٩`), Eastern Arabic (`۰-۹`), and Devanagari (`०-९`) digits cleanly.
- **Opt-in Arabic RTL rendering**: Generated reply briefs (`renderLocaleStyleGuide`) and `renderLocaleHtmlDocument` share `resolveLocaleDirection`. Defaults remain LTR, including for `ar`; pass `{ rtlArabicSupport: true }` to opt Arabic into RTL. The HTML renderer emits `lang`/`dir` attributes and escapes body text.
