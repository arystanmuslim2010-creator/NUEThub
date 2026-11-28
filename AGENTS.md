# Development guardrails — NUEThub

The frontend in this repo is the approved implementation. **Do not recreate screens from the reference HTML, use a different design kit, replace components with generic templates, or globally rewrite CSS.** Keep screenshots and responsive layouts stable unless the owner requests visual changes.

Read README.md and docs/backend/00_READ_FIRST.md before implementation. All docs/backend files are the canonical backend v1.0 specification; docs/BACKEND_HANDOFF.md is historical and superseded on conflicting rules. Use existing TSX screens and original CSS classes rather than generating new versions. The reference HTML is a visual test baseline only.

The approved marketing reference is `reference/NUEThub_Landing_Concept.html`. Do not reinterpret it from scratch. The original workspace reference establishes layout only; the current forest-green palette supersedes its blue values.

The next task is backend integration, using the current AXIOM repository's question-system, Auth/RLS, revision-pinned sessions, scoring, annotations and administration where compatible. Work in an independent NUET project/database; do not reuse AXIOM users, secrets, production database or credentials.

Preserve:
- 7 student nav destinations; 8 admin destinations
- Adaptive toggle and fixed milestones as independent concepts
- Bank, fixed stage and published mock question ownership boundaries
- Mock raw scoring, timed section deadlines, flagging and no answer keys until result release
- Vocabulary recall AND context practice, 5/10-minute mode
- Existing mobile/desktop and dark visuals
- Font license and bundled fonts

Do not ship the demo localStorage grading, auth/admin switch or embedded answer keys. Production uses authenticated server-side grade/deadline checks, revision pins, RLS and idempotency. Replace the demo actions by verified asynchronous adapters; never trust client-provided correct flags or scores. See the backend contract for a starting point, not an existing API. Confirm actual AXIOM schema/RPC signatures before mapping. No blanket migration copy. No official scaled score without validated calibration.

After changes run npm run typecheck, npm test, npm run build, then test the affected UI at 1440px and 390px against the reference. Require explicit approval for design changes. Add regression tests for scoring, permissions, progress, deadline expiry and data ownership.

## Landing page

The new marketing surface lives in `src/landing/`. Preserve the approved scroll-driven motion, pinned stage, product-screen composition, typography and responsive behavior independently of the workspace. Do not convert it into a stack of generic reveal cards. Keep scoped styles and the shared branding. Preserve the offset, scroll progress, reverse scrubbing, scene transitions, adaptive toggle, interactive question and flashcards, and reduced-motion fallback. Use the existing components, never inject the reference HTML. Keep the marketing demo isolated from learner data. Replacement of the demo backend must not introduce fictitious claims, fabricated results or unapproved design changes. The root route shows the landing; `#workspace` opens the approved workspace.

Preserve the v0.3.1 damped playhead: elapsed-time interpolation, passive native scrolling, cached geometry, stable heading grid, composited screen dissolves and reverse scrubbing. Do not replace it with wheel interception, per-frame React state updates, or instant scene switching.

## Backend execution contract (v1.0)
Owner approved: partial free access + paid subscription; Google and verified Email auth; individual stage thresholds; manual and import mock builder; online-first. Follow docs/backend/IMPLEMENTATION_PLAN.md from M0, use docs/backend/QA_ACCEPTANCE.md for gates. Do not use a fake paid status, expose premium content or keys, choose live payment provider/price, or create real charges without owner authorization. The proposed free limits are configurable defaults, not approved commercial terms. Preserve the approved frontend bytes except necessary, reviewed integration changes.
