begin;

create table nuet_private.mock_attempts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  mock_version_id uuid references nuet_private.mock_versions(id) on delete restrict,
  kind text not null check (kind in ('full','math','thinking','custom')),
  format_id uuid references nuet_private.exam_formats(id) on delete restrict,
  custom_manifest jsonb,
  preview boolean not null default false,
  retake boolean not null default false,
  lease_id uuid not null unique references nuet_private.access_leases(id) on delete restrict,
  status text not null default 'active' check (status in ('active','between','completed','abandoned','revoked')),
  started_at timestamptz not null,
  next_start_at timestamptz,
  finished_at timestamptz,
  current_section_position integer not null default 0 check (current_section_position between 0 and 1),
  revision bigint not null default 1 check (revision >= 1),
  unique(id,account_id),
  check ((kind='custom' and mock_version_id is null and format_id is null and custom_manifest is not null and not preview)
    or (kind<>'custom' and mock_version_id is not null and format_id is not null and custom_manifest is null)),
  check ((status='between')=(next_start_at is not null)),
  check ((status in ('active','between'))=(finished_at is null))
);
create unique index mock_active_account_idx on nuet_private.mock_attempts(account_id) where status in ('active','between');
create index mock_attempt_history_idx on nuet_private.mock_attempts(account_id,finished_at desc,id desc) where finished_at is not null;

create table nuet_private.exam_section_attempts (
  id uuid primary key default gen_random_uuid(),
  mock_attempt_id uuid not null,
  account_id uuid not null,
  source_section_id uuid references nuet_private.mock_sections(id) on delete restrict,
  position integer not null check (position between 0 and 1),
  title text not null,
  duration_seconds integer not null check (duration_seconds between 1 and 7200),
  status text not null default 'pending' check (status in ('pending','active','submitted','expired')),
  started_at timestamptz,
  deadline_at timestamptz,
  submitted_at timestamptz,
  current_position integer not null default 0 check (current_position between 0 and 59),
  revision bigint not null default 1 check (revision >= 1),
  foreign key(mock_attempt_id,account_id) references nuet_private.mock_attempts(id,account_id) on delete restrict,
  unique(mock_attempt_id,position),
  unique(id,mock_attempt_id,account_id),
  check ((started_at is null)=(deadline_at is null)),
  check (deadline_at is null or deadline_at=started_at+make_interval(secs=>duration_seconds)),
  check (status<>'active' or (started_at is not null and submitted_at is null)),
  check (status not in ('submitted','expired') or submitted_at is not null)
);

create table nuet_private.exam_items (
  id uuid primary key default gen_random_uuid(),
  section_attempt_id uuid not null,
  mock_attempt_id uuid not null,
  account_id uuid not null,
  position integer not null check (position between 0 and 59),
  question_id uuid not null,
  question_revision_id uuid not null,
  option_order uuid[] not null check (cardinality(option_order) between 2 and 6 and array_position(option_order,null) is null),
  foreign key(section_attempt_id,mock_attempt_id,account_id)
    references nuet_private.exam_section_attempts(id,mock_attempt_id,account_id) on delete restrict,
  foreign key(question_id,question_revision_id) references nuet_private.question_versions(question_id,id) on delete restrict,
  unique(section_attempt_id,position),
  unique(mock_attempt_id,question_id),
  unique(id,account_id)
);
create index exam_items_revision_idx on nuet_private.exam_items(question_revision_id,account_id);

create table nuet_private.exam_answers (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null unique,
  account_id uuid not null,
  selected_option_id uuid,
  flagged boolean not null default false,
  revision bigint not null default 1 check (revision>=1),
  saved_at timestamptz,
  foreign key(item_id,account_id) references nuet_private.exam_items(id,account_id) on delete restrict,
  unique(id,account_id)
);

create table nuet_private.exam_answer_grades (
  answer_id uuid primary key,
  account_id uuid not null,
  original_correct boolean not null,
  closed_at timestamptz not null,
  foreign key(answer_id,account_id) references nuet_private.exam_answers(id,account_id) on delete restrict
);

