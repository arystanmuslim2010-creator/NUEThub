# API Contract — NUEThub v1.0
Target interface for the coding agent. No endpoint exists yet. Keep API names/version stable when implementing; generated DB types + strict TypeScript adapters. Frontend prototype `src/services/backendContract.ts` is starting material only and is superseded by this contract where different. Do not return prototype `Question` containing answer/explanation, full DemoState, auth role or entitlement from user-editable fields.

## 1. Transport, response and authentication
Use Supabase Auth SDK for signup/login/logout/verify/reset (Google OAuth and email+password), and Data API RPC calls on an explicitly exposed `nuet_api` schema for transactional domain operations. Edge Functions only where external interaction or secure streaming needed. RPC names below are canonical target names; generated input names use snake_case or single validated typed JSON payload, adapter normalizes camelCase. Do not define a second REST server without need. JWT on authenticated calls; public only list approved offers + landing content (landing itself static). Actor derived from auth.uid() / verified internal service identity, NEVER from student-provided account_id. API v1 breaking schema changes require versioned compatibility migration.
All mutating calls include unpredictable UUID `request_id` generated once by client per logical action; retry same id with identical payload. Draft/item mutations use `expected_revision` integer. Date strings RFC3339 UTC; durations integer seconds, raw scores integer counts; percentages computed only for presentation. List page response `{items,total?,next_cursor?,has_more}`; cap size 100 default 50. Cursor tied to query semantics and actor, invalid -> INVALID_CURSOR. Query never returns unrestricted tables.
Return JSON `{ok:true,data:T,server_now:ISO,request_id?:UUID}` or `{ok:false,error:{code,message,retryable,details?},server_now,request_id?}`; transport/network gateway errors normalized. Use safe messages; do not expose internal SQL, keys or other accounts. HTTP semantics for Edge/adapter as below; PostgREST domain envelope may use HTTP 200 even on domain errors; adapter MUST inspect ok, not just HTTP.
- UNAUTHENTICATED / EMAIL_UNVERIFIED (401), ACCOUNT_SUSPENDED / PERMISSION_DENIED / PLAN_REQUIRED (403), NOT_FOUND (404 for inaccessible ID where discovery unauthorized), QUOTA_EXCEEDED (429, used/limit/reset_at/feature), TOO_MANY_REQUESTS (429, retry_after), REVISION_CONFLICT / SESSION_ACTIVE / IDEMPOTENCY_CONFLICT / SECTION_CLOSED / DEADLINE_PASSED / ALREADY_CHECKED / PUBLICATION_STALE (409, safe canonical state), VALIDATION_ERROR / INSUFFICIENT_POOL / PREREQUISITE_LOCKED (422), TEMPORARY_UNAVAILABLE (503), PAYMENT_NOT_CONFIGURED (503), PAYMENT_PENDING (state, not success entitlement).
- If idempotency key already succeeded return same logical outcome/canonical latest safe snapshot, not execute again. If changed payload reject. If still processing, bounded retry/backoff. No retry with new ID after uncertain network outcome. Grade/check response only for exact already-authorized item.
- Revision conflict returns current revision and safe owned snapshot; client must reconcile explicitly, not overwrite blindly. Use absolute desired values for bookmark, toggle, flag. Clear draft answer with null. Every protected response cache-control private/no-store (or no service worker/HTTP persistence). Abort stale queries on actor/account change.

