# Acceptance Matrix — NUEThub Backend v1.0
Mandatory planned tests. This table is not a report of completed tests. For every test record environment, commit, fixture IDs (synthetic only), command/test file, expected/actual, status, evidence. Critical tests must pass on real isolated Supabase staging, not only mocked front or PGlite. Use separate Student A free, Student B free, Student P paid with expiring test entitlement, Editor, Admin, Owner, anonymous. Seed authorized test offers only. Test role SQL + actual API/Storage/JWT paths because UI hidden controls are not security. For time scenarios use injected DB-controlled test timestamps in isolated environment; production uses DB clock and never accepts client time.

| ID | Scope / scenario | Expected | Gate |
|---|---|---|---|
| AUTH-01 | Anonymous entry /workspace and nested protected links; direct RPC | Redirect to branded login; no real prompts, keys, learner data; public landing renders | M1 |
| AUTH-02 | Google OAuth staging + email signup, verification, reset | Actual round trip; unverified email cannot access; secure callback/recovery; expired link clear error | M1 |
| AUTH-03 | Link verified same-email identity | Single auth UUID, no duplicate account/progress; unverified identity no unsafe merge | M1 |
| AUTH-04 | User A attempts B profile/progress/session/export | Denied/no existence leak; no cross-account cached data after logout/login | M1 |
| AUTH-05 | A edits role/plan/status via profile metadata/direct DB | Denied; RLS and grants verified, no escalation | M1 |
| AUTH-06 | Editor drafts but tries publish/grant role | Denied; Admin publishes, owner-only elevated action/MFA enforced; last owner protected | M1/M2 |
| AUTH-07 | Suspend A while active session | Every protected route/API and media issuance denied; existing lease overridden | M1 |
| AUTH-08 | User modifies callback return URL | External/inappropriate URL rejected, safe internal return only | M1 |
| PLAN-01 | Free sees bank catalog, requests premium prompt/media via guessed ID, search or RPC | Safe allowed metadata only; inaccessible content/key not returned; no restricted URL | M2 |
| PLAN-02 | A starts free bank session of 10 distinct eligible questions; request another new item | 10 allocated at issuance; quota error/reset; existing pinned items resume | M2 |
| PLAN-03 | A starts Bank with 6 then Adaptive with 6 more; only 4 remain | Shared meter; return explicit smaller count/confirmation, no hidden extra payload | M3 |
| PLAN-04 | Simultaneous 12 requests across two tabs at remaining allowance 1 | Exactly one new disclosure succeeds; quota <= allowed; transaction rollback on rejected start | M2 |
| PLAN-05 | Same request retry after timeout, replay same item on same day | No duplicate session/usage; changed payload same key conflict; same logical new daily disclosure counts once | M2 |
| PLAN-06 | Change browser clock/timezone/profile date to reset quota | No bypass; configured DB service-day boundary controls reset | M2 |
| PLAN-07 | Free attempts paid stage, noneligible adaptive item, custom mock, 10min vocab | PLAN_REQUIRED, no data delivered; free sample allowed according to config | M3/M4/M5 |
| PLAN-08 | Free consumes sample mock, abandons/retakes/new paper | One configured lifetime sample count, no duplicate charge on resume, no loophole via new paper/archive | M4 |
| PLAN-09 | Paid expires while authorized practice active | Existing bounded lease can finish only pinned items; new premium session denied; completed results/review remain | M3 |
| PLAN-10 | Paid expires mid exam | Already authorized attempt finishes within snapshotted section/break deadline; next premium start denied | M4 |
| PLAN-11 | Owner updates plan allowances with review | New version applies to next issue, old active valid; audited, staff/editor cannot directly change | M1/M6 |
| BILL-01 | Start checkout and return client success redirect, no webhook | Pending, free access; client cannot self-grant | M1 |
| BILL-02 | Invalid signature, stale/replay, wrong provider/amount/currency/offer/customer | Reject/quarantine; no premium/charge record falsely applied | M1/M6 |
| BILL-03 | Valid confirmed sandbox event | Durable event, exact paid-through and subscribed access; owner/account isolated | M1/M6 |
| BILL-04 | Deliver same event twice + parallel + same ID different body | One logical effect; hash mismatch quarantined; no duplicate invoices/grants | M1/M6 |
| BILL-05 | Deliver old failure after later verified renewal, event ordering ambiguous | Reconcile authoritative provider; do not incorrectly shorten new period | M1/M6 |
| BILL-06 | Cancel at period end, failed renewal, expiry, confirmed refund/revocation | Access matches paid-through/approved grace/revocation, history remains; internal expiry works without webhook | M6 |
| BILL-07 | Missing provider configuration; test driver in prod; no approved price | Production disallows driver/checkout, no invented price; stub marked TEST only | M1/M6 |
| BILL-08 | Webhook processing interrupted, retry + reconciliation + restore | Event eventually converges exactly once, auditable; no grant from partial transaction | M6 |
| BANK-01 | Publish 10k synthetic bank items, filter subject/topic/difficulty/status/bookmark/number | Correct stable paging + count, no full bank transfer; bounded latency; no skips/duplicates over stable filters | M2 |
| BANK-02 | Allocate concurrent bank numbers, archive/restore | Unique persistent numbers, no reuse; restoring draft preserves identity | M2 |
| BANK-03 | Student attempts direct key/explanation/private schema access | Denied including arbitrary REST/GraphQL, RPC, Storage and bundle scanning | M2 |
| BANK-04 | Bank independent question; stage/mock owned question guessed | Excluded from bank/adaptive/custom; correct parent only; explicit copy creates separate UUID | M2/M4 |
| BANK-05 | Wrong then correct, repeated correct first, cosmetic then semantic change | Status rules and first evidence per epoch correct, no fake unique count | M2/M5 |
| BANK-06 | Bookmark, remove after downgrade, report error | Absolute idempotent set/remove, own eligible report revision, moderation and rate limits | M2 |
| QUEST-01 | Save/edit/review/publish while student sees old version | Learner sees only published pointer; active session pinned even after edit/archive | M2 |
| QUEST-02 | Editor changes item after publish review; concurrent draft writes | Stale review/revision conflict, no partial change; canonical version returned | M2 |
| QUEST-03 | Invalid options/key, mismatched owner/topic, arbitrary HTML/script, missing license/explanation | Server rejects invalid draft/publish as applicable; sanitize display, no XSS | M2 |
| QUEST-04 | Import CSV/JSON valid/invalid/mixed/duplicate/oversize, repeat batch | Preview errors, correct all-or-nothing draft commit, no auto publish, idempotency | M2 |
| QUEST-05 | Upload invalid/mislabeled/huge file, arbitrary URL, try prompt/explanation asset early | Reject unsafe input; private signed scoped media only; no answer asset leakage; old refs retained | M2 |
| QUEST-06 | Grade-key correction for old revision | Exact impact review; original attempts immutable, effective score changes auditable; no unrelated epoch modified | M2/M4/M5 |
| PRACT-01 | Start, save draft, reload, resume cross device, check correct/incorrect | Persist canonical draft/item/feedback; no key until check; same pinned question revision | M2 |
| PRACT-02 | Duplicate check request (lost response), changed choice after check, other user/item mismatch | One immutable check event, safe replay, conflict or denial | M2 |
| PRACT-03 | Finish incomplete regular practice with/without confirmation | Needs confirmation; correct denom full count; unchecked key hidden | M2 |
| PRACT-04 | One open session, attempt to start new | Explicit continue/replace; old checked events preserved; expired practice cannot obtain unseen key | M2 |
| PATH-01 | Stage thresholds 60%, 85%, 100%; exact boundary | Per-stage configured rule only; all checked and rational integer comparison; fail no unlock | M3 |
| PATH-02 | Try start future stage via ID; free access flag with locked prerequisite | Server denies prerequisite; no premium or owned content leak | M3 |
| PATH-03 | Toggle adaptive on/off, after fixed completion, in-flight session | Only preference changes; fixed completed identities intact; in-flight mode unchanged/history persists | M3 |
| PATH-04 | Admin reorder/edit/archive completed stages | Review impact, completed history retained; no retroactive invisible lock; new version pinned | M3 |
| ADAPT-01 | No evidence, weak topics, incorrect, recently mastered, insufficient pool | Deterministic reason/evidence, unique eligible picks, fallback, explicit smaller confirmation; neutral prior | M3 |
| ADAPT-02 | Multi-device resume or switch settings and repeated start | Same issued session/algorithm snapshot, no reroll/duplicate quota; not reserved mock set | M3 |
| MOCK-01 | Manual/import full 2×30 and section paper; invalid count/order/owner/key | Valid publishes atomically; malformed drafts rejected; source/rights required; current format version pinned | M4 |
| MOCK-02 | Start reserved and custom; examine API and cache during active | Current section only, no correctness, explanations or future assets; custom Bank-only, no reserved leak | M4 |
| MOCK-03 | Browser clock + reload + logout/login + new device | ServerNow/deadline unchanged, same saved response, no reset/pause | M4 |
| MOCK-04 | Disconnect and late submit after deadline, no browser open for both sections | Reconcile automatic expiry/bounded between/next start; no late writes; completed correctly from last ack | M4 |
| MOCK-05 | Answer at deadline boundary with concurrent submit | Row lock/DB clock deterministic; one grade; late answer rejected, no reopen | M4 |
| MOCK-06 | Two tabs answer/clear/flag/out-of-order saves | Revision conflict canonical receipt; preserve acknowledged data, no unintended overwrite | M4 |
| MOCK-07 | Submit twice, start next twice, try previous section | Exactly once, canonical next state, closed section immutable | M4 |
| MOCK-08 | Completed and abandoned attempts | Raw math + ctps total correct/answered/skipped; wrong/flag review only complete; no false scaled score | M4 |
| MOCK-09 | Admin edits/archives paper during attempt | Old section durations, versions, order and grade unchanged; new starts use new version or denied | M4 |
| VOC-01 | Free 5min and paid 10min, due+unseen order; 5/10 invalid | Quota and time constraints enforced and eligible scope; no inaccessible word payload | M5 |
| VOC-02 | Recall known but context wrong; recall unknown but context right | Not mastered; both indicators separate, due according to documented algorithm | M5 |
| VOC-03 | Both right, repeated due review, rapid-click duplicate | Correct 3/7/14/30 progression only eligible due reviews; no duplicated events | M5 |
| VOC-04 | Reload/disconnect or expiry | Acknowledged progress saved, session deadline reconciles, no unsubmitted offline grade, context key hidden until check | M5 |
| ANAL-01 | A answers same question 30 times, one correct first, multiple epochs | Unique logical count, first-epoch accuracy, total event counts correct; no mixed retake inflation | M5 |
| ANAL-02 | New account, no attempts; mock formats/retakes and corrected scores | Null evidence, owned history, best only comparable denominator/kind; no synthetic/official scale | M5 |
| ANAL-03 | Daily goal/timezone/day boundary, active-time idle | Correct service-day goal, bounded timing labeled estimate, correct weekly aggregation | M5 |
| ADMIN-01 | Editor/admin creates and publishes full journey without redeploy | Student sees real live content; role/manifest verified; list/preview/reserved boundary | M2–M5 |
| ADMIN-02 | View unrelated students/role assign/plan setting/grant/restore | Least privilege/MFA and support reason, redacted append-only audit, no direct writes | M6 |
| ADMIN-03 | Export/deletion/suspend then restore rehearsal | Own authorized export only, approved retention, no resurrected account or payment secrets; audit | M6 |
| SEC-01 | Verify hosted grants/RLS every exposed object and default privileges | No direct client writes, private schema unexposed, no broad TRUNCATE/EXECUTE; positive & negative role SQL/API tests | M1–M6 |
| SEC-02 | XSS prompt/explanation/filename, open redirect, unsafe URLs, auth/bruteforce | Sanitized renderer, CSP, safe links, rate limit and no leaked secrets | M6 |
| SEC-03 | Bundle/HTML/network/cache scan prelogin/free/active exam | No real embedded grading key, service-role secret, demo fallback or protected cache; landing demo isolated | M2/M6 |
| SEC-04 | Attempt massive page/filter/session/import payloads and abusive checkout/report/check | Rejected or rate-limited with typed errors; bounded cost/time, no global lock abuse | M6 |
| VIS-01 | Compare existing 1440/768/390 screenshots, green/dark, landing all five anchors/reverse | No unapproved redesign; auth/paywall/error states coherent, no overflow | Every |
| VIS-02 | Reduced motion, keyboard focus, phone/touch, screen reader labels | Usable responsive layouts and retained landing behavior; critical contrast/focus verified | M6 |
| PERF-01 | 10k bank synthetic, representative histories, 50 concurrent | Measure p50/p95/errors and SQL plans; target p95 read<=500ms/mutation<=1s, not asserted until measured | M6 |
| OPS-01 | Fresh migration, schema diff/ledger consistency local & staging | All expected migrations applied, no unexpected grants/schema drift; no production mutation | M6 |
| OPS-02 | Backup and restore to independent test instance | DB+storage/refs/roles and grades verified, deletion ledger and billing reconcile, RPO/RTO measured | M6 |
| OPS-03 | Browser network fail, provider down, DB transient error | Explicit retry/unsaved states, idempotent outcomes, public landing still works, no fake demo fallback | M6 |
| OPS-04 | Separate envs / prod build and approved rollout | No prod preview creds/test provider or fixtures, correct callbacks, health checks/monitoring, rollback documented | M6 |

## Minimal release evidence package
- Unit tests, DB role tests, staging browser evidence and API network redaction proof, schema/grants inventory and migration ledger comparison.
- Complete registered free -> bank quota -> premium sandbox entitlement -> fixed/adaptive -> full timed mock -> review -> vocab -> analytics -> downgrade -> own history journey.
- Complete staff draft/import/preview/publish/archive/restore and learner reports/correction; test student can never do staff action.
- Provider signed test events, billing reconciliation, appropriate account terms and provider approvals; real production charge not required without authorization.
- Screenshots at established breakpoints, original landing motion regression, visual review of new auth/billing states; performance measurement, not invented FPS.
- Restore evidence + incident/support runbook. Document every skipped case, reason/release impact. No public launch with failed critical tests.
