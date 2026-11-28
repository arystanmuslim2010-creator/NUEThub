> Historical frontend handoff. **Superseded by [docs/backend/00_READ_FIRST.md](backend/00_READ_FIRST.md)** and backend v1.0 specification on all conflicting business and technical rules. Do not implement the old global 75% threshold, unspecified billing/auth, demo mock generation or other placeholders against the approved contract.

# Backend handoff — preserve the frontend

## Source of truth

The delivered React source is the interface, not a request to reimplement the HTML. Use its CSS, markup, hierarchy and responsive behavior unchanged. Maintain the current AXIOM stack (React/Vite/TypeScript/Tailwind and Supabase). Work in a separate NUEThub repo and Supabase project. The approved v0.3.1 landing and workspace color theme are already implemented; backend work must not rewrite UI markup or replace animation. AXIOM's code is a donor for reusable infrastructure, not its production data.

## Integration sequence

1. Inspect AXIOM's exact current `src/lib/questionSystem.ts`, question-player logic, numbered bank, owned-content admin workflows, migrations and tests. Map compatible types/RPCs, measure differences and reuse selectively. Review all migration dependencies, RLS, grants, indexes, auth hooks and ownership semantics before using any migration. Create clean NUET test data. Do not copy environment secrets.
2. Adapt Supabase Auth/profile/roles and protected route access. Remove local admin toggle in production; admin roles must be enforced server-side. Add session loading/error states in existing visual styles. Implement persistent user profile.
3. Introduce concrete async adapters for the proposed methods in `src/services/backendContract.ts`. The current `localRepository` snapshots are demo-only. Keep the view models and selectors stable when changing persistence. Split server-backed state and ephemeral UI state; use loading/error states and retry/idempotency.
4. Implement and verify Question Bank. Filter by subject/topic/difficulty/status/bookmark/number. Reuse revision-pinned question sessions and ownership from AXIOM. Return public projections without answers; server grades a checked answer and returns explanation only when authorized. Keep independent bank IDs and revisions. Validate imported content as draft; stable numbering.
5. Practice Path: fixed stages ordered by subject, stage-owned content, completion requirement 75% for the demo (confirm production threshold with owner). Learned/fixed progress is unchanged when Adaptive toggle flips. Adaptive recommendations use first-attempt evidence, weak or unseen topics and wrong/unsolved questions; return a generated session, not a changed fixed curriculum. Persist drafts and resume.
6. Mock mode: official-style demo structure full 60 questions/120 minutes as two 30-question/60-minute sections, not a claim of official calibration. Separate reserved mock-owned questions, pin exact revisions at attempt creation. Custom mock from bank is an explicit separate mode. Deadline and time source are server-owned; save answer and flag in current section; reject late answers; submit/expire atomically and idempotently; lock submitted sections; show results and review only when complete. Raw correct/total and per-section results; never fake scaled scores. Check the official current format before production launch.
7. Analytics: derive from persisted, server-verified attempts (first attempts only for first-attempt rates), topic and subject breakdown, weekly activity, raw exam history. Update dashboards after mutation and restore on reload.
8. Vocabulary: own content/revisions, recall rating and context answer, spaced review due dates. Mastered requires both recall and correct context. Support 5/10-minute sessions and preserve progress cross-device.
9. Admin: server permissions; draft/publish/archive/restore, import validation, stage and mock ownership, audit trail. Do not expose grading keys to student API. Published revision identities must stay stable for history. Finalize full manual mock-paper authoring after agreeing workflow.

## Non-negotiable tests

- Anonymous/student access to admin and answer-key fields is denied.
- A student's result and data cannot be modified by another student.
- Bank/stage/paper ownership does not leak; revision pinning and archive maintain history.
- Adaptive toggle preserves fixed progress; stage completion enforced server-side.
- Exam reload cannot reset deadline; deadline expiry, section lock and duplicate submission are correct.
- Raw score and analytics are derived from verified grades.
- Vocab recall and contextual mastery persist separately.
- 1440px desktop and 390px mobile visual comparison to reference.

## Explicitly unresolved before production

Real NUET question corpus and rights, admin mock question authoring, authentic calibration, final authentication/role model, RLS policies, monetization, notification policy and deployment. None of these is implemented or approved by this frontend.