## 2. Core DTOs (TypeScript outline)
```ts
type UUID = string;
type ISODateTime = string;
type SubjectCode = 'math'|'ct'|'ps';
type Feature = 'bank'|'fixed_path'|'adaptive_path'|'mock'|'custom_mock'|'vocab'|'analytics';
type LockReason = 'premium_required'|'quota_exhausted'|'not_published'|'prerequisite'|'account_restricted';
type PlanCode = 'free'|'premium';
type Revision = number;
type RawScore = { correct: number; answered: number; total: number }; // 0<=correct<=answered<=total
type AccessInfo = {
  plan: PlanCode; planVersionId: UUID;
  paidThrough: ISODateTime|null; cancellationScheduled: boolean;
  features: {code:Feature; enabled:boolean; limit:number|null; used:number|null;
    resetAt:ISODateTime|null; lockReason?:LockReason}[];
};
type Mutation = { requestId:UUID };
type VersionedMutation = Mutation & { expectedRevision:Revision };
type ItemMeta = {id:UUID; bankNumber:number; subject:SubjectCode; topicId:UUID;
  difficulty:'easy'|'medium'|'hard'; status:'unseen'|'first_correct'|'incorrect'|'corrected';
  bookmarked:boolean; accessible:boolean; lockReason?:LockReason};
type SafeBlock = { type:'text'|'math'|'image'|'table'; data:unknown }; // validated discriminated schema; refine, never arbitrary HTML
type PublicQuestion = {id:UUID; revisionId:UUID; subject:SubjectCode; topicId:UUID|null;
  difficulty:'easy'|'medium'|'hard'; prompt:SafeBlock[];
  options:{id:UUID; content:SafeBlock[]}[]};
type PracticeItem = {itemId:UUID; position:number; question:PublicQuestion;
  draftOptionId:UUID|null; itemRevision:Revision;
  checked?: {selectedOptionId:UUID; correct:boolean; correctOptionId:UUID;
    explanation:SafeBlock[]; checkedAt:ISODateTime; eventId:UUID}};
type PracticeSnapshot = {sessionId:UUID; mode:'bank'|'generated'|'fixed'|'adaptive';
  status:'open'|'completed'|'abandoned'|'expired'; revision:Revision; position:number;
  expiresAt:ISODateTime; stageId?:UUID; pathVersionId?:UUID; stageVersionId?:UUID; thresholdBp?:number;
  items:PracticeItem[]; score?:RawScore; accessLeaseExpiresAt:ISODateTime};
type ExamQuestion = {itemId:UUID; position:number; question:PublicQuestion;
  chosenOptionId:UUID|null; flagged:boolean; itemRevision:Revision};
type ExamSnapshot = {attemptId:UUID; status:'active'|'between'|'completed'|'abandoned'|'revoked';
  paperId?:UUID; kind:'full'|'math'|'thinking'|'custom'; revision:Revision; sectionCount:number;
  section?: {id:UUID; position:number; title:string; startedAt:ISODateTime;
    deadline:ISODateTime; currentPosition:number; items:ExamQuestion[]};
  nextStartAt:ISODateTime|null; serverNow:ISODateTime; resultAvailable:boolean};
type CompletedExam = RawScore & {attemptId:UUID; resultRevision:Revision;
  completedAt:ISODateTime; sections:(RawScore & {title:string})[]; kind:string; retake:boolean};
type ReviewItem = {question:PublicQuestion; itemId:UUID; selectedOptionId:UUID|null;
  correctOptionId:UUID; correct:boolean; explanation:SafeBlock[]; flagged:boolean; correctionNotice?:string};
type WordCard = {itemId:UUID; wordId:UUID; wordRevisionId:UUID; term:string;
  context?: {id:UUID; prompt:SafeBlock[]; options:{id:UUID;content:SafeBlock[]}[]};
  // definition, translation only on reveal; context correct key only after check
};
```
Pin actual rich block schema (table cells, LaTeX string constraints, asset ID references) when donor adaptation performed; sanitize renderer. Do not broaden data to arbitrary unsafe HTML. Exam item and practice checked DTO are separate to prevent accidental feedback leak. All IDs validated server-side; option ID stable despite order shuffle.

## 3. Account, entitlement and billing
| RPC / function | Input | Output & invariants |
|---|---|---|
| account_bootstrap | request_id | verified user id, profile, roles summary, AccessInfo; idempotent initial creation |
| get_me | none | scoped profile/settings/role/access, account status; no provider secrets or auth metadata beyond safe |
| update_profile | patch allowlist + request_id + expected_revision | owned profile revision; no plan/status/role fields |
| set_adaptive | enabled bool, request_id, expected_revision | settings revision, not stage resets |
| accept_policy | policy_kind, version, request_id | acceptedAt server timestamp |
| get_access | none | AccessInfo from DB now, features/usage; no JWT stale truth |
| public_offers | locale | currently owner-approved plan prices/intervals only; no unconfigured fake price; anonymous permitted |
| billing_create_checkout (Edge) | offer_id, expected_offer_version, request_id | checkout_id, authorized hosted URL, expiresAt; server maps offer->amount, actor; auth required, verified provider config |
| billing_status | checkout_id or none | own pending/active/failed/expired, paidThrough, plan, payment history summary |
| billing_manage (Edge) | action manage/cancel_at_period_end, request_id | safe management URL or verified state; provider side effect only on user-authorized action |
| billing_webhook (Edge, external) | raw body + signed headers | durable receipt (no JWT but provider signature verification); strict event id/type/association/offer/state validation; internal RPC only |
| request_export / request_delete | request_id + recent auth/confirmation for deletion | job id/status; do not immediately purge without approved policy |
| get_job_status | job_id | owner status; export signed TTL download only on successful verification |

