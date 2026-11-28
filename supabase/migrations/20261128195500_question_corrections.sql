begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.question_corrections (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references nuet_private.question_versions(id) on delete restrict,
  correction_no integer not null check (correction_no >= 1),
  prior_key uuid not null,
  corrected_key uuid not null check (corrected_key <> prior_key),
  proposed_by uuid not null references nuet_private.accounts(id) on delete restrict,
  approved_by uuid not null references nuet_private.accounts(id) on delete restrict,
  reason text not null check (length(btrim(reason)) between 6 and 500),
  impact_digest bytea not null check (octet_length(impact_digest) = 32),
  review_id uuid not null unique references nuet_private.publication_reviews(id) on delete restrict,
  applied_at timestamptz not null,
  unique (revision_id, correction_no)
);

create table nuet_private.grade_adjustments (
  id uuid primary key default gen_random_uuid(),
  correction_id uuid not null references nuet_private.question_corrections(id) on delete restrict,
  practice_event_id uuid references nuet_private.question_attempts(id) on delete restrict,
  exam_answer_id uuid,
  prior_correct boolean not null,
  effective_correct boolean not null check (effective_correct <> prior_correct),
  created_at timestamptz not null default statement_timestamp(),
  constraint grade_adjustment_practice_only check (exam_answer_id is null),
  check ((practice_event_id is null) <> (exam_answer_id is null)),
  unique (correction_id, practice_event_id)
);
create index grade_adjustments_practice_idx on nuet_private.grade_adjustments (practice_event_id, correction_id)
  where practice_event_id is not null;

alter table nuet_private.question_corrections enable row level security;
alter table nuet_private.grade_adjustments enable row level security;
create policy content_corrections on nuet_private.question_corrections to nuet_content_owner
  using ((select nuet_private.has_content_role(true)))
  with check ((select nuet_private.has_content_role(true)) and approved_by = (select auth.uid()));
create policy content_adjustments on nuet_private.grade_adjustments to nuet_content_owner
  using ((select nuet_private.has_content_role(true))) with check ((select nuet_private.has_content_role(true)));
create policy content_correction_attempts on nuet_private.question_attempts for select to nuet_content_owner
  using ((select nuet_private.has_content_role(true)));
create policy content_correction_scores on nuet_private.practice_results to nuet_content_owner
  using ((select nuet_private.has_content_role(true))) with check ((select nuet_private.has_content_role(true)));
create policy learner_pinned_corrections on nuet_private.question_corrections for select to nuet_rpc_owner using (
  exists (select 1 from nuet_private.practice_session_items i where i.question_revision_id = revision_id
    and i.account_id = (select auth.uid()))
);
create policy learner_owned_adjustments on nuet_private.grade_adjustments for select to nuet_rpc_owner using (
  exists (select 1 from nuet_private.question_attempts a where a.id = practice_event_id and a.account_id = (select auth.uid()))
);

grant select, insert on nuet_private.question_corrections, nuet_private.grade_adjustments to nuet_content_owner;
grant select (id, session_id, question_revision_id, selected_option_id, original_correct, ordinal)
  on nuet_private.question_attempts to nuet_content_owner;
grant select (session_id, correct, stage_passed, score_revision) on nuet_private.practice_results to nuet_content_owner;
grant update (correct, score_revision) on nuet_private.practice_results to nuet_content_owner;
grant select (id, revision_id, corrected_key, correction_no) on nuet_private.question_corrections to nuet_rpc_owner;
grant select (correction_id, practice_event_id, effective_correct) on nuet_private.grade_adjustments to nuet_rpc_owner;

create or replace function nuet_private.assessment_key(pinned_revision uuid) returns uuid
language sql set search_path = ''
return coalesce(
  (select c.corrected_key from nuet_private.question_corrections c where c.revision_id = pinned_revision
    order by c.correction_no desc limit 1),
  (select k.correct_option_id from nuet_private.question_keys k where k.revision_id = pinned_revision)
);

