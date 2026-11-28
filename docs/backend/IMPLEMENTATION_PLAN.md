# Implementation Roadmap — NUEThub v1.0
Work independently from AXIOM. Use the current frontend as source, donor read-only. Follow this milestone sequence; each gate = implemented + tests + evidence + no unapproved visual change. Do not skip review, invent deployed success, or mix all migrations in one unreviewable change. Task IDs stable; update `docs/implementation/STATUS.md` (not yet created) and add decision notes as needed. First milestone local-only. Payment production blocked until owner approves provider and terms.

## M0 — Baseline and contract (T01–T05)
| ID | Implementation | Acceptance |
|---|---|---|
| T01 | Unpack frontend v0.3.1, git init/branch, record hashes and baseline | npm ci/typecheck/test/build succeed or documented blockers; 19 existing regression tests baseline; screenshots 1440/768/390, landing at scene anchors incl reverse |
| T02 | Inventory current AXIOM donor and exact migration/RPC/types/dependencies | Map precise filenames/signatures + donor revision/hash; identify reused and excluded code, permission review; do not touch live AXIOM |
| T03 | Design clean NUET SQL migrations and schema/DTO map | Review spec invariants and access architecture; no legacy lesson dependency; explicit migration order and test-only fixtures |
| T04 | Create implementation ledger, CI scaffolding, local Supabase environment and non-secret .env.example | Repeatable dev rebuild; no production project credentials; versions pinned in lockfiles, secret scan; secure schema grants plan |
| T05 | Resolve remaining launch questions vs beta configurable defaults | Decision register reviewed; no live checkout without approved provider/terms; no silent change to approved features |

**Gate M0:** owner can review exact baseline and migration/reuse design; no protected system claimed built.

## M1 — Foundation, Auth, Freemium (T06–T13)
| ID | Implementation | Acceptance |
|---|---|---|
| T06 | Dev DB schemas, accounts, profiles, roles, consent, status | Clean migration reset, verified user bootstrap idempotent, RLS/grants tests anon/A/B/staff; no role escalation |
| T07 | Supabase Google OAuth via configured staging client, email signup/password verification/reset | Full redirect/login/account linking test on real isolated staging; invalid callback/reset, signout/expired JWT; no production branding unless approved |
| T08 | Auth guard, session/account caches, profile UI, real role switching | Direct protected route blocked; verified login restores data; admin nav only staff; logout clears private cache; landing public during outage |
| T09 | Plan features/offers, quota counters, grant/lease helpers | Free vs premium verified on DB clock, paid expiry, feature gating, atomically reserved quota concurrency test |
| T10 | Typed API adapter and error/async framework | Tests for idempotency, expected revision, 401/403/429, actor change, proper loading/retry/empty; no fallback demo data |
| T11 | Billing provider abstraction + verified sandbox driver, checkout/event/state DB | Synthetic signed/duplicate/invalid/out-of-order events tested; checkout pending no access; provider not assumed; test driver impossible prod |
| T12 | Upgrade/paywall + billing/profile/settings views styled consistently | User sees usage/reset/lock; plan flow in TEST not actual charges; no fake pricing; expiry retains history |
| T13 | Admin restricted grant, audit, account export/delete request skeleton | Owner/MFA required for privilege or manual grant, audited; export/deletion worker gated on approved policy |

**Gate M1:** cross-user/role/plan grants protected, quota race tests pass, real isolated OAuth + Email verification works. M1 may remain staging-only pending consent/SMTP config.

## M2 — Content & Question Bank (T14–T21)
| ID | Implementation | Acceptance |
|---|---|---|
| T14 | Exam sections/subjects/topics + question ownership/version/key schema | Bank/stage/mock ownership invariants, number concurrency/never reuse, safe MCQ validation |
| T15 | Staff authoring + private media | Create/copy/edit, safe renderer math/image/table, reject invalid file, signed asset authorization; no learner key |
| T16 | Publish/review/version/archive/restore/corrections | Revision pinning and reviewed manifests, reject stale, unchanged active/historical grades, audit correction |
| T17 | CSV/JSON structured bank import | Preview per-row errors, rights/duplicate checks, commit all-or-nothing drafts, replay idempotent |
| T18 | Numbered bank catalog/filter/facets | Paged number/status metadata; inaccessible text/assets not leaking; 10k synthetic data indexes |
| T19 | Practice session start/resume/save/check/finish | Server grade, item refs, results, idempotency, cross-tab conflict, no full key payload |
| T20 | Bookmark/report/moderation | Owner scope, correct revision, idempotent set/remove irrespective stale local state |
| T21 | Frontend integration + bundle security | Bank & practice rendered using existing layout; free shared quota on disclosure, user-specific status; prod workspace no demo answer key or demo admin |