Payment sandbox accepts synthetic test fixtures only in local/staging, must not be reachable prod. API never treats checkout redirect/token/querystring as grant. UI shows pending, refresh via get_access only after verified internal process. Billing worker reconciliation not accessible as general student RPC.

## 4. Bank and practice
| RPC | Input | Output |
|---|---|---|
| bank_page | subject_id/topic_ids/difficulty/status/bookmarked/search, cursor, limit | ItemMeta page, total/facets safe, access info; not full prompt; filter authorized text |
| bank_facets | filters | safe counts by subject/topic/status, lock flags |
| set_bookmark | question_id, desired bool, request_id | current boolean; removal always authorized for own |
| report_question | item_id or own review ref, revision_id, reason_code, detail, request_id | report_id/status; verified prior access, rate limit |
| get_path | subject_id | adaptive bool, stable stages+versions+lock reason+item count+threshold, completion evidence summary, recommendation |
| start_practice | mode, subject_id?, stage_id?, ordered_question_ids? OR filters+count?, accept_smaller_count?, replace_open_session_id?, request_id | PracticeSnapshot + updated AccessInfo; pin revision + quota charge/lease transaction; exact scope and mode combination rules below |
| resume_practice | session_id or active | owned snapshot; reconcile expiry |
| save_practice_draft | session_id,item_id,selected_option_id or null, expected_revision, request_id | item revision/draft; no grade |
| set_practice_position | session_id,position,expected_revision,request_id | snapshot/revision; validate range |
| check_practice_answer | session_id,item_id,question_revision_id,selected_option_id,expected_item_revision,request_id | checked item result only, immutable attempt event + correct option/explanation; refresh access/analytics |
| finish_practice | session_id,accept_unanswered bool,expected_revision,request_id | RawScore, stage_passed, next_stage_id?, canonical session |
| abandon_practice | session_id,expected_revision,request_id | abandoned snapshot, prior events preserved |
| practice_history | filters,cursor,limit | owned completed/abandoned history, no unattempted keys |

Mode rules: bank = explicit authorized question IDs, single/browse; generated = filter+count not arbitrary question revision; fixed = stage_id only, server pins published stage and gate; adaptive = subject_id and optional desired count, server picks from eligible Bank only. At most one practice open per account; active different session requires explicit replace or resume. No silent partial free delivery: server returns pool/allowance and smaller suggested count, caller explicitly confirms. Free count on first disclosure (session issuance) for all pinned items; idempotent same session resume. UI caches exactly authorized content with lease; review previously checked items after expiry, not unchecked premium item.
Server check validates pinned item/revision/option, actor, session state/lease, duplicate key, and lock. Grade response includes explanation after check, not earlier; repeated key returns same. Finish fixed requires ALL checked and stage threshold_bp plus predecessor. Regular explicit accept_unanswered counts blanks as incorrect. Review after finish only checked feedback, no answer key for unchecked practice.

