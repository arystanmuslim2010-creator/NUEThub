# Database Schema — NUEThub v1.0
**Logical schema and required invariants.** This is not executed DDL; implementation agent writes forward, tested Supabase SQL migrations. No imported AXIOM ledger or production data. PostgreSQL, UUID PK unless stated; timestamptz UTC; FK actions explicit, CHECK + uniqueness + transactional validation; JSONB only for typed rich content/immutable manifests, never a single client-editable "store". All entries in private schema `nuet_private` unless described otherwise. Identifiers are proposed canonical names.

## A. Access model
Expose schema `nuet_api` through Data API (set explicitly, optionally expose empty public schema only if mandated by platform); no private schema in exposed list. Private schema denied USAGE/direct table grants to anon/authenticated; RLS enabled for defense in depth, explicit policies and no broad grants. Expose only audited RPC with least-privilege ownership, explicit SELECT/EXECUTE per role, no direct base-table writes. Security invoker by default; privileged wrappers need narrowly scoped SECURITY DEFINER, fixed safe search_path (empty or qualified), fully qualified object names, current auth.uid(), active/verified account check, role/entitlement/owner check in transaction. Revoke default PUBLIC/anon/authenticated EXECUTE and table privileges on all schemas/functions; grant explicit RPCs only. Do not put arbitrary privileged internal functions in exposed schema. Privileged function ownership and grants reviewed; never assume RLS protects definer. Do not forward service-role credentials to clients; Edge Functions verify JWT and call scoped RPC, internal webhook operations inaccessible to browser. Review schema grants incl sequences, views, TRUNCATE, trigger/maintenance permissions. Validate actual hosted ledger separately for dev/staging/prod and test real roles via anon/authenticated tokens; local test only is insufficient for release.
All mutable user rows owner_id references auth user or stable account; no arbitrary user_id supplied for student RPC. Soft-deletion/retention policy defines how FK cleanup occurs; historical content version FKs RESTRICT deletion while referenced. Use explicit account deletion workflow, not uncontrolled cascade. Store timestamps using DB clock; transaction deadline check with clock_timestamp() after acquiring relevant row locks. For all append-only event and published tables, revoke UPDATE/DELETE app roles; correction/supersession is append/pointer only. Include created_at, updated_at and revision bigint >=1 where mutable; where omitted still add standard fields as appropriate.

## B. Accounts, billing, access
| Table | Fields and keys | Constraints / indexes |
|---|---|---|
| accounts | id UUID PK FK auth.users.id, status enum active/suspended/deletion_requested/deleted, created_at, deleted_at | Provision once on verified auth; no user mutation of status; separate deletion tombstone ledger per approved policy before auth row erasure |
| profiles | account_id PK/FK accounts, display_name, avatar_asset_id nullable, exam_date date nullable, daily_goal int, raw_goal_correct int, raw_goal_total int, locale, timezone, dark_theme bool, revision | goals bounds; raw_goal_correct <= raw_goal_total; own profile patch allowlist |
| user_roles | account_id, role enum student/editor/admin/owner, assigned_by, assigned_at, revoked_at | PK account_id+role; explicit grants, never user profile metadata |
| user_settings | account_id PK, adaptive_enabled bool, preferred_subject_id FK, notice_preferences JSON validated, revision | independent of path progress |
| consent_acceptances | account_id, policy_kind, policy_version, accepted_at | unique account_id+kind+version; no client-supplied timestamp |
| billing_offers | id, code, plan_code, version, provider, provider_price_ref, currency char(3), amount_minor bigint, billing_interval, enabled, effective_at | unique code+version; enabled only after approval; price minor units integer nonnegative, currency/interval validated; immutable commercial version; don't seed real amounts |
| plan_versions | id, code free/premium, version, active_from, active_to nullable, published_by | unique code+version; at most one currently active per plan via transactional publication |
| plan_features | plan_version_id, feature_code, enabled, eligibility_scope enum free_only/all_published/own, limit_kind daily/lifetime/none, max_units nullable, unit_type, config jsonb typed | PK plan_version_id+feature_code; nonnegative max; include `quota_group`, max session size, reset timezone settings; no user-editable |
| provider_customers | account_id, provider, customer_ref, created_at | unique provider+customer_ref and account_id+provider; do not expose except localized support need |
| subscriptions | id, account_id, provider, provider_subscription_ref, offer_id, provider_state, normalized_state, paid_from, paid_through, cancel_at_period_end, grace_until nullable, last_provider_event_at, normalized_revision | provider+subscription_ref unique; indexed account/status/paid_through; only verified billing job mutates |
| entitlement_grants | id, account_id, source_type subscription/manual/test, source_ref, plan_code, valid_from, valid_until, revoked_at, reason, granted_by | immutable grant bounds + audited revoke; valid_until mandatory for all grants (paid-through for subscriptions); test grants forbidden prod; unique source_type+source_ref per grant term; authoritative access recomputed at now |
| checkout_attempts | id, account_id, offer_id, status, provider_session_ref, request_id, expires_at | unique account_id+request_id; provider_session_ref unique |
| billing_events | id, provider, event_ref, payload_hash, provider_created_at, received_at, type, processing_state, applied_at, sanitized_error_code | unique provider+event_ref; raw sensitive payload not exposed/logged; mismatch hash quarantined |
| payment_records | id, account_id, provider, provider_payment_ref, subscription_id, offer_id, amount_minor, currency, state, paid_at, refund_amount_minor | unique provider+payment_ref; amount checks; store necessary accounting reference only |
| quota_counters | account_id, quota_group, bucket_key (date or 'lifetime'), count, updated_at | PK(account_id,quota_group,bucket_key); row lock for allocation; count >=0 |
| quota_disclosures | account_id, quota_group, bucket_key, unit_id (question UUID, session UUID or one preview slot identifier), allocated_at, session_id nullable | PK(account_id,quota_group,bucket_key,unit_id); FK/validated typed unit; atomic count increments ONLY for inserts; lifetime preview count configured, one consumed unit per new attempt; resume no new disclosure |
| access_leases | id, account_id, feature, source_type session_kind, session_id, plan_version_id, granted_at, expires_at, revoked_at | unique source_type+session_id; scope pin + max duration; no global plan claim; verified owner only |

