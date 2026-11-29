# NUEThub — React frontend v0.3.1 + backend specification v1.0

Backend integration instructions: start with [docs/backend/00_READ_FIRST.md](docs/backend/00_READ_FIRST.md). This package adds the specification only; source UI and prototype behavior remain v0.3.1.

v0.3.1 improves the pinned landing story: damped native-scroll playhead, continuous scene dissolves and stable layout. The workspace and backend integration contract are unchanged.

This is the **working React migration of the approved NUEThub scroll-driven landing and existing student/admin workspace**, not a visual brief. The approved landing HTML is preserved in `reference/NUEThub_Landing_Concept.html` for visual regression only. The earlier workspace HTML is a structural/layout baseline; its blue palette is superseded. Do not render or embed the references or regenerate their designs.

## Run

Use Node 24.22.3. The project and CI read this version from `.node-version`.

```sh
npm ci
npm run dev
# open http://localhost:5173 (landing)
# http://localhost:5173/#workspace (existing workspace)
npm run typecheck
npm test
npm run build
npm run preview
```

The workspace supports direct links such as `/workspace/question-bank`, `/workspace/vocabulary`,
and `/workspace/admin/students`. Refresh and browser history restore the requested section.
Practice, Mock and Vocabulary session links include a server-issued `session` identifier.
They require authentication and the server checks session ownership before restoring saved progress.

For local Supabase, install the pinned CLI with `npm ci`. See the [T04 environment checks](docs/implementation/STATUS.md#t04--локальное-окружение-и-ci) for the local startup and reset commands.

Vite + React 19 + TypeScript + Tailwind CSS 4. The approved landing CSS, font assets, workspace layout and responsive breakpoints are preserved. The workspace now uses the approved forest-green / muted-olive palette in light and dark modes. Tailwind theme and utilities are configured without Preflight to avoid layout resets. Production builds output to `dist/`.

## Structure

- `src/landing/`: approved marketing surface: `Landing.tsx`, `PreviewScreens.tsx`, `VocabularyPreview.tsx`, `useStoryMotion.ts`, and scoped `landing.css`.
- `src/app/`: React shell, navigation, observable workspace state, modal/toast state and clock.
- `src/components/ui.tsx`: shared UI primitives and icons, rendered as React elements.
- `src/pages/`: Dashboard and Analytics.
- `src/features/`: Practice Path, bank, question player, exams/results, Vocabulary, Profile, admin. Each feature contains the screen and corresponding local actions.
- `src/domain/`: typed entities and selectors; demo question keys are intentionally NOT private.
- `src/data/demo.ts`: original demonstration questions, fixed stages, papers and words.
- `src/services/localRepository.ts`: versioned localStorage demo persistence.
- `src/services/backendContract.ts`: proposed asynchronous backend boundary (types only; no actual calls).
- `src/styles/index.css`: approved prototype stylesheet, reusable classes, responsive/dark themes.
- `docs/LANDING_DESIGN.md`: landing structure, motion and integration guide.
- `docs/BACKEND_HANDOFF.md`: implementation sequence for integrating AXIOM's existing question system.
- `reference/`: approved landing and original workspace HTML visual baselines (not runtime code).
- `tests/`: logic and React UI regression tests.

## Current status and constraints

All seven student navigation items and the eight admin tabs are included. The marketing preview uses isolated sample data. Header and closing CTAs open the real workspace; the hero preview button opens the interactive demo selector. Practice Path's adaptive toggle preserves fixed progress. Local demo supports practice, mock timing and section locks, vocabulary, bookmarks, exam results, analytics, local content authoring and archive/restore. Browser state is persisted locally and is separate from any AXIOM database.

This is a frontend baseline, NOT a secure LMS or a deployed product. No authentication, server access control, real student data, paid features, server grading, exam security or cross-device sync exists. Demo answers are in the source bundle. Scores are raw; no claim of official NUET scaling. Demo questions are synthetic and not exam-quality content.

The SPA navigation preserves the old interaction behavior; production may add route URLs through the existing AXIOM router. The TypeScript base has typed domain models but strict null checks are deferred until integration. Start from these components and replace data/actions; don't redesign the UI.
