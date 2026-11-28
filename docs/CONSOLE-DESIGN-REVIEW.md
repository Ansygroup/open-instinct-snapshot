# Packaged console design review

## Evidence and scope

Started `./open-instinct-super start 0` against a new temporary journal and fetched `/`, `/console.css`, `/bootstrap.js` and authenticated `/console/state` over `127.0.0.1`. Each returned 200. Ran the real renderer over that snapshot. The shell declared a viewport and a restrictive same-origin CSP; the rendered fragment showed two pending approvals below four other panels and empty lists for chat and permissions. No installed browser was found in PATH or the inspected local install/cache directories; no screenshots, real keyboard navigation, accessibility tree, or visual layout checks were possible. Component tests and HTML review below are not substitutes for those checks.

| Area | Problem in the Round 8 baseline | Proposed direction |
| --- | --- | --- |
| Structure and hierarchy | The packaged page nests two `main` landmarks. Chat and a single idle agent are above the owner's decisions. | One page landmark. Put the decision inbox first, activity next, and reference/context after that. |
| Labels and decisions | Basic form labels exist, but repeated Approve/Reject labels omit the target; a missing owner token leaves silent read-only rows. | Contextual action names, visible read-only explanation, and exact target IDs behind the controls. Never suggest a decision is live. |
| Keyboard and focus | Native controls are keyboard reachable in markup, but replacing `innerHTML` on a changed poll detaches the focused node. No explicit focus style. | Restore focus to the same action, locale or draft field; if a decision disappears, move focus to the inbox heading rather than another action. Add a visible outline. |
| Empty and error states | Empty lists mean loading, no records, or failure. Bootstrap writes a generic bearer error directly into a live region and it may go stale after a successful unchanged response. An action error disappears on repaint. | Explicit connecting/current/stale states, meaningful empty states, persistent action feedback, and no actions while data is stale. Distinguish connection/auth hints from action errors. |
| Contrast and responsiveness | Baseline `#14213d` on `#f5f7fb` computes to roughly 14.9:1 under sRGB; default control focus and contrast were not measured in a browser. A narrow viewport has little room with the shell padding, fixed margins and unbroken strings. | Keep dark body text, responsive logical padding and margins, wrapping controls and long labels, and distinct focus/error treatments. Verify at 320 CSS pixels, 200% zoom and forced colors on the owner machine. |
| Arabic and RTL | The shell only offers English and Spanish. Mixed Arabic/Latin approval and chat content lacks intentional direction isolation. | Isolate important user text with `bdi`; avoid physical-direction CSS in changed rules. A fully translated Arabic shell, RTL ordering and bidi punctuation still require browser review. |
| Ledger view | Timeline is only a short fixture activity/audit summary. It omits closure evidence, task IDs, and verification outcomes; it is not a ledger explorer. | Keep it labelled as a timeline. Later design a paged, read-only evidence view with task state, provenance, verification, and recovery context; do not expose raw audit or credentials. |

## Round 9 priorities

1. **Keep keyboard context.** Restore stable focus on changed snapshots and provide a safe fallback when a focused decision disappears. Remove the nested `main` and add a visible focus treatment.
2. **Explain connection and empty states.** Connect, empty, stale and recovered states must be distinct even when a poll recovers with 304. Preserve action failures across polls and suppress stale decision controls.
3. **Make decisions easy to find and identify.** Put approvals before generic activity, label each action with its target, and show why a read-only viewer cannot act. Use isolated direction for mixed-language approval text.

Round 10 acceptance should include screen-reader announcements without repeated poll chatter, tab/shift-tab through a disappearing approval, a 320 px viewport with long Arabic/Latin labels, focus and contrast in forced-colors mode, and manual verification of the task/decision distinction. None of these were browser-verified in Round 9.

## Implementation and validation

The three Round 9 priorities landed in `0b4c62f`. `pnpm --reporter=silent --filter @open-instinct/web-console test` passed 13 tests across API-port, component and DOM-shim files; the web-console and super-cli builds passed. These tests validate rendering/state transitions and focus bookkeeping against fixtures, not an actual browser accessibility tree or pixel layout. The packaged console was started and fetched on loopback with a fresh temporary state directory; no provider was contacted and no screenshot could be taken because no browser was installed.
