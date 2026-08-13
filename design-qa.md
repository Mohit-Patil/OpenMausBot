# Activity disclosure design QA

## Source visual

- Recording: `/var/folders/87/jvx9r1y53p38_4hn0jmczmnr0000gn/T/TemporaryItems/NSIRD_screencaptureui_28wpGe/Screen Recording 2026-08-13 at 8.40.30 AM.mov`
- Source dimensions: 2852 × 1816 physical pixels at 2× density (1426 × 908 CSS pixels)
- Duration: 9.737 seconds
- Source state: active assistant turn with progress text and repeated `web_search` rows
- Intent note: the recording documents the density/scrolling bug, while the requested Codex/ChatGPT-style collapsed disclosure defines the target interaction. This is a structural comparison, not a pixel clone of a target screen.

## Implementation captures

- Collapsed: `docs/screenshots/activity-disclosure-collapsed.png`
- Expanded: `docs/screenshots/activity-disclosure-expanded.png`
- Capture viewport: 1426 × 908 CSS pixels at 1× density
- Capture state: completed assistant turn containing four progress updates and 52 searches

## Full-screen comparison

Compared the normalized recording frame with the collapsed implementation in `/tmp/openmausbot-design-qa/before-after-full.png`.

- Before: each activity occupied a separate 34 px pill with roughly 46 px row pitch, pushing the final answer far below the fold.
- After: the full turn occupies one 44 px disclosure row when collapsed, with the final answer directly below it.
- Transcript width, assistant alignment, background, and surrounding application chrome remain unchanged.

## Focused comparison

Compared the activity regions in `/tmp/openmausbot-design-qa/before-after-activity-focus.png` and the two implementation states in `/tmp/openmausbot-design-qa/collapsed-expanded.png`.

- The raw `web_search` identifier is replaced by a human label and completed-state icon.
- The collapsed summary retains duration and action count without adding transcript height for each event.
- Expansion preserves the chronological four progress updates and all 52 searches in a bounded, independently scrollable panel.
- Search queries wrap beneath their action labels; completion and failure affordances remain visible.

## Fidelity surfaces

- Typography: retained the application's existing UI font, 13–15 px hierarchy, and markdown rendering.
- Spacing: one 44 px minimum hit target; expanded detail is capped at 420 px or 50 vh and remains within the existing 70% assistant column.
- Colors: reused existing `ink`, `panel`, `hairline`, `success`, and `danger` tokens.
- Image quality: no new raster UI assets; existing Lucide vector icons and mascot assets are unchanged.
- Copy: state labels are humanized (`Thinking…`, `Searching the web…`, `Worked for …`) while the expanded view retains the underlying query/detail.

## Interaction checks

- Pointer activation toggles the disclosure and updates `aria-expanded` from `false` to `true`.
- The header is a native `button` with `aria-controls`, so Enter and Space use standard button activation semantics.
- Expansion state is component-local and keyed by turn, so incoming events do not reset a user's choice.
- The default state is collapsed; the expanded timeline scrolls without expanding transcript height indefinitely.
- Motion uses a 200 ms ease-out transition and is disabled under `prefers-reduced-motion`.
- Browser console: zero warnings and zero errors.

## Findings

- P0: none.
- P1: none.
- P2: none.
- P3: none blocking handoff.

## Comparison history

1. Initial recording inspection identified repeated raw activity pills, unresolved spinners, and excessive auto-scroll.
2. First implementation capture verified a single completed summary row and final-answer proximity.
3. Expanded capture verified chronological detail, humanized labels, bounded scrolling, and query wrapping.
4. Final 1426 × 908 comparison found no blocking visual or interaction regressions.

final result: passed
