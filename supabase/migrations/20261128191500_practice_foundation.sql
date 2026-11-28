begin;

create table nuet_private.practice_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  mode text not null check (mode in ('bank','generated','fixed','adaptive')),
  subject_id uuid references nuet_private.subjects(id) on delete restrict,
  stage_id uuid references nuet_private.stages(id) on delete restrict,
  path_version_id uuid,
  stage_version_id uuid,
  threshold_bp integer check (threshold_bp between 1 and 10000),
  status text not null default 'open' check (status in ('open','completed','abandoned','expired')),
  lease_id uuid not null unique references nuet_private.access_leases(id) on delete restrict,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  finished_at timestamptz,
  current_position integer not null default 0 check (current_position between 0 and 49),
  revision bigint not null default 1 check (revision >= 1),
  selection_manifest jsonb not null check (jsonb_typeof(selection_manifest) = 'object'),
  unique (id, account_id),
  check (expires_at > started_at and expires_at <= started_at + interval '7 days'),
  check ((status = 'open') = (finished_at is null)),
  check (finished_at is null or finished_at >= started_at),
  check (case mode when 'fixed' then subject_id is not null and stage_id is not null
    and path_version_id is not null and stage_version_id is not null and threshold_bp is not null
    else stage_id is null and path_version_id is null and stage_version_id is null and threshold_bp is null end),
  check (mode <> 'adaptive' or subject_id is not null)
);
create unique index practice_one_open_account_idx on nuet_private.practice_sessions (account_id) where status = 'open';
create index practice_owned_history_idx on nuet_private.practice_sessions (account_id, finished_at desc, id desc) where status <> 'open';

create table nuet_private.practice_session_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  account_id uuid not null,
  position integer not null check (position between 0 and 49),
  question_id uuid not null,
  question_revision_id uuid not null,
  option_order uuid[] not null check (cardinality(option_order) between 2 and 6 and array_position(option_order, null) is null),
  draft_option_id uuid,
  item_revision bigint not null default 1 check (item_revision >= 1),
  updated_at timestamptz not null default statement_timestamp(),
  foreign key (session_id, account_id) references nuet_private.practice_sessions(id, account_id) on delete restrict,
  foreign key (question_id, question_revision_id) references nuet_private.question_versions(question_id, id) on delete restrict,
  unique (session_id, position),
  unique (session_id, question_id),
  unique (id, session_id, account_id, question_id, question_revision_id),
  check (draft_option_id is null or draft_option_id = any(option_order))
);
create index practice_pinned_versions_idx on nuet_private.practice_session_items (account_id, question_revision_id);

create table nuet_private.question_attempts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  session_id uuid not null,
  session_item_id uuid not null unique,
  question_id uuid not null,
  question_revision_id uuid not null,
  semantic_epoch integer not null check (semantic_epoch >= 1),
  subject_id uuid not null references nuet_private.subjects(id) on delete restrict,
  topic_id uuid,
  selected_option_id uuid not null,
  original_correct boolean not null,
  checked_at timestamptz not null,
  ordinal bigint generated always as identity unique,
  source text not null check (source in ('bank','generated','fixed','adaptive')),
  active_seconds integer check (active_seconds between 0 and 600),
  request_id uuid not null,
  unique (account_id, request_id),
  foreign key (session_item_id, session_id, account_id, question_id, question_revision_id)
    references nuet_private.practice_session_items(id, session_id, account_id, question_id, question_revision_id) on delete restrict,
  foreign key (subject_id, topic_id) references nuet_private.topics(subject_id, id) on delete restrict
);
create index practice_attempts_evidence_idx on nuet_private.question_attempts (account_id, question_id, semantic_epoch, ordinal);
create index practice_attempts_topic_idx on nuet_private.question_attempts (account_id, subject_id, topic_id, checked_at);
create index practice_attempts_revision_idx on nuet_private.question_attempts (question_revision_id, ordinal);
create index practice_attempts_day_idx on nuet_private.question_attempts (account_id, checked_at);

create table nuet_private.practice_results (
  session_id uuid primary key,
  account_id uuid not null,
  correct integer not null,
  total integer not null check (total between 1 and 50),
  answered integer not null,
  stage_passed boolean,
  finished_at timestamptz not null,
  score_revision bigint not null default 1 check (score_revision >= 1),
  foreign key (session_id, account_id) references nuet_private.practice_sessions(id, account_id) on delete restrict,
  check (0 <= correct and correct <= answered and answered <= total)
);