**Gate M2:** student can register, see bank, solve question, close/relogin, resume/see real history. Unauthorized call cannot get protected prompt or any unattempted key. Editor can't publish. Import and publish real staging test and visual QA.

## M3 — Hybrid Practice Path (T22–T26)
| ID | Implementation | Acceptance |
|---|---|---|
| T22 | Staff path/stage editor; stage-owned content, version pin and reorder | Explicit per-stage threshold mandatory, no bank dependency, publish consistency, archive/restore |
| T23 | Server fixed progression and completion | All checked + threshold, correct prereqs, no bypass/duplicate concurrent finish, completed stage remains after edit |
| T24 | Adaptive evidence + deterministic selector | Reproducible eligible unique selection, weak/unseen/wrong/spaced buckets, no mock questions, enforce bank quota, handle insufficient pool |
| T25 | Toggle, recommendations, resume and daily goals | ON/OFF persists and does not overwrite fixed progress; test independent subjects, in-flight switch, cross-device |
| T26 | Integration/regression | Full fixed/failed/retry/next-stage/adaptive/free/premium scenario and 390/1440 comparison |

**Gate M3:** both modes real data, settings and completion server-owned; no arbitrary unlock.

## M4 — Exam Engine (T27–T34)
| ID | Implementation | Acceptance |
|---|---|---|
| T27 | Versioned exam formats/papers/sections and reserved question ownership | Official-style full 2×30/3600s as config, one-section modes, draft/preview/publish |
| T28 | Manual mock builder and import | Add/edit/reorder sections and questions, validate order/count/classification; invalid manifests rejected, no mock questions in Bank |
| T29 | Start full/section/custom attempt | Pin all, current-section only, entitlement/preview lifetime quota atomic, one active; custom premium Bank-only |
| T30 | Server timing and reconciliation | DB time, deadline, bounded between/auto-start, no offline grace, disconnected expiry logic, immutable completed sections |
| T31 | Autosave selection/clear/flag/position and resume | Revision conflict and idempotency, lost response, cross-tab, reconnect, no keys/correctness |
| T32 | Submit/finish/result/review | Atomic duplicate/race handling, raw per section, blank incorrect, only complete release, abandoned no keys, correction audit |
| T33 | Frontend timers, lock/unsaved states and history | Existing Mock screens preserved; user sees real pending/saved, countdown from server, review/filter, raw score |
| T34 | Integration and performance | 60-item full two-section accelerated test (config fixture), real 120 min config validated, timestamp boundaries, paid expiry lease, 390/1440 UI |

**Gate M4:** full real mock on isolated staging, reload and two devices cannot reset timer, exact raw scores, no answer leakage.

## M5 — Vocabulary, Dashboard, Analytics (T35–T40)
| ID | Implementation | Acceptance |
|---|---|---|
| T35 | Staff word/context authoring versions/import/archive | Validation, source/rights, separate private keys, no unapproved content |
| T36 | Due selector + 5/10 minute sessions | Free one 5-min session, word scope; resume deadline, due-first selection, no offline |
| T37 | Recall/context separate events + review schedule | Known alone not mastered; repeated clicks no duplicate/schedule inflation; progress synced |
| T38 | Analytics and score correction projections | Correct distinct/first-epoch metrics with null empty, mock kind separation, date/timing, verified event source |
| T39 | Dashboard/Profile integration | Resume/daily goal/recommendation/actual progress, raw target goal, plan usage, theme |
| T40 | End-to-end student/admin journeys | Cross-device and cross-account, free vs paid, mobile dark mode, no synthetic production stats |

