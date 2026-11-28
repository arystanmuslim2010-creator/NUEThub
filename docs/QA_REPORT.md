# Frontend migration QA

Tested on 28 November 2026, Node 24.22.3 and Chromium headless.

## Automated build

- `npm run typecheck`: passed.
- `npm run build`: passed (Vite production bundle).
- `npm test`: all 7 tests passed.

## Browser smoke test

- Fixed stage completion, adaptive switch, preserved fixed milestones, paused practice resume.
- Bank question filtering, answering, bookmark.
- Two-section mock, flagged answer, reload retaining deadline, section submission, raw score 2/60.
- Vocabulary 5-minute flashcards and context practice.
- Profile update and admin question creation/publication.
- No browser JavaScript errors in this scenario.

## Screenshot regression

The old approved HTML and React version were rendered in the same Chromium at 1440×1000 (desktop) and 390×844 (mobile). Full-page screenshots were captured for 10 states at each width: Dashboard, fixed Practice Path, adaptive Practice Path, Question Bank, Mock Tests, Analytics, Vocabulary, Profile, admin overview, and admin question bank. All 20 pairs have identical dimensions. The percentage of pixels different at all was at most 0.64% of any screenshot (including transient focus/animation differences); some matched exactly. This is not a guarantee of pixel identity in every browser or every interaction state. The project retains the exact baseline HTML and the original CSS rules.

## Limits

Local prototype only; no remote backend, production authentication, permissions, server grading, or verified exam scaling. Strict TypeScript checks and production-grade error/security handling require additional integration work. Browser testing used Chromium only, not Safari or Firefox. Demo question content is synthetic.

## Landing extension (v2)

- TypeScript check and Vite build passed; total Vitest tests increased to 11 of 11.
- Tested landing in headless Chromium on 1440×1000, 390×844 and 320×750 viewports. No horizontal document overflow or JavaScript errors observed.
- Tested Fixed/Adaptive route control, sample question answer/reset, mock timer/flag, analytics filters, vocabulary reveal/rating, FAQ, mobile navigation, browser back, and reduced-motion behavior.
- Re-tested direct workspace route and the prior full workspace smoke scenarios after adding the landing.
- Standalone HTML (the built React app with inlined fonts, styles, and JavaScript) opened from a local file, including direct links to the bank and vocabulary workspace. No network dependencies are required for the demo.
- No Safari/Firefox, real backend, or deployment verification.

## NUEThub v0.3 — accepted landing and palette

- Node 24.22.3; typecheck, 15/15 Vitest tests and production build passed.
- Compared the built React landing with the approved standalone HTML in Chromium, including first screen at a desktop viewport (~1348px) and side-by-side 390×844 iframes. The visual composition and typography matched closely. This is a visual check, not a computed pixel-diff certification.
- Browser-tested scroll-controlled dark exam scene, direct app entry, Dashboard, fixed Practice Path, Profile dark theme, and the workspace at 390px. Automated tests cover frame mapping and reverse scrubbing, adaptive toggle, question feedback, flags, vocabulary and demo data isolation.
- Existing workspace tests continue to pass. The previous v1/v2 visual regression above remains historical; the new palette intentionally differs from the former blue/black palette.
- No Safari/Firefox, remote auth/backend, or deployed production verification.

## NUEThub v0.3.1 — smoother scroll

- TypeScript check, all 19 Vitest tests, and production build passed.
- Motion tests cover wheel-jump damping, reversal, settling, elapsed-time invariance at 5/60/120Hz and continuity over the five-scene timeline.
- Browser regression at viewport widths 1440 and 390 pixels: native scroll jump to 42% produced several intermediate playhead positions, settled at 42%, reversed to 7%, and settled there. No horizontal document overflow. The desktop hero and navigation to the dark Mock Tests scene were visually inspected.
- The cloud browser ran at a limited frame rate during the jump tests; these verify motion behavior, not a real-device FPS benchmark. Safari/Firefox and physical-device performance have not been verified.
- Workspace and backend integration contract remain unchanged.