create or replace function nuet_private.practice_effective_correct(event_id uuid, originally_correct boolean) returns boolean
language sql set search_path = ''
return coalesce((
  select g.effective_correct from nuet_private.grade_adjustments g
  join nuet_private.question_corrections c on c.id = g.correction_id
  where g.practice_event_id = event_id order by c.correction_no desc limit 1
), originally_correct);

create function nuet_private.correction_impact(pinned_revision uuid, new_key uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  snapshot nuet_private.question_versions%rowtype;
  previous_key uuid;
  sequence_no integer;
  impact jsonb;
begin
  select * into snapshot from nuet_private.question_versions where id = pinned_revision and immutable_at is not null;
  if not found then raise exception using errcode = 'NX001', message = 'NOT_FOUND'; end if;
  previous_key := nuet_private.assessment_key(pinned_revision);
  if new_key is null or new_key = previous_key
    or not snapshot.option_blocks @> jsonb_build_array(jsonb_build_object('id', new_key))
  then raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR'; end if;
  select coalesce(max(correction_no), 0) + 1 into sequence_no
  from nuet_private.question_corrections where revision_id = pinned_revision;
  select jsonb_build_object('practice_events', count(*),
    'practice_changes', count(*) filter (where prior is distinct from proposed),
    'practice_change_to_correct', count(*) filter (where proposed and not prior),
    'practice_change_to_incorrect', count(*) filter (where prior and not proposed),
    'practice_digest', encode(sha256(convert_to(coalesce(
      string_agg(id::text || ':' || prior::text || ':' || proposed::text, ',' order by ordinal), ''), 'UTF8')), 'hex'))
  into impact
  from (
    select id, ordinal, nuet_private.practice_effective_correct(id, original_correct) as prior,
      selected_option_id = new_key as proposed
    from nuet_private.question_attempts where question_revision_id = pinned_revision
  ) grades;
  return impact || jsonb_build_object('question_id', snapshot.question_id, 'revision_id', pinned_revision,
    'prior_key', previous_key, 'corrected_key', new_key, 'correction_no', sequence_no,
    'content_hash', encode(snapshot.content_digest,'hex'));
end
$$;

create function nuet_api.admin_correction_preview(revision_id uuid, corrected_key uuid, reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  snapshot jsonb;
  review nuet_private.publication_reviews%rowtype;
begin
  actor := nuet_private.content_actor(false, true);
  if revision_id is null or corrected_key is null or reason is null or length(btrim(reason)) not between 6 and 500
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('nuet:assessment:' || revision_id::text, 0));
  snapshot := nuet_private.correction_impact(revision_id, corrected_key);
  insert into nuet_private.publication_reviews(actor_id, entity_kind, entity_id, operation,
    expected_revision, manifest, manifest_hash, reason, expires_at)
  values (actor, 'correction', revision_id, 'correct', (snapshot->>'correction_no')::integer, snapshot,
    sha256(convert_to(jsonb_build_array(actor, btrim(reason), snapshot)::text, 'UTF8')),
    btrim(reason), statement_timestamp() + interval '15 minutes') returning * into review;
  return nuet_private.success(jsonb_build_object('review_id', review.id, 'manifest', snapshot,
    'manifest_hash', encode(review.manifest_hash, 'hex'), 'expires_at', review.expires_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_private.apply_practice_correction(correction uuid, pinned_revision uuid, new_key uuid) returns void
language plpgsql set search_path = '' as $$
begin
  insert into nuet_private.grade_adjustments(correction_id, practice_event_id, prior_correct, effective_correct)
  select correction, id, prior, effective
  from (
    select id, nuet_private.practice_effective_correct(id, original_correct) as prior,
      selected_option_id = new_key as effective
    from nuet_private.question_attempts where question_revision_id = pinned_revision
  ) affected where prior is distinct from effective;
  perform 1 from nuet_private.practice_results r where exists (
    select 1 from nuet_private.grade_adjustments adj
    join nuet_private.question_attempts changed on changed.id = adj.practice_event_id
    where adj.correction_id = correction and changed.session_id = r.session_id
  ) order by r.session_id for update;
  update nuet_private.practice_results result set
    correct = next_score.correct, score_revision = result.score_revision + 1
  from (
    select a.session_id, count(*) filter (where nuet_private.practice_effective_correct(a.id, a.original_correct)) as correct
    from nuet_private.question_attempts a where exists (
      select 1 from nuet_private.grade_adjustments adj
      join nuet_private.question_attempts changed on changed.id = adj.practice_event_id
      where adj.correction_id = correction and changed.session_id = a.session_id
    ) group by a.session_id
  ) next_score where result.session_id = next_score.session_id;
end
$$;

create function nuet_api.admin_apply_correction(review_id uuid, manifest_hash text, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(review_id, manifest_hash);
  reply jsonb;
  review nuet_private.publication_reviews%rowtype;
  snapshot jsonb;
  correction uuid;
  new_key uuid;
  applied_time timestamptz;
begin
  actor := nuet_private.content_actor(true, true);
  reply := nuet_private.request_replay(actor, 'question_correction', request_id, payload);
  if reply is not null then return nuet_private.success(reply, request_id); end if;
  select * into review from nuet_private.publication_reviews r
  where r.id = review_id and r.actor_id = actor and r.entity_kind = 'correction' and r.operation = 'correct' for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:assessment:' || review.entity_id::text, 0));
  applied_time := clock_timestamp();
  if review.consumed_at is not null or review.expires_at <= applied_time
    or encode(review.manifest_hash, 'hex') is distinct from manifest_hash then
    return nuet_private.failure('REVISION_CONFLICT', request_id);
  end if;
  if not nuet_private.recent_auth(true) then return nuet_private.failure('MFA_REQUIRED', request_id); end if;
  new_key := (review.manifest->>'corrected_key')::uuid;
  if nuet_private.assessment_key(review.entity_id) is distinct from (review.manifest->>'prior_key')::uuid then
    return nuet_private.failure('REVISION_CONFLICT', request_id);
  end if;
  snapshot := nuet_private.correction_impact(review.entity_id, new_key);
  if snapshot <> review.manifest then return nuet_private.failure('REVISION_CONFLICT', request_id); end if;
  insert into nuet_private.question_corrections(revision_id, correction_no, prior_key, corrected_key,
    proposed_by, approved_by, reason, impact_digest, review_id, applied_at)
  values (review.entity_id, (snapshot->>'correction_no')::integer, (snapshot->>'prior_key')::uuid,
    new_key, review.actor_id, actor, review.reason, review.manifest_hash, review.id, applied_time) returning id into correction;
  perform nuet_private.apply_practice_correction(correction, review.entity_id, new_key);
  update nuet_private.publication_reviews set consumed_at = applied_time where id = review.id;
  reply := jsonb_build_object('id', correction, 'revision_id', review.entity_id,
    'practice_events_adjusted', (snapshot->>'practice_changes')::integer, 'applied_at', applied_time);
  perform nuet_private.content_audit(actor, 'question.grade_correction', 'question_correction', correction, request_id,
    jsonb_build_object('revision_id', review.entity_id, 'manifest_hash', manifest_hash,
      'practice_events_adjusted', reply->'practice_events_adjusted'), review.reason);
  perform nuet_private.save_request(actor, 'question_correction', request_id, payload, reply);
  return nuet_private.success(reply, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

grant execute on function nuet_private.assessment_key(uuid), nuet_private.practice_effective_correct(uuid,boolean),
  nuet_private.correction_impact(uuid,uuid), nuet_private.apply_practice_correction(uuid,uuid,uuid) to nuet_content_owner;
alter function nuet_api.admin_correction_preview(uuid,uuid,text) owner to nuet_content_owner;
alter function nuet_api.admin_apply_correction(uuid,text,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_correction_preview(uuid,uuid,text),
  nuet_api.admin_apply_correction(uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_correction_preview(uuid,uuid,text),
  nuet_api.admin_apply_correction(uuid,text,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
