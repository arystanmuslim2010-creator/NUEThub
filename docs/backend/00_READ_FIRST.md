# NUEThub · Backend v1.0 — Implementation source of truth
**Revision:** 1.0 · **Date:** 2026-11-28 · **Status:** specification, not implemented.

This package includes the approved, runnable React frontend v0.3.1. No production database, auth, billing, or server code has been implemented by this package. The prototype contains synthetic questions, local storage and local grading; those must not be used as production truth.

## Required reading in this order
1. This file and `AGENTS.md`.
2. [BACKEND_SPEC.md](BACKEND_SPEC.md) — product rules and decisions, including paid/free access, fixed/adaptive path, exam and vocabulary lifecycle.
3. [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) — canonical logical relational schema, security, constraints, indexes, migration sequencing.
4. [API_CONTRACT.md](API_CONTRACT.md) — production API and typed service boundary.
5. [AXIOM_REUSE_MAP.md](AXIOM_REUSE_MAP.md) — selective donor extraction, frontend mapping, migration plan.
6. [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) — tasks, dependencies, acceptance gates, deployment.
7. [QA_ACCEPTANCE.md](QA_ACCEPTANCE.md) — functional, security, concurrency, billing and release tests.
8. [DECISION_REGISTER.md](DECISION_REGISTER.md) — owner-approved rules, proposed configurable defaults and launch blockers.

## Owner-approved decisions
- Product name NUEThub. Forest-green theme and accepted scroll-driven landing v0.3.1 are the visual source of truth.
- Student destinations: Dashboard, Practice Path (fixed/adaptive), Question Bank, Mock Tests, Analytics, Vocabulary, Profile.
- Freemium: registered free account has partial access to practice and other educational features. A paid subscription gives access to the full published premium learning catalog. Free and paid are entitlements, not administrative roles.
- Authentication: Google + Email.
- Fixed Path: an individual passing threshold required for each stage, set by staff.
- Mock Builder: both manual authoring and structured import.
- Online-first initial release; no offline grading or exam attempt queue.
- Single question engine with distinct ownership for bank, stage and mock questions. Content versions and answered history are immutable. No fabricated official scaled scores.
- Keep all student and admin interface layout and landing motion as close as possible to existing implementation; required new auth/billing/lock/import states should extend established design tokens without redesigning existing screens.

## Working contract for coding agent
- Start from this project; donor AXIOM is provided separately as the owner's existing checkout/ZIP. Read donor read-only. Do NOT overwrite AXIOM, reuse its DB, OAuth client, production data, accounts, secrets, URLs, migration ledger, or copy unrelated lesson/course system.
- Read the current donor files explicitly and record path+revision+dependency mapping before coding. The donor inspected during specification planning was the supplied AXIOM-main snapshot, not live production.
- Implement locally first and one milestone at a time. Every milestone includes executable database, unit, integration, and UI verification appropriate to scope. Keep a task ledger with tests and evidence. No external writes or payment activation without owner approval.
- Existing docs/BACKEND_HANDOFF.md is historical. The backend docs in this directory supersede its unapproved 75% global/demo threshold, mock-builder gap, and its unspecified monetization/auth.
- No silent choice of payment provider, currency/price, commercial policy, live credentials or legal terms. Use proposed configurable beta defaults and a stub provider in local/staging only. Real paid launch is gated on approved provider, pricing and policy, verified sandbox and webhook integration. Do not simulate real payments or report them as working.
- Each public operation must be authorized against current DB role and entitlement. Protected question content, answer keys and staff data never enter public bundle, unauthenticated response or stale cache.
- Build with `npm ci`, `npm run typecheck`, `npm test`, `npm run build`. Add full database and browser scripts. Preserve all 19 frontend regression tests or update only when necessary to replace demo assumptions with the agreed behavior.
- First deliverable from implementation agent: M0 baseline audit + proposed clean schema migration sequence + reuse map; do not begin feature migrations before checking dependency and privileges.

## Documentation language
English implementation rules and technical identifiers; Russian owner summary in docs/backend/OWNER_SUMMARY_RU.md. Start here also references START_HERE.md in the root. All referenced table/operation names are target names, not existing functionality. Concrete SQL signatures and generated TS types must be verified during implementation. Where implementation details conflict, the owner-approved decision and explicit rule here take priority over prototype behavior.
