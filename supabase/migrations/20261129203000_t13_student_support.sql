begin;

grant create on schema nuet_api, nuet_private to nuet_staff_owner;
grant execute on function nuet_private.current_session_mfa(uuid),
  nuet_private.current_plan(uuid,timestamptz), nuet_private.test_billing_enabled() to nuet_staff_owner;
grant select (account_id,display_name,exam_date,daily_goal,raw_goal_correct,raw_goal_total)
  on nuet_private.profiles to nuet_staff_owner;
grant select on nuet_private.plan_versions to nuet_staff_owner;
grant select (setting_key,value,status,effective_at,version) on nuet_private.platform_settings to nuet_staff_owner;
grant select (account_id,question_id,checked_at) on nuet_private.question_attempts to nuet_staff_owner;
grant select (account_id) on nuet_private.stage_progress to nuet_staff_owner;
grant select (account_id,status,finished_at) on nuet_private.mock_attempts to nuet_staff_owner;
grant select (account_id,word_id,semantic_epoch,consecutive_due_successes,last_context_correct,last_review_at)
  on nuet_private.vocabulary_progress to nuet_staff_owner;

create policy staff_support_profiles on nuet_private.profiles for select to nuet_staff_owner using (true);
create policy staff_support_plans on nuet_private.plan_versions for select to nuet_staff_owner using (true);
create policy staff_support_entitlements on nuet_private.entitlement_grants for select to nuet_staff_owner using (true);
create policy staff_support_test_billing on nuet_private.platform_settings for select to nuet_staff_owner
  using (setting_key='test_billing_enabled' and status='active');
create policy staff_support_attempts on nuet_private.question_attempts for select to nuet_staff_owner using (true);
create policy staff_support_stages on nuet_private.stage_progress for select to nuet_staff_owner using (true);
create policy staff_support_mocks on nuet_private.mock_attempts for select to nuet_staff_owner using (true);
create policy staff_support_vocabulary on nuet_private.vocabulary_progress for select to nuet_staff_owner using (true);

create function nuet_private.support_email(target uuid) returns text
language sql stable security definer set search_path=''
return (select u.email from auth.users u where u.id=target and u.deleted_at is null);