Access resolution precedence: account suspension/deletion/security revoke => deny; authorized staff-preview separate; active paid-through entitlement/manual grant => premium; otherwise free active plan. Never accept client plan or JWT-only stale role. Free quota checks before protected payload returned, not in UI. Paid features still rate limited. Quota buckets generated from configured service timezone; change requires versioned policy migration, no profile-driven resets. For daily bank+adaptive share `bank_disclosure`; session limit separate group. Quota transaction locks counter rows ordered by group/key, inserts distinct records, increments exact delta; rollback on failure. Idempotency repeated start returns same lease/session, no duplicate reservation. Review access based on completed pinned session, not current premium.

## C. Curriculum & Question content
| Table | Fields and keys | Constraints / indexes |
|---|---|---|
| exam_formats | id, code, version, title, effective_at, status, published_by | unique code+version, immutable published |
| exam_format_sections | id, format_id, code math/ctps, position, required_count, duration_seconds | unique format+position/code; positive counts/duration; initial full 2x30, 3600s |
| subjects | id, code math/ct/ps, title, ordering, active, exam_section_code | unique code, stable mapping; CT/PS -> ctps; use FK normalized section-kind if needed |
| topics | id, subject_id FK, parent_id nullable, code, title, order, status | unique subject+code, prevent cycles and cross-subject parent; index subject/status/order |
| questions | id, owner_kind bank/stage/mock, stage_id nullable, mock_paper_id nullable, bank_number bigint nullable, origin_question_id nullable, family_id nullable, status draft/published/archived/withdrawn, live_revision_id nullable, draft_revision_id nullable, change_revision | CHECK exactly valid owner (bank: no owner ids + number; stage: stage only no number; mock: paper only no number); bank_number partial unique; owner immutable; archive not delete |
| bank_number_counter | singleton key, last_number bigint | locked allocation sequence or transactional monotonic allocator; gaps allowed, reuse forbidden |
| question_versions | id, question_id, version_no, semantic_epoch int, subject_id, topic_id nullable for stage/mock (required bank), difficulty enum easy/medium/hard, format enum single_choice, prompt_blocks jsonb, option_blocks jsonb [{id,blocks}], explanation_blocks jsonb (private), source/license flags, access_tier free/premium, content_digest, created_by, created_at, immutable_at | unique question+version_no, validate option IDs unique within version, count 2..6, topic subject if classified, owner classification (bank requires topic; stage/mock require direction; optional internal topic); immutable after publish; keys/explanation never in preview projection |
| question_keys | revision_id PK/FK question_versions, correct_option_id, assessment_digest | exactly one key in option ids; only private grading access |
| assets | id, bucket, storage_key unique, content_sha256, content_type, byte_size, w,h, state, uploader_id | no public bucket; validate MIME+bytes/size; checksum dedupe within scope |
| question_assets | revision_id, asset_id, purpose prompt/option/explanation | PK revision+asset+purpose, no deletion referenced |
| question_reports | id, account_id, question_id, revision_id, session_item_id nullable, reason_code, detail, status, resolved_by, resolution_note, created_at, resolved_at | indexes status/date and owner; ensure legitimate access; review staff only |
| bookmarks | account_id, question_id, created_at | PK account+question, bank only; direct mutation via authorized RPC |
| question_corrections | id, revision_id, prior_key, corrected_key, proposed_by, approved_by, reason, impact_digest, status, applied_at | validate version + key; append approved record; not mutate pinned key |
| grade_adjustments | id, correction_id, practice_event_id nullable, exam_answer_id nullable, prior_correct, effective_correct, created_at | exactly one target, unique correction+target; recompute affected scores; prior evidence immutable |
| publication_reviews | id, actor_id, entity_kind, entity_id, expected_revision, manifest_hash, expires_at, consumed_at | one-use reviewed plan; stale mismatch rejects |