create table nuet_private.exam_section_results (
  section_attempt_id uuid primary key,
  mock_attempt_id uuid not null,
  account_id uuid not null,
  correct_count integer not null,
  total_count integer not null check (total_count between 1 and 60),
  answered_count integer not null,
  closed_at timestamptz not null,
  score_revision bigint not null default 1 check (score_revision >= 1),
  foreign key(section_attempt_id,mock_attempt_id,account_id)
    references nuet_private.exam_section_attempts(id,mock_attempt_id,account_id) on delete restrict,
  check (0<=correct_count and correct_count<=answered_count and answered_count<=total_count)
);
create index exam_section_results_attempt_idx on nuet_private.exam_section_results(mock_attempt_id);

create table nuet_private.exam_results (
  mock_attempt_id uuid primary key,
  account_id uuid not null,
  correct_count integer not null,
  total_count integer not null check (total_count between 1 and 60),
  answered_count integer not null,
  completed_at timestamptz not null,
  score_revision bigint not null default 1 check (score_revision >= 1),
  foreign key(mock_attempt_id,account_id) references nuet_private.mock_attempts(id,account_id) on delete restrict,
  check (0<=correct_count and correct_count<=answered_count and answered_count<=total_count)
);
alter table nuet_private.grade_adjustments drop constraint grade_adjustment_practice_only;
alter table nuet_private.grade_adjustments add foreign key(exam_answer_id) references nuet_private.exam_answers(id) on delete restrict;
create unique index exam_adjustment_unique_idx on nuet_private.grade_adjustments(correction_id,exam_answer_id) where exam_answer_id is not null;
create index exam_adjustment_answer_idx on nuet_private.grade_adjustments(exam_answer_id,correction_id) where exam_answer_id is not null;

do $$
declare table_name text;
begin
  foreach table_name in array array['mock_attempts','exam_section_attempts','exam_items','exam_answers','exam_answer_grades',
    'exam_section_results','exam_results'] loop
    execute format('alter table nuet_private.%I enable row level security',table_name);
    execute format('create policy learner_own_exam on nuet_private.%I to nuet_rpc_owner
      using (account_id=(select auth.uid())) with check (account_id=(select auth.uid()))',table_name);
    execute format('grant select,insert on nuet_private.%I to nuet_rpc_owner',table_name);
  end loop;
end
$$;
grant update(status,next_start_at,finished_at,current_section_position,revision) on nuet_private.mock_attempts to nuet_rpc_owner;
grant update(status,started_at,deadline_at,submitted_at,current_position,revision) on nuet_private.exam_section_attempts to nuet_rpc_owner;
grant update(selected_option_id,flagged,revision,saved_at) on nuet_private.exam_answers to nuet_rpc_owner;

create policy learner_published_exam_formats on nuet_private.exam_formats for select to nuet_rpc_owner using(status='published');
create policy learner_published_exam_format_sections on nuet_private.exam_format_sections for select to nuet_rpc_owner
  using(exists(select 1 from nuet_private.exam_formats v where v.id=format_id and v.status='published'));
create policy learner_mock_papers on nuet_private.mock_papers for select to nuet_rpc_owner using(live_version_id is not null);
create policy learner_mock_versions on nuet_private.mock_versions for select to nuet_rpc_owner using(immutable_at is not null);
create policy learner_mock_sections on nuet_private.mock_sections for select to nuet_rpc_owner
  using(exists(select 1 from nuet_private.mock_versions v where v.id=mock_version_id and v.immutable_at is not null));
create policy learner_mock_questions on nuet_private.mock_questions for select to nuet_rpc_owner
  using(exists(select 1 from nuet_private.mock_versions v where v.id=mock_version_id and v.immutable_at is not null));
create policy learner_pinned_exam_keys on nuet_private.question_keys for select to nuet_rpc_owner using(
  exists(select 1 from nuet_private.exam_items i where i.question_revision_id=revision_id and i.account_id=(select auth.uid()))
);
create policy learner_pinned_exam_corrections on nuet_private.question_corrections for select to nuet_rpc_owner using(
  exists(select 1 from nuet_private.exam_items i where i.question_revision_id=revision_id and i.account_id=(select auth.uid()))
);
create policy learner_exam_adjustments on nuet_private.grade_adjustments for select to nuet_rpc_owner using(
  exists(select 1 from nuet_private.exam_answers a where a.id=exam_answer_id and a.account_id=(select auth.uid()))
);
grant select on nuet_private.exam_formats,nuet_private.exam_format_sections,nuet_private.mock_papers,
  nuet_private.mock_versions,nuet_private.mock_sections,nuet_private.mock_questions to nuet_rpc_owner;
grant select(exam_answer_id) on nuet_private.grade_adjustments to nuet_rpc_owner;

create function nuet_private.exam_effective_correct(answer uuid,originally_correct boolean) returns boolean
language sql set search_path=''
return coalesce((select a.effective_correct from nuet_private.grade_adjustments a
  join nuet_private.question_corrections c on c.id=a.correction_id
  where a.exam_answer_id=answer order by c.correction_no desc limit 1),originally_correct);

create function nuet_private.guard_exam_deadline() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.started_at is not null and (new.started_at,new.deadline_at) is distinct from (old.started_at,old.deadline_at) then
    raise exception 'An issued exam deadline cannot change' using errcode='23514';
  end if;
  if old.status in ('submitted','expired') and new is distinct from old then
    raise exception 'Closed exam sections are immutable' using errcode='23514';
  end if;
  return new;
end
$$;
create trigger exam_deadline_immutable before update on nuet_private.exam_section_attempts
  for each row execute function nuet_private.guard_exam_deadline();

create function nuet_private.open_exam_section(section_id uuid,started timestamptz) returns void
language sql set search_path='' as $$
  update nuet_private.exam_section_attempts set status='active',started_at=started,
    deadline_at=started+make_interval(secs=>duration_seconds),revision=revision+1
  where id=section_id and status='pending'
$$;

create function nuet_private.grade_exam_section(section_row nuet_private.exam_section_attempts, closed timestamptz,
  closure text) returns void
language plpgsql set search_path='' as $$
declare total integer; answered integer; correct integer;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('nuet:assessment:'||pins.question_revision_id::text,0))
    from (select i.question_revision_id from nuet_private.exam_items i
      where i.section_attempt_id=section_row.id order by i.question_revision_id) pins;
  insert into nuet_private.exam_answer_grades(answer_id,account_id,original_correct,closed_at)
  select a.id,a.account_id,coalesce(a.selected_option_id=nuet_private.assessment_key(i.question_revision_id),false),closed
  from nuet_private.exam_items i join nuet_private.exam_answers a on a.item_id=i.id where i.section_attempt_id=section_row.id;
  select count(*),count(a.selected_option_id),count(*) filter(where g.original_correct) into total,answered,correct
  from nuet_private.exam_items i join nuet_private.exam_answers a on a.item_id=i.id
  join nuet_private.exam_answer_grades g on g.answer_id=a.id where i.section_attempt_id=section_row.id;
  insert into nuet_private.exam_section_results(section_attempt_id,mock_attempt_id,account_id,correct_count,total_count,answered_count,closed_at)
  values(section_row.id,section_row.mock_attempt_id,section_row.account_id,correct,total,answered,closed);
  update nuet_private.exam_section_attempts set status=closure,submitted_at=closed,revision=revision+1
  where id=section_row.id;