alter table nuet_private.practice_sessions enable row level security;
alter table nuet_private.practice_session_items enable row level security;
alter table nuet_private.question_attempts enable row level security;
alter table nuet_private.practice_results enable row level security;
create policy learner_own_practice on nuet_private.practice_sessions to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
create policy learner_own_practice_items on nuet_private.practice_session_items to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
create policy learner_own_attempts on nuet_private.question_attempts to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
create policy learner_own_practice_results on nuet_private.practice_results to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
create policy learner_subjects on nuet_private.subjects for select to nuet_rpc_owner using (true);
create policy learner_topics on nuet_private.topics for select to nuet_rpc_owner using (true);
create policy learner_question_identity on nuet_private.questions for select to nuet_rpc_owner
  using (live_revision_id is not null);
create policy learner_question_versions on nuet_private.question_versions for select to nuet_rpc_owner
  using (immutable_at is not null);
create policy learner_pinned_question_keys on nuet_private.question_keys for select to nuet_rpc_owner using (
  exists (
    select 1 from nuet_private.practice_session_items i where i.question_revision_id = revision_id
      and i.account_id = (select auth.uid())
  )
);

grant select on nuet_private.subjects, nuet_private.topics to nuet_rpc_owner;
grant select (id, owner_kind, bank_number, status, live_revision_id, stage_id, mock_paper_id, mock_section_code)
  on nuet_private.questions to nuet_rpc_owner;
grant select (id, question_id, semantic_epoch, subject_id, topic_id, difficulty, access_tier,
  prompt_blocks, option_blocks, explanation_blocks, immutable_at) on nuet_private.question_versions to nuet_rpc_owner;
grant select (revision_id, correct_option_id) on nuet_private.question_keys to nuet_rpc_owner;
grant select, insert on nuet_private.practice_sessions, nuet_private.practice_session_items,
  nuet_private.question_attempts, nuet_private.practice_results to nuet_rpc_owner;
grant update (status, finished_at, current_position, revision) on nuet_private.practice_sessions to nuet_rpc_owner;
grant update (draft_option_id, item_revision, updated_at) on nuet_private.practice_session_items to nuet_rpc_owner;

-- Published pointers are checked at issuance. An already-issued session reads its exact revision.
create function nuet_private.public_question(pinned_revision uuid, option_order uuid[]) returns jsonb
language sql set search_path = '' as $$
  select jsonb_build_object('id', v.question_id, 'revisionId', v.id, 'subject', s.code,
    'topicId', v.topic_id, 'difficulty', v.difficulty, 'prompt', v.prompt_blocks, 'options', (
      select jsonb_agg(jsonb_build_object('id', choice->>'id', 'content', choice->'blocks')
        order by array_position($2, (choice->>'id')::uuid))
      from jsonb_array_elements(v.option_blocks) as choices(choice)
    ))
  from nuet_private.question_versions v
  join nuet_private.subjects s on s.id = v.subject_id
  join nuet_private.questions q on q.id = v.question_id and q.status <> 'withdrawn'
  where v.id = $1 and v.immutable_at is not null
$$;

create function nuet_private.assessment_key(pinned_revision uuid) returns uuid
language sql set search_path = ''
return (select k.correct_option_id from nuet_private.question_keys k where k.revision_id = pinned_revision);

create function nuet_private.practice_effective_correct(event_id uuid, originally_correct boolean) returns boolean
language sql set search_path = ''
return originally_correct;

create function nuet_private.practice_checked(item_id uuid) returns jsonb
language sql set search_path = '' as $$
  select jsonb_build_object('selectedOptionId', a.selected_option_id,
    'correct', nuet_private.practice_effective_correct(a.id, a.original_correct),
    'correctOptionId', case when q.status <> 'withdrawn' then nuet_private.assessment_key(v.id) end,
    'explanation', case when q.status <> 'withdrawn' then v.explanation_blocks else '[]'::jsonb end,
    'checkedAt', a.checked_at, 'eventId', a.id)
  from nuet_private.question_attempts a
  join nuet_private.question_versions v on v.id = a.question_revision_id
  join nuet_private.questions q on q.id = a.question_id
  where a.session_item_id = $1
$$;