Write patterns: draft changes may create new mutable draft snapshot or optimistic draft revision. At publish freeze chosen version, pointer to immutable snapshot. Historical FKs retain version. Live pointer must point to same question; use compound FK (question_id,id) plus constraints. Stages and papers pin published revisions in same transaction; no global student endpoint returns question_keys or explanation_blocks. Text search only eligible published content, no premium excerpt/count-based inference beyond permitted metadata. Use tsvector/GiN or suitable bounded text query after access filter, topic/difficulty/live index; paginate by stable bank_number/id.
Owner validation trigger + RPC: stage.question must match stage subject; mock.question must belong to paper and mapped section; immutable owner and number. Semantic fingerprint for import duplicate detection; not automatic publication decision. Assets must be referenced by pinned authorized revision (prompt/option during attempt, explanation after release). Prevent copy from withdrawn content.

## D. Fixed Path
| Table | Fields and constraints |
|---|---|
| paths | id, subject_id unique for active path, title, status, live_version_id, draft_version_id, change_revision |
| path_versions | id, path_id, version_no, title, manifest_digest, immutable_at; unique path+version; reviewed ordered stage collection |
| path_version_stages | path_version_id, stage_id, stage_version_id, position; unique path_version+position and path_version+stage; matching path and version, published pin |
| stages | id, path_id, status, live_version_id, draft_version_id, change_revision; stable identity, explicit archive; order comes from current path version |
| stage_versions | id, stage_id, version_no, title, description, threshold_bp int 1..10000, access_tier, created_by, immutable_at; unique stage+version |
| stage_version_items | id, stage_version_id, position, question_id, question_revision_id; unique version+position and version+question, enforce stage ownership and matching revision |
| stage_prerequisites | stage_version_id, required_stage_id, group_kind; PK version+required stage, no cycles; v1 sequential by ordered predecessor, pin prerequisite manifest at issuance |
| stage_progress | account_id, stage_id, completed_at, evidence_session_id, stage_version_id, correct_count,total_count, passed_threshold_bp; PK account+stage; insert via finish transaction only |
| path_progress_changes | id, account_id, stage_id, action, staff_actor, reason, created_at; only reviewed correction/reset if explicit, never automatic erase |

Published stage reorder atomic by publishing a new path_version and ordered pins with revision/precondition and explicit progression preview. Updating a stage live version must also atomically update its active path version pin or keep the old published path intact; no mixed draft/live list. Require predecessor completion before new start; completed stage can be replayed per entitlement. Preserve completion on archive/version change; results historically linked. No global threshold hardcoded, require explicit stage value.

## E. Practice, grading, skill evidence
| Table | Fields and constraints |
|---|---|
| practice_sessions | id, account_id, mode bank/generated/fixed/adaptive, subject_id nullable, path_version_id nullable, stage_version_id nullable, status open/completed/abandoned/expired, lease_id, started_at, expires_at, finished_at, current_position, revision, selection_manifest jsonb (algorithm version/filter/seed/reasons) | index account+status+started_at; partial unique open per account; fixed requires both path and stage versions; others null; lease/session consistency; avoid circular non-deferrable FKs: issue parent + lease in one transaction and validate relationship with deferred FK or unique one-way reference |
| practice_session_items | id, session_id, position, question_id, question_revision_id, option_order UUID[], draft_option_id nullable, item_revision | unique session+position & session+question; immutable pins, draft only before checked |
| question_attempts | id, account_id, session_id, session_item_id, question_id, question_revision_id, semantic_epoch, subject_id, topic_id, selected_option_id, original_correct bool, checked_at, ordinal bigint, source, active_seconds nullable, request_id | unique session_item_id (one graded answer per item), unique account+request_id; indexed account/question/epoch/ordinal and account/subject/topic/checked_at; append-only original event |
| practice_results | session_id PK, correct,total,answered, stage_passed, finished_at, score_revision | project effective corrections; mutation only atomic server finalize/correction |
| skill_evidence | account_id, subject_id, topic_id, first_checked_count, first_correct_count, last_checked_at, derived_revision | optional materialized cache, PK account+subject+topic; rebuildable, not client writable |
| idempotency_records | account_id, namespace, request_id, payload_hash, resource_id, outcome_code, created_at | PK account+namespace+request_id; reject same key/different payload; durable domain uniqueness even if TTL cache pruned |