## M6 — Commercial integration, release readiness (T41–T48)
| ID | Implementation | Acceptance |
|---|---|---|
| T41 | Owner-approved provider offer/price/currency/interval, payment/cancel/refund policy, test merchant | Confirm local recurring support, verified external provider documentation/account; do not activate before authorization |
| T42 | Implement approved provider adapter + sandbox signed webhooks, checkout, reconciliation | All QA billing tests including out-of-order events and idempotency; no card data; monitored failure/retry; no real charges yet |
| T43 | Content readiness and owner audit | Authentic licensed question corpus, staff review and approved access flags; no synthetic content in prod catalog; source rights documented |
| T44 | Privacy/terms/retention/support + auth production config | Owner/qualified review incl youth; validated export/delete, policy versions; verified Google/SMTP/domain/callback settings |
| T45 | Full security, load and accessibility/visual QA | DB actual role/grant tests on staging, no unsafe public API/Storage/bundle keys, performance target measurement, 390/768/1440/Safari/Firefox/Chrome as supported |
| T46 | Backups and recovery rehearsal, observability | Restore new isolated DB+storage, compare row/asset/key counts & RLS, ledger, reconcile deleted accounts and billing; documented RPO/RTO/incident runbook |
| T47 | CI/CD + deployment plan | Cloudflare Pages separate env local/staging/prod, required VITE_SUPABASE_URL + publishable key/public app URL only, secrets server-side; exact redirects, immutable commit/digests, migration ledger staging matches, prod rollout/rollback owner-approved |
| T48 | Release and acceptance | Owner authorizes go-live including payments; staging sandbox green, production smoke with approved test accounts and no unsanctioned purchases; monitor outage, verify entitlement, remove tests; report exact limitations |

**Final GO gate:** functional QA all critical tests PASS, no Sev0/Sev1; real staging Auth/RLS/billing sandbox and restore verified; approved licensed content/terms/provider/pricing; current official format checked; no production changes until written owner approval. Public paid launch unavailable until T41/T42/T44/T46. Public free beta may be independently approved with billing disabled and appropriate privacy/auth/content/recovery verified.

## Branch, tooling, environments
- Source control: new NUEThub repo, trunk + short milestone branches, small commits with task ID, CI required; avoid committing donor archive or output secrets. Review all SQL migrations, log test output and environment label. pin Node-compatible version and dependencies in lockfile (baseline node version in root); verify actual packages, avoid automatic unrelated upgrades.
- Environments local/dev (synthetic data, mock provider); staging (isolated real Supabase, synthetic test accounts, actual auth sandbox and payment sandbox); production (licensed content, approved provider, no test driver). Preview builds must use staging/test or no backend; never production credentials or data.
- Store `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_PUBLIC_APP_URL` in env as public bindings only. Server secret/service role, provider tokens, webhook signing secret and SMTP secrets only in trusted secret store; no VITE_ prefix and no output/logs. Environment variable examples placeholders, not real values. Use provider-specific adapter names only after selection.
- CI commands: npm ci, npm run typecheck, npm test, npm run build, add `npm run test:db` (isolated Supabase migrations and role tests), `npm run test:e2e` (Playwright against staging/local), migration lint, secret scan, bundle scan, visual baseline reports. Verify database migrations from blank and upgrade/recovery on authorized disposable project. Never run unverified migration against production.
- Release checklist: backup + rollback/recovery tested; auth URLs exact and no wildcards in prod, security headers/CSP with allowed Supabase endpoints and tested fonts/math/asset URLs, private no-store data, redirects safe, no demo key bundle, hosted grants baseline, audit log access, billing webhook endpoints HTTPS and signature verified.
- Monitoring: sanitized structured logs (req id, code, duration, env), alerts for API error rate, auth/mail failure, webhook backlog, quota anomalies, deadline reconciliation, data export/deletion jobs, storage failure; no raw prompts or PII/keys in logs. Define support owner and incident escalation. Test alerting. Cost guardrails: use lean managed services; compare actual service limits and paid provider/domain fees before launch; do not promise $0.
- Deliver each milestone: code diff, migration list, task status, tests + exact environment, screenshots, known limitations, owner review. No claims "deployed" or "tested" beyond evidence.
