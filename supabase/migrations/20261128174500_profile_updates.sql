begin;

grant create on schema nuet_api to nuet_rpc_owner;

create function nuet_private.request_replay(actor uuid, scope text, request uuid, payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare saved nuet_private.idempotency_records%rowtype;
begin
  if request is null or payload is null then
    raise exception using errcode = 'NX001', message = 'VALIDATION_ERROR';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || scope || ':' || request::text, 0));
  select * into saved from nuet_private.idempotency_records
  where account_id = actor and namespace = scope and request_id = request;
  if not found then return null; end if;
  if saved.payload_hash <> sha256(convert_to(payload::text, 'UTF8')) then
    raise exception using errcode = 'NX001', message = 'IDEMPOTENCY_CONFLICT';
  end if;
  return saved.result;
end
$$;

create function nuet_private.save_request(actor uuid, scope text, request uuid, payload jsonb, response jsonb) returns void
language sql set search_path = '' as $$
  insert into nuet_private.idempotency_records (account_id, namespace, request_id, payload_hash, result)
  values (actor, scope, request, sha256(convert_to(payload::text, 'UTF8')), response)
$$;

create function nuet_api.update_profile(patch jsonb, expected_revision bigint, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  saved nuet_private.profiles;
  candidate nuet_private.profiles;
  payload jsonb := jsonb_build_object('patch', patch, 'expected_revision', expected_revision);
  snapshot jsonb;
begin
  actor := nuet_private.active_actor();
  if patch is null or jsonb_typeof(patch) <> 'object' or patch = '{}'::jsonb
    or expected_revision is null or expected_revision < 1 then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  if exists (
    select 1 from jsonb_each(patch) as entry(key, value)
    where not case
      when entry.key in ('display_name', 'locale', 'timezone') then jsonb_typeof(entry.value) = 'string'
      when entry.key in ('raw_goal_correct', 'raw_goal_total') then jsonb_typeof(entry.value) in ('number', 'null')
      when entry.key = 'daily_goal' then jsonb_typeof(entry.value) = 'number'
      when entry.key = 'exam_date' then jsonb_typeof(entry.value) in ('string', 'null')
      when entry.key = 'dark_theme' then jsonb_typeof(entry.value) = 'boolean'
      else false
    end
  ) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  snapshot := nuet_private.request_replay(actor, 'update_profile', request_id, payload);
  if snapshot is not null then
    -- The user may have changed other fields since the original write.
    return nuet_private.success(nuet_private.account_snapshot(actor), request_id);
  end if;
  select * into strict saved from nuet_private.profiles where account_id = actor for update;
  if saved.revision <> expected_revision then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', saved.revision));
  end if;
  candidate := jsonb_populate_record(saved, patch);
  candidate.display_name := btrim(candidate.display_name);
  if candidate.locale !~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$' or not exists (
    select 1 from pg_timezone_names z where z.name = candidate.timezone
  ) then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  update nuet_private.profiles set
    display_name = candidate.display_name, exam_date = candidate.exam_date, daily_goal = candidate.daily_goal,
    raw_goal_correct = candidate.raw_goal_correct, raw_goal_total = candidate.raw_goal_total,
    locale = candidate.locale, timezone = candidate.timezone, dark_theme = candidate.dark_theme,
    updated_at = clock_timestamp(), revision = saved.revision + 1
  where account_id = actor;
  snapshot := nuet_private.account_snapshot(actor);
  perform nuet_private.save_request(actor, 'update_profile', request_id, payload, '{"updated":true}');
  return nuet_private.success(snapshot, request_id);
exception
  when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range
    or invalid_datetime_format or datetime_field_overflow then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

alter function nuet_api.update_profile(jsonb,bigint,uuid) owner to nuet_rpc_owner;
revoke all on function nuet_private.request_replay(uuid,text,uuid,jsonb),
  nuet_private.save_request(uuid,text,uuid,jsonb,jsonb),
  nuet_api.update_profile(jsonb,bigint,uuid) from public, anon, authenticated, service_role;
grant execute on function nuet_private.request_replay(uuid,text,uuid,jsonb),
  nuet_private.save_request(uuid,text,uuid,jsonb,jsonb) to nuet_rpc_owner;
grant execute on function nuet_api.update_profile(jsonb,bigint,uuid) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