end
$$;

create function nuet_private.complete_mock(attempt uuid,completed timestamptz) returns nuet_private.mock_attempts
language plpgsql set search_path='' as $$
declare output nuet_private.mock_attempts%rowtype;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('nuet:assessment:'||pins.question_revision_id::text,0))
    from (select i.question_revision_id from nuet_private.exam_items i
      where i.mock_attempt_id=attempt order by i.question_revision_id) pins;
  insert into nuet_private.exam_results(mock_attempt_id,account_id,correct_count,total_count,answered_count,completed_at)
  select attempt,r.account_id,sum(r.correct_count),sum(r.total_count),sum(r.answered_count),completed
  from nuet_private.exam_section_results r where r.mock_attempt_id=attempt group by r.account_id;
  update nuet_private.mock_attempts set status='completed',next_start_at=null,finished_at=completed,revision=revision+1
  where id=attempt returning * into output;
  return output;
end
$$;

create function nuet_private.advance_closed_section(attempt nuet_private.mock_attempts, closed timestamptz)
returns nuet_private.mock_attempts language plpgsql set search_path='' as $$
declare output nuet_private.mock_attempts%rowtype;
begin
  if exists(select 1 from nuet_private.exam_section_attempts s
    where s.mock_attempt_id=attempt.id and s.position=attempt.current_section_position+1 and s.status='pending')
  then
    update nuet_private.mock_attempts set status='between',next_start_at=closed+interval '5 minutes',
      current_section_position=current_section_position+1,revision=revision+1 where id=attempt.id returning * into output;
    return output;
  end if;
  return nuet_private.complete_mock(attempt.id,closed);