revoke all on function nuet_private.support_email(uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_private.support_email(uuid) to nuet_staff_owner;

create function nuet_private.student_support_actor(purpose text) returns uuid
language plpgsql set search_path='' as $$
declare actor uuid:=nuet_private.active_actor();
begin
  if not exists(select 1 from nuet_private.user_roles r where r.account_id=actor
    and r.role in ('admin','owner') and r.revoked_at is null) then
    raise exception using errcode='NX001',message='PERMISSION_DENIED';
  end if;
  if nuet_private.current_session_mfa(actor) is distinct from true then
    raise exception using errcode='NX001',message='SUPPORT_MFA_REQUIRED';
  end if;
  if purpose is null or length(btrim(purpose)) not between 1 and 300 then
    raise exception using errcode='NX001',message='VALIDATION_ERROR';
  end if;
  return actor;
end
$$;

create function nuet_api.admin_students(purpose text, search text default '', plan_filter text default null,
  after_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  term text:=lower(btrim(search));
  at_time timestamptz:=statement_timestamp();
  result jsonb;
begin
  actor:=nuet_private.student_support_actor(purpose);
  if search is null or length(term)>120 or (plan_filter is not null and plan_filter not in ('free','premium')) then
    return nuet_private.failure('VALIDATION_ERROR');
  end if;
  with matched as materialized (
    select a.id, p.display_name as name, contact.email, a.status, plan.code as plan
    from nuet_private.accounts a
    join nuet_private.profiles p on p.account_id=a.id
    cross join lateral (select nuet_private.support_email(a.id) as email) contact
    cross join lateral nuet_private.current_plan(a.id,at_time) plan
    where a.status in ('active','suspended')
      and exists(select 1 from nuet_private.user_roles r where r.account_id=a.id and r.role='student' and r.revoked_at is null)
      and not exists(select 1 from nuet_private.user_roles r where r.account_id=a.id
        and r.role in ('editor','admin','owner') and r.revoked_at is null)
      and (after_id is null or a.id>after_id)
      and (term='' or strpos(lower(p.display_name),term)>0 or strpos(lower(contact.email),term)>0)
      and (plan_filter is null or plan.code=plan_filter)
    order by a.id limit 26
  ), page as (select * from matched order by id limit 25)
  select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(p) order by id) from page p),'[]'),
    'nextCursor',case when (select count(*) from matched)>25 then (select id from page order by id desc limit 1) end)
  into result;
  insert into nuet_private.audit_logs(actor_id,actor_kind,action,resource_kind,resource_id,reason,redacted_before_after)
    values(actor,'account','list_students','student_directory',actor,btrim(purpose),
      jsonb_build_object('plan_filter',plan_filter,'returned',jsonb_array_length(result->'items')));
  return nuet_private.success(result);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_get_student(target_account_id uuid,purpose text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  at_time timestamptz:=statement_timestamp();
  result jsonb;
begin
  actor:=nuet_private.student_support_actor(purpose);
  select jsonb_build_object('id',a.id,'name',p.display_name,'email',nuet_private.support_email(a.id),'status',a.status,
    'plan',(nuet_private.current_plan(a.id,at_time)).code,'joinedAt',a.created_at,
    'examDate',p.exam_date,'dailyGoal',p.daily_goal,'rawGoalCorrect',p.raw_goal_correct,'rawGoalTotal',p.raw_goal_total,
    'manualGrants',case when exists(select 1 from nuet_private.user_roles r
      where r.account_id=actor and r.role='owner' and r.revoked_at is null)
    then coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'validUntil',g.valid_until) order by g.valid_until,g.id)
      from nuet_private.entitlement_grants g where g.account_id=a.id and g.source_type='manual'
        and g.revoked_at is null and g.valid_from<=at_time and g.valid_until>at_time),'[]') else '[]'::jsonb end)
  into result
  from nuet_private.accounts a join nuet_private.profiles p on p.account_id=a.id
  where a.id=target_account_id and a.status in ('active','suspended')
    and exists(select 1 from nuet_private.user_roles r where r.account_id=a.id and r.role='student' and r.revoked_at is null)
    and not exists(select 1 from nuet_private.user_roles r where r.account_id=a.id
      and r.role in ('editor','admin','owner') and r.revoked_at is null);
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  with practice as (
    select count(*) checked,count(distinct question_id) questions,max(checked_at) last_at
    from nuet_private.question_attempts where account_id=target_account_id
  ), mocks as (
    select count(*) completed,max(finished_at) last_at from nuet_private.mock_attempts
    where account_id=target_account_id and status='completed'
  ), vocab as (
    select count(*) reviewed,count(*) filter (where last_context_correct and consecutive_due_successes>=2) mastered,
      max(last_review_at) last_at
    from (select distinct on (word_id) word_id,last_context_correct,consecutive_due_successes,last_review_at
      from nuet_private.vocabulary_progress where account_id=target_account_id order by word_id,semantic_epoch desc) latest
  ), stages as (
    select count(*) completed from nuet_private.stage_progress where account_id=target_account_id
  )
  select result || jsonb_build_object('progress',jsonb_build_object('questions',practice.questions,
    'checked',practice.checked,'stages',stages.completed,'mocks',mocks.completed,'words',vocab.reviewed,
    'mastered',vocab.mastered,'lastActivity',greatest(practice.last_at,mocks.last_at,vocab.last_at)))
    into result from practice,mocks,vocab,stages;
  insert into nuet_private.audit_logs(actor_id,actor_kind,action,resource_kind,resource_id,reason)
    values(actor,'account','view_student','account',target_account_id,btrim(purpose));
  return nuet_private.success(result);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_private.student_support_actor(text) owner to nuet_staff_owner;
alter function nuet_api.admin_students(text,text,text,uuid) owner to nuet_staff_owner;
alter function nuet_api.admin_get_student(uuid,text) owner to nuet_staff_owner;
revoke all on function nuet_private.student_support_actor(text),nuet_api.admin_students(text,text,text,uuid),
  nuet_api.admin_get_student(uuid,text) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_students(text,text,text,uuid),nuet_api.admin_get_student(uuid,text) to authenticated;
revoke create on schema nuet_api,nuet_private from nuet_staff_owner;

commit;
