# Decision Register & Release Questions
**Date:** 2026-11-28. Owner decisions are separate from recommended assumptions. Parameters may be accepted later without redesigning schema. Implementation is authorized locally as a proposal once user instructs coding agent; live production work requires explicit approval.

## A. Approved product decisions
| ID | Decision |
|---|---|
| D01 | Brand NUEThub; preserve frontend v0.3.1, forest-green palette and improved scroll-driven motion. |
| D02 | Retain Dashboard, Practice Path, Question Bank, Mock Tests, Analytics, Vocabulary, Profile; remove separate Learn/course LMS. |
| D03 | Hybrid Practice Path ON = adaptive, OFF = fixed; retain completed fixed milestones. |
| D04 | Monetization: free account gets partial access to practice and other features; paid subscription unlocks full published premium catalog. |
| D05 | Authorization: Google + Email. |
| D06 | Fixed Path: individually configurable threshold per stage. |
| D07 | Mock Builder: manual creation and structured import. |
| D08 | Online-first (no offline exam or offline grading in initial version). |
| D09 | Reuse existing AXIOM infrastructure selectively, avoid unnecessary fresh architecture and preserve approved design. |
| D10 | NUEThub is an independent project; content and exam rules should be editable via admin. |

## B. Proposed implementation defaults (not approved commercial terms)
| ID | Parameter | Proposed value | Reason |
|---|---|---|---|
| P01 | Free bank daily distinct content exposures | 10, eligible questions only, shared with adaptive | Useful taste and server cost/access control |
| P02 | Free Fixed Path | Explicit free sample stages; suggested first published stage per direction | Avoid unrestricted stage access |
| P03 | Free Adaptive Path | 1 session/day, up to 6 items, shared quota | Demonstrate key feature without bypass |
| P04 | Free mock | 1 designated preview attempt/account lifetime, owner chooses paper kind | Meaningful sample while protecting premium |
| P05 | Free vocabulary | 1×5min/day, up to 10 eligible words | Mobile daily habit |
| P06 | Free analytics | Basic metrics/history; premium advanced breakdown/filter | Do not confiscate earned results |
| P07 | Free quota reset | Asia/Almaty service calendar day (configurable versioned) | Server consistency |
| P08 | Paid grace | 0 by default for test; paid-through remains honored; configurable | Explicit access expiration |
| P09 | Active practice lease | 7 days max; retain checked feedback after expiry | Resume without indefinite premium content access |
| P10 | Between mock sections | Max 5min before automatic second section start; no client pause | Avoid indefinite gap, platform rule not official claim |
| P11 | Fixed completion | All items checked + individually configured threshold integer bps; UI suggestion 75%, no global threshold | Clear and assessment-based; editable |
| P12 | Adaptive | 10 items standard; deterministic weighted buckets 50/20/20/10; 5 checks minimum evidence | Explainable, cheap, tune based on logs |
| P13 | Vocabulary spaced review | now/today, 1/3/7/14/30d; both recall and context required | Retrieval and application |
| P14 | MCQ | 2–6 options, 5 default authoring, one correct | Flexible corpus, strict validation |
| P15 | Auth implementation | Verified email+password, reset and Google OAuth via Supabase PKCE; MFA staff | Avoid own auth infrastructure |
| P16 | Roles | Student/Editor/Admin/Owner, no role-based paid tier | Least privilege, owner-only role/grant |
| P17 | Score | Raw correct/total, per section; raw profile target | No official standardized score conversion |
| P18 | Max open sessions | At most one practice + one exam independently; explicit replace practice | Safe resume; not proctoring |
| P19 | Bounded APIs | Bank page 50/max100, practice max50, custom max60/120min, import 500 rows/10MB, media 5MB | Initial load/abuse guardrails |
| P20 | Recovery/performance targets | RPO 24h/RTO 4h, p95 <=500ms small reads and <=1s mutations excluding external calls under stated synthetic load | Targets only; verify budget & actual metrics |
| P21 | Preview and payment | Staging test driver, server-only, production disabled until approved provider | No fake subscriptions or unauthorized charges |

