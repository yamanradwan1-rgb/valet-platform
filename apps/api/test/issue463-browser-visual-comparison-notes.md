# Issue #463 — Source-matched visual capture evidence

Scope: test-only capture environment. Base: `410650bedcd68d7f86d6290a5cd0e2c8fd73076a`.
Frozen prototype commit: `2166a6760803e1a5084c6230b15706549426d8c8`.
Frozen ZIP SHA-256: Guest `cc661d944479060647064811ea0c5a194ae177a155f7fbb4a10171ddf0c88da5`;
Dashboard `3c30464310194e1c636865277aaedaff758d8629d3126340c4965ac7244e280d`.

## Previously measured raw differences (not a new runtime receipt)

The earlier real P7 evidence owner `9952284af2365f9f62243e09c419c024` at
`7462e95b` was independently compared offline with the **actual** frozen
Guest screenshots using Pillow RGB, no masks/filters/resize. The frozen
`prototype-toolbar` occupies 47px; the comparison includes **all** 390×799
app pixels below this toolbar, beginning at y=0 in the real Guest capture.

| Frozen / real state | Changed RGB pixels / 311,610 | Mean absolute RGB difference |
| --- | ---: | ---: |
| Guest AR light / actual empty | 848 | 0.0097 |
| Guest EN light / actual empty | 848 | 0.0097 |
| Guest AR dark / actual empty | 20,316 | 0.4709 |
| Guest EN dark / actual empty | 22,977 | 0.6840 |

The original logo image bytes are identical. For both Light states, the
heading/star coordinates agree exactly after removing the toolbar. The main
Dark difference comes from the disabled submit fill: frozen RGB
`(21,66,141)` versus real RGB `(15,62,143)`. The frozen prototype has no
effective Guest session branding; the real test organization inherits
`#176BFF`, whereas unbranded Dark uses `#2575FC`.
Residual Dark glyph/color differences were **not** waived or explained.

The earlier Dashboard screenshot compared a full authenticated 1440×900
Analytics page against a mock 803×825 isolated section. Its real numbers were
4.75 average, 4/4 eligible, and 3×5 plus 1×4; the frozen numbers were 5.00,
4/5 eligible, 4×5. Whole-image raw pixel counts from that comparison are not
evidence of component parity.

## New test-only visual lane

- Visual Guest contexts each use a fresh completed visit and one enrollment,
  with locale/theme set before their first real navigation.
- Each new Guest state now records empty and immediate repeat, actual focused
  textarea, four-star selected-empty, five-star multiline, and (EN light)
  authenticated saved-submit state. Actual mounted AR dark/EN light captures
  widths 320/390/768/1280/1440 with overflow assertion; AR dark additionally
  captures 390×420 *simulated* reduced viewport. No fake keyboard is claimed.
- The Dashboard visual tenant is entirely separate from the functional E2E
  tenant. It has five actual completed visits (Nov 6, 7, 12 and twice Nov 13),
  four five-star ratings, two frozen comments, the frozen location label and
  the explicit Nov 1–26 period. The protected real Management UI renders it.
- Captures record loaded font faces, computed font stacks, scoped CSS tokens,
  browser platform/UA, host OS/architecture, layout boxes, viewport, document,
  DPR, scroll ancestry, and SHA-256. Section captures crop measured full-page
  document pixels, reject clipped viewports, and keep original screenshot
  pixels. New Dashboard captures all four locale/themes in collapsed, first
  expanded, second expanded, keyboard focus, closed and repeat states,
  including 320/390/768/803/1440 responsive states for EN light/AR dark.
- After P7 runs on its authorized owned PG17, the **offline-only** comparator
  takes the manifest owner and tested SHA:

  `node apps/api/tools/issue463-visual-raw-compare.mjs <owner-32hex> <candidate-40hex>`

  It reads **both complete, owner-approved ZIPs** from the pinned Git commit,
  verifies the complete ZIP SHA-256 values and checked-in overlapping PNG
  hashes, and extracts their original screenshots without altering sources.
  The approved Windows ZIP entries use backslashes; normalization applies
  only to in-memory filenames. The comparator writes unmasked absolute RGB
  diff PNGs and `visual-raw-compare.json` for **18 paired states**, plus
  repeat-capture A/B variance for 12 pairs. Each comparison records BOTH
  rectangles of actual overlapped pixels and EXACT unpaired pixels/rectangles
  on each image, including the 47px Guest toolbar on the frozen side. Frozen
  reference-only states and real captures without a corresponding frozen
  image are listed explicitly.

  **Dashboard ZIP snapshots are an isolated standalone mock and the new
  authenticated section is not geometrically aligned with them.** Dashboard
  top-left overlaps are raw *diagnostics*, not accepted visual similarity or
  correct component alignment. No nonzero difference or unmatched pixel is
  waived. The result always states `pixelAcceptance: false`.

## Outstanding exact-match blockers

1. Frozen Guest screenshots use the unbranded fallback theme; real Guest
   reads always include the effective organization/location branding.
   Changing production branding or injecting forged DOM styles is prohibited.
2. Frozen Dashboard IDs are hand-written `VISIT-*` strings. The real
   protected SQL derives the displayed pseudoreference as the first 12
   hex characters of SHA-256(UUID), so the exact frozen strings cannot be
   selected by setting an ordinary fixture UUID deterministically.
3. Frozen Dashboard is a standalone mock shell. The authenticated Analytics
   page adds its real layout and padding. No whole-page comparison may be
   claimed pixel-identical by masking those differences.
4. The archive includes original Guest/Dashboard and mock failure screenshots
   with no identical state in the new real-UI capture. They appear as
   `referenceOnly` with exact hashes rather than being silently skipped.
   Real unknown/conflict/unavailable/error transport-state capture remains a
   separate, genuine API/proxy testing obligation.
5. The historical mock gives its four rated visits timestamp
   `12:00:00Z`; the real visual fixture intentionally uses distinct same-day
   rated timestamps to obtain deterministic recent ordering. Its civil dates
   match, but exact timestamp and ID parity are not claimed.
6. A same-state repeat is environmental *diagnosis*, not proof of a matching
   browser/OS/font file binary. Physical mobile keyboard, touch, 200% zoom,
   error states, original production baseline and independent owner VR-01–07
   verdict are still open.

**No runtime acceptance is claimed for this new commit.** Prime must authorize
the owned disposable PG17 execution; the raw comparator must then run against
the exact newly tested candidate. The remaining component differences require
specific review, without a blanket waiver.