## 5. Mock Tests
| RPC | Input | Output |
|---|---|---|
| list_mocks | kind/filter,cursor,limit | paper meta, format/sections/duration/count, access/preview availability, own history summary; no questions |
| start_mock | paper_id, request_id | ExamSnapshot current section only, access info; attempt pin, entitlement/quota transaction |
| start_custom_mock | subject/topic/difficulty filters,count,duration_seconds,request_id | custom ExamSnapshot pinned Bank only; premium only; label custom |
| resume_mock | attempt_id or active | canonical state after deterministic expiry reconcile, current active section only |
| save_exam_answer | attempt_id,section_id,item_id,option_id|null,expected_item_revision,request_id | acknowledged item revision/selection/serverNow, no correctness; server deadline check |
| set_exam_flag | attempt_id,section_id,item_id,flagged,expected_item_revision,request_id | acknowledged revision & flag |
| set_exam_position | attempt_id,section_id,position,expected_section_revision,request_id | current section revision; no reopening |
| submit_exam_section | attempt_id,section_id,expected_section_revision,request_id | canonical next/between/completed snapshot; closes at server clock; idempotent |
| start_next_section | attempt_id,expected_revision,request_id | active snapshot; auto-start deadline reconcile |
| finalize_mock | attempt_id,confirm_unanswered,request_id | explicit early end marks remaining unanswered, full raw result; confirm scope and audit |
| abandon_mock | attempt_id,expected_revision,request_id | abandoned, no ungraded answer keys |
| get_mock_result | attempt_id | CompletedExam only if complete; own, raw |
| get_mock_review | attempt_id,cursor,limit,filter all/wrong/flagged/skipped | ReviewItem page only after complete; exact revisions; own |
| mock_history | kind,cursor,limit | owned completed attempts, distinct retry/custom indicators |

Never return full paper data when starting, even if user knows future IDs. Section save receipt only acknowledged fields; analytics never reveal correctness until completion. Two concurrent tabs saving same item expected rev leads conflict, canonical value returned; UI serialize per item save and flag updates. Exam deadline expiry is atomic; request arriving after deadline denied, even if client clicked before. If during submit there is unsaved selection, await ack or show explicit warning; do not fake saved state. Reconcile clock from server response and monotonic elapsed client performance clock; browser clock not authoritative.

## 6. Vocabulary, dashboard and analytics
| RPC | Input | Output |
|---|---|---|
| vocab_summary | none | due/known/mastered counts, access meta, active session |
| vocab_page | filters,cursor,limit | safe word metadata, whitelist accessible terms only; no keys/definitions for locked words |
| start_vocab | mode mixed/cards/context/review,minutes 5/10,request_id | id,deadline,items:WordCard[], progress/access; plan quota and due order |
| resume_vocab | id | owned pinned snapshot, status/deadline |
| reveal_word | session_id,item_id,request_id | definition/translation/examples for authorized item only |
| rate_recall | session_id,item_id,known,request_id | progress state/dueAt, one event per item, not context score |
| check_context | session_id,item_id,context_item_id,option_id,request_id | correct/correctOptionId/explanation/progress, only verified context answered |
| advance_vocab | session_id,position,expected_revision,request_id | current item, no unseen locked content |
| finish_vocab | session_id,request_id | canonical counts, context raw score/due summary; idempotent |
| get_dashboard | none | profile exam date/days, goal, own daily count, resume states, accessible next stage, latest/best raw mocks, vocab due, entitlement |
| get_analytics | period,subject_ids?,topic_ids?,kind? | owned unique/total/first metrics, topic evidence + sample counts, weekly activity, history, timing estimate; entitlement-limited advanced filtering; null when no data |

Vocabulary event and progress writes transactional; due reviews cannot be accelerated by rapid clicks; expire only future events not previously acknowledged progress. Premium analytics downgrades to basic history, not lost data. Do not send unseen answer keys to general catalog/dashboard.