Owner/foreign-key checks derive account from session, not request. Item option must belong to pinned option set. Grade: lock session+item, check active lease/date/status/ownership; use private key; insert immutable event, update draft/result projection, record request in same transaction. Return prior result on duplicate matching payload. Finish locks session, checks all stage items and pinned threshold + prereqs, writes completion once, updates rollup transactionally, returns canonical snapshot. Grade correction append adjustment and recalc affected results/rollups; audit implications of already-completed stage, don't retroactively silently lock learner.

## F. Mock papers and exams
| Table | Fields and constraints |
|---|---|
| mock_papers | id, kind full/math/thinking (published only; custom per-attempt), status, live_version_id,draft_version_id, change_revision |
| mock_versions | id,paper_id,version_no,format_id,title,description,access_tier,manifest_digest,immutable_at | unique paper+version; validate format compatibility |
| mock_sections | id,mock_version_id,format_section_id,title,position,duration_seconds,expected_count | unique mock_version+position, immutable when published |
| mock_questions | id,mock_section_id,position,question_id,question_revision_id | unique section+position, question unique per paper manifest, enforce paper owner and revision section mapping |
| mock_attempts | id,account_id,mock_version_id nullable,kind,custom_manifest nullable,format_id nullable,status active/between/completed/abandoned/revoked,lease_id,started_at,next_start_at nullable,finished_at,revision,current_section_position | one active/between attempt per account via partial unique; published requires mock_version, custom requires pinned custom manifest; index account+finished_at |
| exam_section_attempts | id,mock_attempt_id,source_section_id nullable,position,title,duration_seconds,status pending/active/submitted/expired,started_at nullable,deadline_at nullable,submitted_at nullable,current_position,revision | unique attempt+position; active needs valid timestamps; deadline immutable after start |
| exam_items | id,section_attempt_id,position,question_id,question_revision_id,option_order UUID[] | unique section+position and attempt distinct question via manifest/constraint; pin all at start; only active section released |
| exam_answers | id,item_id unique,account_id,selected_option_id nullable,flagged bool,revision,saved_at | option FK validated to pinned version; no correct field in public save response; preserve submission freeze; answered nullable |
| exam_section_results | section_attempt_id PK,correct_count,total_count,answered_count,score_revision,closed_at | correct<=answered<=total, internal until full completion |
| exam_results | mock_attempt_id PK,correct_count,total_count,answered_count,completed_at,score_revision | aggregate section results; only accessible completed attempt; raw score |

Canonical timing algorithm: every resume/write/submit/job acquire attempt row lock then sections in position order, advance overdue section and grade stored answers once, set next_start_at = actual closing time + configured 5min max break (if expiry use deadline, not current clock), when now>=next_start_at activate next at next_start_at even if no browser; iterate if next deadline already elapsed. User manual start before max break sets DB current time. Finalize all closed sections exactly once; after deadline no new answer. Staff paper archive doesn't mutate active attempt. Save revision conflicts 409; use absolute flag booleans; client never receives correctness while active/between. Application-level job optional for prompt finalization; correctness never dependent on job.
Optional audit events for answer changes retained with request_id; unique idempotency record and row revisions protect stale tabs. Exam corrections link immutable pinned answer and append adjustments. Never expose future section item prompt/assets or unattempted reserve key; after completed only own pinned review. Custom uses BANK-owned versions, normal reserved uses MOCK-owned only.

