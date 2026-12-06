begin;

grant create on schema nuet_api to nuet_content_owner;
grant insert (code, version, active_from, published_by), update (active_to)
  on nuet_private.plan_versions to nuet_content_owner;
grant select (eligibility_scope, quota_group), insert on nuet_private.plan_features to nuet_content_owner;

create policy owner_write_plan_version on nuet_private.plan_versions for update to nuet_content_owner
  using (code='free' and (select nuet_private.has_content_role(true) and nuet_private.recent_auth(true)))
  with check (code='free' and (select nuet_private.has_content_role(true) and nuet_private.recent_auth(true)));
create policy owner_insert_plan_version on nuet_private.plan_versions for insert to nuet_content_owner
  with check (code='free' and published_by=(select auth.uid()) and
    (select nuet_private.has_content_role(true) and nuet_private.recent_auth(true)));
create policy owner_insert_plan_features on nuet_private.plan_features for insert to nuet_content_owner
  with check (exists (select 1 from nuet_private.plan_versions p
    where p.id=plan_version_id and p.code='free' and p.active_to is null and
      (select nuet_private.has_content_role(true) and nuet_private.recent_auth(true))));

create function nuet_api.admin_publish_free_policy(expected_version integer, allowances jsonb, reason text, request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  previous_id uuid;
  previous_version integer;
  next_id uuid;
  effective_at timestamptz;
  limits constant text[] := array['bank','adaptiveSessions','adaptiveItems','vocabSessions','mockAttempts'];
  setting text;
  before_values jsonb;
  payload jsonb := jsonb_build_array(expected_version,allowances,btrim(reason));
  reply jsonb;
begin
  actor := nuet_private.content_actor(true,true);
  if not exists (select 1 from nuet_private.user_roles r where r.account_id=actor and r.role='owner' and r.revoked_at is null) then
    return nuet_private.failure('PERMISSION_DENIED',request_id);
  end if;
  if expected_version is null or reason is null or length(btrim(reason)) not between 6 and 500
    or jsonb_typeof(allowances) is distinct from 'object' or not (allowances ?& limits)
    or allowances - limits <> '{}'::jsonb then
    return nuet_private.failure('VALIDATION_ERROR',request_id);
  end if;
  foreach setting in array limits loop
    if jsonb_typeof(allowances->setting) is distinct from 'number' or (allowances->>setting) !~ '^[0-9]{1,3}$' then
      return nuet_private.failure('VALIDATION_ERROR',request_id);
    end if;
  end loop;
  if (allowances->>'bank')::integer not between 1 and 200
    or (allowances->>'adaptiveSessions')::integer not between 0 and 20
    or (allowances->>'adaptiveItems')::integer not between 1 and 50
    or (allowances->>'adaptiveSessions')::integer > 0 and (allowances->>'adaptiveItems')::integer > (allowances->>'bank')::integer
    or (allowances->>'vocabSessions')::integer not between 0 and 20
    or (allowances->>'mockAttempts')::integer not between 0 and 10 then
    return nuet_private.failure('VALIDATION_ERROR',request_id);
  end if;
  reply := nuet_private.request_replay(actor,'publish_free_policy',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:publish-free-policy',0));
  select p.id,p.version into previous_id,previous_version from nuet_private.plan_versions p
    where p.code='free' and p.active_to is null and p.active_from<=statement_timestamp();
  if not found or previous_version is distinct from expected_version then
    return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('version',previous_version));
  end if;
  select jsonb_object_agg(name,value) into before_values from (
    select case f.feature_code when 'bank' then 'bank' when 'adaptive_path' then 'adaptiveSessions'
      when 'vocab' then 'vocabSessions' when 'mock' then 'mockAttempts' end as name, to_jsonb(f.max_units) as value
    from nuet_private.plan_features f where f.plan_version_id=previous_id and f.feature_code in ('bank','adaptive_path','vocab','mock')
    union all select 'adaptiveItems', f.config->'maxItems' from nuet_private.plan_features f
      where f.plan_version_id=previous_id and f.feature_code='adaptive_path'
  ) previous;
  if before_values=allowances then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  effective_at := clock_timestamp();
  update nuet_private.plan_versions set active_to=effective_at where id=previous_id;
  insert into nuet_private.plan_versions(code,version,active_from,published_by)
    values ('free',previous_version+1,effective_at,actor) returning id into next_id;
  insert into nuet_private.plan_features(plan_version_id,feature_code,enabled,eligibility_scope,limit_kind,max_units,quota_group,unit_type,config)
    select next_id,f.feature_code,f.enabled,f.eligibility_scope,f.limit_kind,
      case f.feature_code when 'bank' then (allowances->>'bank')::integer
        when 'adaptive_path' then (allowances->>'adaptiveSessions')::integer
        when 'mock' then (allowances->>'mockAttempts')::integer
        when 'vocab' then (allowances->>'vocabSessions')::integer else f.max_units end,
      f.quota_group,f.unit_type,
      case when f.feature_code='adaptive_path' then jsonb_set(f.config,'{maxItems}',allowances->'adaptiveItems') else f.config end
    from nuet_private.plan_features f where f.plan_version_id=previous_id;
  reply := jsonb_build_object('version',previous_version+1,'effective_at',effective_at);
  perform nuet_private.content_audit(actor,'policy.free_publish','access_policy',next_id,request_id,
    reply || jsonb_build_object('before',before_values,'after',allowances),btrim(reason));
  perform nuet_private.save_request(actor,'publish_free_policy',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

alter function nuet_api.admin_publish_free_policy(integer,jsonb,text,uuid) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_publish_free_policy(integer,jsonb,text,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_publish_free_policy(integer,jsonb,text,uuid) to authenticated;

commit;