## 7. Admin and media
All staff operations validate current role + specific permission, admin owner MFA where required. Input target ID allowed only on staff endpoints; admin audit server side. Every write expected revision/request id, publish manifest/review digest expected. Preview can include keys through dedicated staff RPC only, never student cache.
| Operation | Inputs -> outputs |
|---|---|
| admin_overview / admin_students / admin_reports | bounds/filter/cursor -> paginated restricted metrics or records; support purpose for learner details |
| admin_get_student | target_account_id, support purpose -> permitted profile/progress/access, audited; no raw auth tokens/payment instruments |
| admin_set_account_state / admin_assign_role | target, desired state/role, reason, expected rev -> audited state, owner-only for elevated roles, cannot remove last owner; session revocation guarded |
| admin_taxonomy_list / admin_save_taxonomy / admin_archive_taxonomy | subject/topic format + IDs/rev -> review impact and validated revision; preserve history |
| admin_question_list / admin_get_draft | owner scope/filters/ID -> private staff view, version/status, preview |
| admin_create_question / admin_save_question_draft | owner kind+parent, validated question/option/key/explanation/source/rights/access, expected rev -> id/version; independent copies only |
| admin_copy_question | source revision + target owner -> new draft identity, optional origin; no shared mutable reference |
| admin_review_publish | entity kind/IDs + expected rev -> manifest/digest, validation findings, impact and expiry |
| admin_publish | review_id, manifest_hash, expected_revision, request_id -> published pointer/version; stale review fails |
| admin_archive / admin_restore | target/revision, reason, review token -> archived state or NEW draft, audited; no silent live restore |
| admin_correction_preview / admin_apply_correction | revision/key/reason + manifest -> impact then correction event and affected projections; explicit admin approval |
| admin_stage_list / admin_save_stage | path, title, threshold_bp, eligibility, ordered stage-owned refs, prerequisites -> draft rev |
| admin_reorder_stages | path_id, exact ordered stable IDs, expected rev, reviewed impact -> atomic reorder |
| admin_mock_list / admin_save_mock / admin_save_section / admin_reorder_mock | mock kind/format, section settings+question positions, reserved owner -> draft state & rev |
| admin_mock_preview | exact draft+section manifest -> staff preview, no real timer history |
| admin_word_list / admin_save_word | word, version, context, key, source/access -> draft revision |
| admin_import_stage (Edge/RPC) | target scope+validated CSV/JSON file, request_id -> batch_id, row errors & manifest (size cap, no untrusted file URLs) |
| admin_commit_import | batch_id, manifest_hash, request_id -> atomic drafts creation, duplicate safe |
| admin_report_resolve | report_id, status/reason, expected rev -> audit; correction separately |
| admin_plan_review / admin_publish_plan | typed capability/limit config + review diff -> new plan version, owner-only |
| admin_grant_access / admin_revoke_grant | account, time-bound reason, request_id -> audited grant; never fake provider payment |
| admin_audit_page | filters/cursor -> redacted audit |
| admin_upload_asset (Edge) | staff multipart bytes + content scope + request_id -> verified asset reference; private storage |
| get_asset_url (Edge/RPC) | asset_id plus authorized session/item/review/preview ref -> TTL URL or download; verify real referenced asset and permitted purpose, not arbitrary path |

Manual and import mock builder must support paper/section settings and question authoring, not prototype synthetic generator. Staff publish checks exact paper count/order and class, approved format version, valid resources, correct key and explanations. Stage threshold cannot be missing. Free/premium publication scope considered in review manifest.

## 8. Examples: stable workflows and failure behavior
A. Free user requests six adaptive items with only 3 remaining bank disclosures. Server returns INSUFFICIENT_POOL/QUOTA_EXCEEDED including eligible_count=3 and reset_at; after UI explicit smaller confirmation issue exactly 3 distinct allowed items atomically. Retry same successful request resumes; no charge twice. New user cannot obtain prompt via public search, guessed ID or signed asset unrelated to session.
B. User chooses option with expected item rev 4; server writes event + result rev 5; response lost. Retry same request_id+payload returns already-checked grade; different payload -> IDEMPOTENCY_CONFLICT, second action at rev 4 -> REVISION_CONFLICT/ALREADY_CHECKED. No duplicated attempt.
C. Mock section deadline 13:00:00Z. Save at server 12:59:59.990 accepted if lock/check before deadline; at 13:00:00.001 denied even if user's browser showed time. Submit retry yields same section results state; correct answers never appear until completed. Second device gets canonical state.
D. Payment redirect arrives before provider webhook: status pending/free. Valid webhook with associated offer after verification: active with paid_through. Duplicate/reordered event does not extend or shorten incorrectly. Expired paid-through -> free for new session without waiting webhook. Existing practice lease remains until expiry; completed result accessible.
E. Admin previews paper version 7, editor changes question before publish -> revision/digest mismatch; no partial publish; reviewer reopens revised preview. Existing attempt pinned version 6 remains gradeable.