end
$$;

create function nuet_private.lock_mock(attempt_id uuid,actor uuid) returns nuet_private.mock_attempts
language plpgsql set search_path='' as $$
declare
  attempt nuet_private.mock_attempts%rowtype;
  section nuet_private.exam_section_attempts%rowtype;
  observed timestamptz;
begin
  select * into attempt from nuet_private.mock_attempts m where m.account_id=actor and
    (m.id=attempt_id or (attempt_id is null and m.status in ('active','between'))) for update;
  if not found then return null; end if;
  if attempt.status in ('active','between') and not exists(
    select 1 from nuet_private.access_leases l where l.id=attempt.lease_id and l.source_type='exam'
      and l.session_id=attempt.id and account_id=actor and revoked_at is null
  ) then
    update nuet_private.mock_attempts set status='revoked',next_start_at=null,finished_at=clock_timestamp(),revision=revision+1
    where id=attempt.id returning * into attempt;
    return attempt;
  end if;
  loop
    exit when attempt.status not in ('active','between');
    select * into strict section from nuet_private.exam_section_attempts s where s.mock_attempt_id=attempt.id
      and s.position=attempt.current_section_position for update;
    observed:=clock_timestamp();
    if attempt.status='between' and attempt.next_start_at<=observed then
      perform nuet_private.open_exam_section(section.id,attempt.next_start_at);
      update nuet_private.mock_attempts set status='active',next_start_at=null,revision=revision+1
      where id=attempt.id returning * into attempt;
    elsif attempt.status='active' and section.deadline_at<=observed then
      perform nuet_private.grade_exam_section(section,section.deadline_at,'expired');
      attempt:=nuet_private.advance_closed_section(attempt,section.deadline_at);
    else exit;
    end if;
  end loop;
  return attempt;
end
$$;

create function nuet_private.exam_snapshot(attempt nuet_private.mock_attempts) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('attemptId',attempt.id,'status',attempt.status,'revision',attempt.revision,'kind',attempt.kind,
    'paperId',(select v.paper_id from nuet_private.mock_versions v where v.id=attempt.mock_version_id),
    'title',coalesce((select v.title from nuet_private.mock_versions v where v.id=attempt.mock_version_id),'Custom practice test'),
    'sectionCount',(select count(*) from nuet_private.exam_section_attempts s where s.mock_attempt_id=attempt.id),
    'nextStartAt',attempt.next_start_at,'serverNow',clock_timestamp(),'resultAvailable',attempt.status='completed',
    'upcomingSection',case when attempt.status='between' then (
      select jsonb_build_object('title',s.title,'durationSeconds',s.duration_seconds,
        'count',(select count(*) from nuet_private.exam_items i where i.section_attempt_id=s.id))
      from nuet_private.exam_section_attempts s where s.mock_attempt_id=attempt.id and s.position=attempt.current_section_position
    ) end,
    'section',case when attempt.status='active' then (
      select jsonb_build_object('id',s.id,'position',s.position,'title',s.title,'startedAt',s.started_at,'deadline',s.deadline_at,
        'revision',s.revision,'currentPosition',s.current_position,'items',coalesce((
          select jsonb_agg(jsonb_build_object('itemId',i.id,'position',i.position,
            'question',nuet_private.public_question(i.question_revision_id,i.option_order),'chosenOptionId',a.selected_option_id,
            'flagged',a.flagged,'itemRevision',a.revision) order by i.position)
          from nuet_private.exam_items i join nuet_private.exam_answers a on a.item_id=i.id where i.section_attempt_id=s.id
        ),'[]')) from nuet_private.exam_section_attempts s where s.mock_attempt_id=attempt.id
        and s.position=attempt.current_section_position and s.status='active' and s.deadline_at>clock_timestamp()
    ) end)
$$;

grant execute on function nuet_private.exam_effective_correct(uuid,boolean),nuet_private.open_exam_section(uuid,timestamptz),
  nuet_private.grade_exam_section(nuet_private.exam_section_attempts,timestamptz,text),nuet_private.complete_mock(uuid,timestamptz),
  nuet_private.advance_closed_section(nuet_private.mock_attempts,timestamptz),nuet_private.lock_mock(uuid,uuid),
  nuet_private.exam_snapshot(nuet_private.mock_attempts) to nuet_rpc_owner;

commit;