An owner may change these defaults before/during implementation. Centralize in versioned admin config where appropriate; do not bury them in frontend constants. Do not claim that these precise free limits are final. For material policy changes update specs, migrations, query/use tests and acceptance criteria.

## C. Unresolved before commercial launch
| ID | Required input / owner | Effect |
|---|---|---|
| L01 | Exact subscription price, currency, interval, optional trial/discounts, final free limits | No real offer or fake published amount until approved; development can use clearly marked test fixtures |
| L02 | Payment provider/merchant setup for target market, confirmed recurring payments/support, settlement, fees, signed webhooks and cancel/refund | Real payment adapter, sandbox acceptance and verified webhook required; no live checkout |
| L03 | Domain, Supabase/Cloudflare projects and region, staging isolation, OAuth production client, email sender / SMTP | Owner provisions/authorizes, exact callbacks tested; no AXIOM resources re-used |
| L04 | Authorized NUET-quality content + rights, exact taxonomy and sample/preview content, approved format at release | No actual published content sourced/copied without rights; compare NU official releases |
| L05 | Privacy/terms, minors policy, retention/export/deletion, payment/support and refund policy | Appropriate owner and qualified review before public launch, no legal compliance claim |
| L06 | Staff roster and owner access/MFA, recovery support and operations owner | Confirm roles, incident response, backup restore and deployment approvals |
| L07 | Scaled score calibration data and validation (optional later) | No conversion/predicted official score until credible evidence; raw score functional now |
| L08 | Exact break rule and stage prerequisites/threshold editorial choices, approved free sample quotas | Test defaults configurable, finalize in product acceptance before paid launch |

## D. Sources and provenance
Official references checked 2026-11-28 for public technical/format context; re-verify at deployment or if version changed. The product decisions and business defaults above are NUEThub proposals/owner choices, not requirements asserted by these sources.
- Nazarbayev University, Admission Policy and Procedures, No. 38 of 11.03.2026, clauses 3.3.5–3.3.6: [official PDF](https://nu.edu.kz/wp-content/uploads/2026/04/admission-policy-and-procedures-to-the-nazarbayev-university-foundation-year-program-and-undergraduate-program-of-nu-1.pdf). Two subjects; 30 MCQs and 60min per subject; scale 0–120 each; administrator may change format. Does NOT establish a validated raw -> scaled formula or our 5-minute break policy.
- [NU Center for Preparatory Studies admissions and specifications](https://cps.nu.edu.kz/admissions) — consult linked Mathematics and CTPS exam specifications when building taxonomy.
- [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [custom schemas](https://supabase.com/docs/guides/api/using-custom-schemas), [API keys](https://supabase.com/docs/guides/getting-started/api-keys) — grants, exposed schemas, role boundaries. Implement explicit tests.
- [Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [password auth](https://supabase.com/docs/guides/auth/passwords), [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking), [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow) — authentication patterns; verify configured project.
- [Cloudflare Pages React guide](https://developers.cloudflare.com/pages/framework-guides/deploy-a-react-site/) — target frontend hosting. No pricing/free-tier guarantee is made.
- Local source evidence: current accepted NUEThub `NUEThub_React_Frontend_v0.3.1.zip`, source modules, docs/LANDING_DESIGN.md and historical QA. AXIOM donor supplied `AXIOM-main (6).zip` (local inspect only); exact reuse candidates in AXIOM_REUSE_MAP. No inspection of live AXIOM or Supabase occurred in this specification task.

## E. Exclusions from v1
No AI chat/tutor, Learn/lessons, native mobile app, gamified leaderboard, certificates, live official exam or proctoring, offline secure content/grades, institutional tenancy, referral/affiliate system, payment-provider assumption, automatic translation or official score prediction. May be proposed separately after foundations. Do not silently add features requiring cost or redesign.
