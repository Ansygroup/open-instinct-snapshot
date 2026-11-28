# Console UI quality audit

Use this checklist when reviewing a console or status view. The checklist is a manual quality gate, not a claim that automated tests can judge visual polish.

## Information hierarchy
- [ ] The page states what it is and whether its data is live, stale, synthetic, or fixture-only.
- [ ] The most important status is visible before secondary detail; labels use plain English by default.
- [ ] Each section has one purpose. Repeated summaries, redundant cards, and decorative status pills have been removed.
- [ ] Empty, loading, unavailable, and populated states are distinct and useful.

## Layout and visual quality
- [ ] Spacing and type sizes follow a small, consistent scale; align related labels, values, and actions.
- [ ] Long identifiers, logs, and mixed-direction text remain readable without forcing page-wide horizontal scrolling.
- [ ] On narrow screens, content reflows in a deliberate order and controls remain easy to reach.
- [ ] Color is not the only signal for state; text labels and contrast remain sufficient.
- [ ] Remove generic decoration that does not aid scanning: unnecessary gradients, nested borders, ornamental icons, and card grids with no semantic grouping.

## Accessibility and interaction
- [ ] Headings are ordered, sections are named, and controls have visible labels and accessible names.
- [ ] Keyboard navigation follows the visual order; focus is visible and not lost after an update.
- [ ] Touch targets are comfortable; hover is not the only way to discover information.
- [ ] Motion is not required to understand status, and reduced-motion preferences are respected.

## Trust, privacy, and failure handling
- [ ] The view is read-only unless a separately reviewed action flow is explicitly required.
- [ ] Synthetic examples are clearly marked. Private values are omitted or redacted before rendering.
- [ ] User-controlled text is escaped and isolated for bidirectional display where needed.
- [ ] Stale or unavailable data is identified; the page does not imply a successful refresh or action that did not occur.
- [ ] No unexpected network, telemetry, credential storage, or executable skill/tool action is introduced.

## Review outcome
- Reviewer: <name or role>
- Date / revision: <date and commit>
- Findings: <specific issue, location, impact, and follow-up>
- Result: <pass | pass with follow-up | blocked>

### Round 30 status-view review

- Reviewer: Agent-assisted source and rendered-HTML review
- Date / revision: 2026-11-27 (Africa/Cairo), `super/round-30`
- Findings: The page remains explicitly fixture-only, local-only and read-only; it names its sections, omits memory values/provenance, and gives text labels for pass/review/fail states. The layout now uses a restrained spacing scale, responsive summary grids, and wrapping/isolation for long or bidirectional labels. The rendered-output tests check document metadata, section names, empty/invalid states, responsive CSS, escaped values, and absence of controls or network code.
- Follow-up: Browser-engine layout, keyboard/screen-reader interaction and visual contrast inspection on physical displays remain unverified in this sandbox; see [`KNOWN-LIMITATIONS.md`](../KNOWN-LIMITATIONS.md).
- Result: **Pass with follow-up** (static output and source review; not a browser accessibility certification).

### Round 31 static accessibility checks

The rendered status page is covered by `packages/web-console/test/round31-accessibility.test.ts`. The static checks require English document language, a single `h1`, a named `main` landmark, an `h1` → `h2` → `h3` hierarchy without skipped levels, and each named section's `aria-labelledby` to resolve to exactly one `h2`. Pass, review, and failure pills carry visible text labels. The invalid snapshot state retains the page heading and a `role="status"` message.

Contrast is calculated by the renderer's WCAG 2.x relative-luminance helper from the same color tokens interpolated into its inline CSS. Each pair meets the 4.5:1 normal-text AA threshold:

| Text/background pair | Computed ratio |
|---|---:|
| Body text on page | 13.5828:1 |
| Muted text on page | 5.5800:1 |
| Muted text on section | 6.0186:1 |
| Default status label | 8.5998:1 |
| Review status label | 8.0084:1 |
| Failed status label | 8.3422:1 |

These are static token and markup checks, not a full WCAG conformance claim. They do not measure rendered font sizes, actual browser compositing, physical-display conditions, focus behavior, or screen-reader output; those checks remain follow-up work.