create function nuet_private.practice_snapshot(identity nuet_private.practice_sessions) returns jsonb
language sql set search_path = '' as $$
  select jsonb_build_object('sessionId', identity.id, 'mode', identity.mode, 'status', identity.status,
    'revision', identity.revision, 'position', identity.current_position, 'expiresAt', identity.expires_at,
    'stageId', identity.stage_id, 'pathVersionId', identity.path_version_id, 'stageVersionId', identity.stage_version_id,
    'thresholdBp', identity.threshold_bp, 'accessLeaseExpiresAt', identity.expires_at, 'startedAt', identity.started_at,
    'items', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('itemId', i.id, 'position', i.position,
        'itemRevision', i.item_revision, 'checked', item_data.grade)) || jsonb_build_object(
        'draftOptionId', i.draft_option_id,
        'question', case when identity.status = 'open' and l.revoked_at is null and l.expires_at > clock_timestamp()
          or item_data.grade is not null then nuet_private.public_question(i.question_revision_id, i.option_order) end
      ) order by i.position)
      from nuet_private.practice_session_items i
      join nuet_private.access_leases l on l.id = identity.lease_id
      cross join lateral (select nuet_private.practice_checked(i.id) as grade) item_data
      where i.session_id = identity.id and i.account_id = identity.account_id
    ), '[]'::jsonb),
    'score', (select jsonb_build_object('correct', r.correct, 'total', r.total, 'answered', r.answered,
      'skipped', r.total - r.answered, 'stagePassed', r.stage_passed, 'scoreRevision', r.score_revision,
      'finishedAt', r.finished_at)
      from nuet_private.practice_results r where r.session_id = identity.id))
$$;

create function nuet_private.lock_practice(identity uuid, actor uuid) returns nuet_private.practice_sessions
language plpgsql set search_path = '' as $$
declare
  session_row nuet_private.practice_sessions%rowtype;
  checked_at timestamptz;
begin
  select * into session_row from nuet_private.practice_sessions s
    where s.account_id = actor and (s.id = identity or (identity is null and s.status = 'open'))
    for update;
  if not found then return null; end if;
  checked_at := clock_timestamp();
  if session_row.status = 'open' and (
    session_row.expires_at <= checked_at or not exists (
      select 1 from nuet_private.access_leases l where l.id = session_row.lease_id and l.revoked_at is null
        and l.account_id = actor and l.source_type = 'practice' and l.session_id = session_row.id and l.expires_at > checked_at
    )
  ) then
    update nuet_private.practice_sessions set status = 'expired',
      finished_at = least(checked_at, session_row.expires_at), revision = revision + 1
      where id = session_row.id returning * into session_row;
  end if;
  return session_row;
end
$$;

create function nuet_private.issue_practice(identity uuid, actor uuid, chosen_mode text,
  chosen_feature text, plan_id uuid, timestamp_now timestamptz, question_ids uuid[], revision_ids uuid[],
  manifest jsonb, chosen_subject uuid default null, chosen_stage uuid default null,
  path_version uuid default null, stage_version uuid default null, threshold integer default null)
returns nuet_private.practice_sessions language plpgsql set search_path = '' as $$
declare
  lease uuid;
  session_row nuet_private.practice_sessions%rowtype;
  count_items integer;
begin
  if question_ids is null or revision_ids is null or cardinality(question_ids) not between 1 and 50
    or cardinality(question_ids) <> cardinality(revision_ids) then
    raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
  end if;
  insert into nuet_private.access_leases (account_id, feature, source_type, session_id, plan_version_id, granted_at, expires_at)
    values (actor, chosen_feature, 'practice', identity, plan_id, timestamp_now, timestamp_now + interval '7 days')
    returning id into lease;
  insert into nuet_private.practice_sessions (id, account_id, mode, subject_id, stage_id, path_version_id,
    stage_version_id, threshold_bp, lease_id, started_at, expires_at, selection_manifest)
    values (identity, actor, chosen_mode, chosen_subject, chosen_stage, path_version, stage_version,
      threshold, lease, timestamp_now, timestamp_now + interval '7 days', manifest)
    returning * into session_row;
  insert into nuet_private.practice_session_items (session_id, account_id, position, question_id, question_revision_id, option_order)
    select identity, actor, (pins.position - 1)::integer, pins.question_id, pins.revision_id,
      (select array_agg((choice->>'id')::uuid order by gen_random_uuid())
        from jsonb_array_elements(version.option_blocks) as choices(choice))
    from unnest(question_ids, revision_ids) with ordinality as pins(question_id, revision_id, position)
    join nuet_private.question_versions version on version.id = pins.revision_id and version.question_id = pins.question_id
      and version.immutable_at is not null;
  get diagnostics count_items = row_count;
  if count_items <> cardinality(question_ids) then raise exception using errcode = 'NX001', message = 'REVISION_CONFLICT'; end if;
  return session_row;
end
$$;

grant execute on function nuet_private.public_question(uuid,uuid[]), nuet_private.practice_checked(uuid),
  nuet_private.assessment_key(uuid), nuet_private.practice_effective_correct(uuid,boolean),
  nuet_private.practice_snapshot(nuet_private.practice_sessions), nuet_private.lock_practice(uuid,uuid),
  nuet_private.issue_practice(uuid,uuid,text,text,uuid,timestamptz,uuid[],uuid[],jsonb,uuid,uuid,uuid,uuid,integer)
  to nuet_rpc_owner;

commit;
