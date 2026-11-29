begin;

create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  if not exists (select 1 from pg_roles where rolname='nuet_exam_clock') then
    create role nuet_exam_clock nologin noinherit;
  elsif exists (select 1 from pg_roles where rolname='nuet_exam_clock' and (
    rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication))
  then raise exception 'NUET exam clock role has unexpected attributes';
  end if;
end
$$;
grant nuet_exam_clock to postgres;
grant usage,create on schema nuet_private to nuet_exam_clock;
alter default privileges for role nuet_exam_clock revoke execute on functions from public;

create policy clock_attempts on nuet_private.mock_attempts to nuet_exam_clock using(true) with check(true);
create policy clock_sections on nuet_private.exam_section_attempts to nuet_exam_clock using(true) with check(true);
create policy clock_items on nuet_private.exam_items for select to nuet_exam_clock using(true);
create policy clock_answers on nuet_private.exam_answers for select to nuet_exam_clock using(true);
create policy clock_grades on nuet_private.exam_answer_grades to nuet_exam_clock using(true) with check(true);
create policy clock_section_scores on nuet_private.exam_section_results to nuet_exam_clock using(true) with check(true);
create policy clock_exam_scores on nuet_private.exam_results for insert to nuet_exam_clock with check(true);
create policy clock_exam_leases on nuet_private.access_leases for select to nuet_exam_clock using(source_type='exam');
create policy clock_pinned_keys on nuet_private.question_keys for select to nuet_exam_clock using(
  exists(select 1 from nuet_private.exam_items i where i.question_revision_id=revision_id));
create policy clock_pinned_corrections on nuet_private.question_corrections for select to nuet_exam_clock using(
  exists(select 1 from nuet_private.exam_items i where i.question_revision_id=revision_id));

grant select on nuet_private.mock_attempts,nuet_private.exam_section_attempts,nuet_private.exam_items,nuet_private.exam_answers
  to nuet_exam_clock;
grant select,insert on nuet_private.exam_answer_grades,nuet_private.exam_section_results to nuet_exam_clock;
grant insert on nuet_private.exam_results to nuet_exam_clock;
grant select(id,source_type,session_id,account_id,revoked_at) on nuet_private.access_leases to nuet_exam_clock;
grant select(revision_id,correct_option_id) on nuet_private.question_keys to nuet_exam_clock;
grant select(revision_id,corrected_key,correction_no) on nuet_private.question_corrections to nuet_exam_clock;
grant update(status,next_start_at,finished_at,current_section_position,revision) on nuet_private.mock_attempts to nuet_exam_clock;
grant update(status,started_at,deadline_at,submitted_at,revision) on nuet_private.exam_section_attempts to nuet_exam_clock;
grant execute on function nuet_private.lock_mock(uuid,uuid),nuet_private.open_exam_section(uuid,timestamptz),
  nuet_private.grade_exam_section(nuet_private.exam_section_attempts,timestamptz,text),nuet_private.assessment_key(uuid),
  nuet_private.advance_closed_section(nuet_private.mock_attempts,timestamptz),nuet_private.complete_mock(uuid,timestamptz)
  to nuet_exam_clock;

create index exam_active_deadline_idx on nuet_private.exam_section_attempts(deadline_at,mock_attempt_id) where status='active';
create index exam_pending_start_idx on nuet_private.mock_attempts(next_start_at,id) where status='between';

create function nuet_private.reconcile_due_exams() returns integer
language plpgsql security definer set search_path='' as $$
declare
  candidate record;
  observed timestamptz:=clock_timestamp();
  affected integer:=0;
begin
  for candidate in
    with due as (
      select a.id,a.next_start_at as due_at from nuet_private.mock_attempts a
      where a.status='between' and a.next_start_at<=observed
      union all
      select s.mock_attempt_id,s.deadline_at from nuet_private.exam_section_attempts s
      where s.status='active' and s.deadline_at<=observed
    )
    select a.id,a.account_id from due join nuet_private.mock_attempts a on a.id=due.id
    where a.status in ('active','between') order by due.due_at,a.id limit 50 for update of a skip locked
  loop
    perform nuet_private.lock_mock(candidate.id,candidate.account_id);
    affected:=affected+1;
  end loop;
  return affected;
end
$$;

alter function nuet_private.reconcile_due_exams() owner to nuet_exam_clock;
revoke all on function nuet_private.reconcile_due_exams() from public,anon,authenticated,service_role;
grant execute on function nuet_private.reconcile_due_exams() to postgres;
revoke create on schema nuet_private from nuet_exam_clock;

grant usage on schema cron to postgres;
select cron.schedule('nuethub-reconcile-due-exams','* * * * *','select nuet_private.reconcile_due_exams()');

commit;