## G. Vocabulary
| Table | Fields and constraints |
|---|---|
| words | id,status,live_version_id,draft_version_id,change_revision |
| word_versions | id,word_id,version_no,semantic_epoch,term,definition,translation,examples,topic_id nullable,level,access_tier,source/license,immutable_at | unique word+version, validated rich text; immutable publish |
| word_context_items | id,word_version_id,prompt_blocks,options jsonb,position | one or more valid context MCQs, unique order |
| word_context_keys | context_item_id PK,correct_option_id,explanation | private; only returned on legitimate check |
| vocabulary_sessions | id,account_id,mode,m minutes 5/10,lease_id,status,started_at,deadline_at,current_position,revision | enforce 5/10; max item count; user and lease owner |
| vocabulary_session_items | id,session_id,word_id,word_revision_id,context_item_id,pos | unique session+pos and word, immutable pins |
| vocabulary_events | id,account_id,session_item_id,event_kind reveal/recall/context,known nullable,selected_option_id nullable,correct nullable,event_at,request_id | unique owner+request_id and countable event per item/type; one recall+context grade per occurrence; append-only |
| vocabulary_progress | account_id,word_id,semantic_epoch,recall_known,last_context_correct,consecutive_due_successes,seen_count,due_at,last_review_at,revision | PK account+word+epoch; index owner/due_at; derive/update events transactionally |

Define context item key as stable option UUID; reveal no context key. Attempt grade updates progress once even if duplicate; repeated review not accelerate schedule before due. Word semantic change reset current epoch while retain past. Archive removes new session selection.

## H. Operational and admin
| Table | Fields and constraints |
|---|---|
| import_batches | id,actor_id,target_kind,target_id,format,source_filename,manifest_sha256,status staged/validated/committed/rejected,created_at,committed_at,request_id | unique actor+request_id; only staff; retain redacted report; no raw sensitive files forever |
| import_rows | batch_id,row_number,validated_payload jsonb,error_codes,status,created_entity_id nullable | PK batch+row; private; cleanup staging per retention |
| audit_logs | id,actor_id nullable,actor_kind,action,resource_kind,resource_id,request_id,occurred_at,redacted_before_after,reason | append-only policy, indexed resource/time & actor/time; no card data/tokens or answers in logs |
| platform_settings | setting_key,version,value jsonb typed,status,changed_by,effective_at | PK key+version; published validated config, revision audit |
| retention_jobs | id,account_id,kind export/deletion,status,requested_at,processed_at,approved_by,redacted_evidence | account-scoped request; restricted worker and signed export expiry |
| incident_events | id,event_kind,resource_ref,occurred_at,severity,redacted_context | restricted monitoring; no production secrets |

## I. Integrity, indexes and locking checklist
- Partial unique for active practice/exam, unique publication pointer/version, positive counts/durations/threshold, exact owner exclusivity, valid option/key, prevent dangling versions and stage cycles. Foreign keys indexed on common joins. For time/history use composite indexes (account_id, checked_at desc/id), (account_id,question_id,semantic_epoch,ordinal), (account_id,due_at), (status,published_at), (bank_number,id), (topic_id,difficulty,status) at appropriate live catalog projection.
- Select page metadata with indexed predicates, cursor opaque signed/validated bound to filters + sort; avoid offset over all content; cap limits server-side. No N+1 per item. EXPLAIN tests with 10k synthetic bank questions and representative histories.
- Lock order: account/entitlement → quota counters sorted → session/attempt → section → item; publish lock parent → reviewed version rows sorted. Billing event lock subscription/entitlement; avoid lock inversion with content. Deadlock/retry outcome typed. Use transaction single RPC per mutation. Check time after relevant lock. Optimistic draft/session revision prevents stale overwrites. Idempotency hash excludes irrelevant fields, rejects changed payload; no blind retries on stale revision.
- Enforce account owner and feature access at every path, including direct link, image/attachment, report, review, search, custom mock and admin preview. RLS alone is not enough when using definer; explicit tests of actual grants.
- Account deletion retention flow validated before production; never reference auth.users email as stable ID. Document FK actions and deletion runbook.

## J. Clean migration sequence
0001 schemas, roles/default privileges, extensions verified, accounts/profiles/roles/settings/consent.
0002 plan/version/feature config, billing/event/quota/leases, access helper and initial FREE/PREMIUM config; stub provider only.
0003 taxonomy, exam formats, question identity/versions/private keys/storage/media, report/audit; seed synthetic test only.
0004 editorial draft/review/publication/restore/import, bank catalogue projections, bookmark; secured public RPC.
0005 paths/stages/pins, practice sessions/attempts/grade/result/idempotency and progress.
0006 adaptive selection and evidence.
0007 mock versions/builder/import and transactional exam timer/grade/result.
0008 vocabulary content and progress/session.
0009 analytics projections, support/export/retention, optional billing provider integration after approval.
0010 final permissions hardening, performance indexes, scheduled reconciliation and tested recovery.
Names actual timestamps; each migration small transactional with rollback strategy, clean rebuild, lint/test and expected hosted ledger recorded. Production deploy only after staging with role/feature tests and reviewed rollout/rollback. No blanket replay of AXIOM's historical migration chain.
