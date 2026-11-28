begin;

grant create on schema nuet_api to nuet_rpc_owner, nuet_content_owner;

create policy learner_linked_assets on nuet_private.question_assets for select to nuet_rpc_owner using (
  exists (select 1 from nuet_private.practice_session_items i where i.question_revision_id = revision_id
    and i.account_id = (select auth.uid()))
);
create policy learner_pinned_assets on nuet_private.assets for select to nuet_rpc_owner using (
  state = 'ready' and exists (select 1 from nuet_private.question_assets a where a.asset_id = id)
);
grant select on nuet_private.question_assets to nuet_rpc_owner;
grant select (id, storage_key, state) on nuet_private.assets to nuet_rpc_owner;

create function nuet_api.practice_asset_location(asset_id uuid, session_id uuid, item_id uuid, purpose text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  location text;
begin
  actor := nuet_private.active_actor();
  if purpose is null or purpose not in ('prompt','option','explanation') then
    return nuet_private.failure('VALIDATION_ERROR');
  end if;
  select stored.storage_key into location
  from nuet_private.practice_sessions s
  join nuet_private.practice_session_items i on i.id = $3 and i.session_id = s.id and i.account_id = actor
  join nuet_private.question_assets link on link.asset_id = $1 and link.revision_id = i.question_revision_id and link.purpose = $4
  join nuet_private.assets stored on stored.id = link.asset_id and stored.state = 'ready'
  join nuet_private.questions q on q.id = i.question_id and q.status <> 'withdrawn'
  where s.id = $2 and s.account_id = actor
    and (exists (select 1 from nuet_private.question_attempts a where a.session_item_id = i.id)
      or ($4 <> 'explanation' and s.status = 'open' and nuet_private.active_lease(s.lease_id, 'practice', s.id)));
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object('storage_key', location));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create table nuet_private.question_reports (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  question_id uuid not null,
  revision_id uuid not null,
  session_item_id uuid not null references nuet_private.practice_session_items(id) on delete restrict,
  reason_code text not null check (reason_code in ('incorrect_key','unclear','typo','media','other')),
  detail text not null check (length(detail) <= 1000),
  status text not null default 'open' check (status in ('open','investigating','resolved','rejected')),
  revision bigint not null default 1 check (revision >= 1),
  request_id uuid not null,
  resolved_by uuid references nuet_private.accounts(id) on delete restrict,
  resolution_note text check (length(resolution_note) <= 500),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  resolved_at timestamptz,
  foreign key (question_id, revision_id) references nuet_private.question_versions(question_id, id) on delete restrict,
  unique (account_id, request_id),
  unique (account_id, session_item_id, reason_code),
  check ((status in ('resolved','rejected')) = (resolved_at is not null and resolved_by is not null))
);
create index reports_staff_cursor_idx on nuet_private.question_reports (status, created_at desc, id desc);
create index reports_account_rate_idx on nuet_private.question_reports (account_id, created_at desc);
alter table nuet_private.question_reports enable row level security;
create policy learner_own_reports on nuet_private.question_reports to nuet_rpc_owner
  using (account_id = (select auth.uid())) with check (account_id = (select auth.uid()));
create policy publisher_reports on nuet_private.question_reports to nuet_content_owner
  using ((select nuet_private.has_content_role(true))) with check ((select nuet_private.has_content_role(true)));
grant select, insert on nuet_private.question_reports to nuet_rpc_owner;
grant select on nuet_private.question_reports to nuet_content_owner;
grant update (status, revision, resolved_by, resolution_note, updated_at, resolved_at)
  on nuet_private.question_reports to nuet_content_owner;

create function nuet_api.report_question(item_id uuid, revision_id uuid, reason_code text, detail text, request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(item_id, revision_id, reason_code, detail);
  reply jsonb;
  pinned nuet_private.practice_session_items%rowtype;
  report nuet_private.question_reports%rowtype;
begin
  actor := nuet_private.active_actor();
  if item_id is null or revision_id is null or reason_code is null or reason_code not in (
    'incorrect_key','unclear','typo','media','other') or detail is null or length(detail) > 1000
    or detail ~ '<[!?]' or (reason_code = 'other' and btrim(detail) = '')
  then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  reply := nuet_private.request_replay(actor, 'question_report', request_id, payload);
  if reply is not null then
    select * into report from nuet_private.question_reports where id = (reply->>'id')::uuid and account_id = actor;
  else
    select i.* into pinned from nuet_private.practice_session_items i
    join nuet_private.practice_sessions s on s.id = i.session_id and s.account_id = actor
    where i.id = item_id and i.account_id = actor and i.question_revision_id = revision_id and (
      exists (select 1 from nuet_private.question_attempts a where a.session_item_id = i.id)
      or (s.status = 'open' and nuet_private.active_lease(s.lease_id, 'practice', s.id))
    );
    if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
    perform pg_advisory_xact_lock(hashtextextended('nuet:reports:' || actor::text, 0));
    select * into report from nuet_private.question_reports r
      where r.account_id = actor and r.session_item_id = item_id and r.reason_code = $3;
    if not found then
      if (select count(*) from nuet_private.question_reports r where r.account_id = actor
        and r.created_at > clock_timestamp() - interval '1 hour') >= 5
      then return nuet_private.failure('TOO_MANY_REQUESTS', request_id); end if;
      insert into nuet_private.question_reports (account_id, question_id, revision_id, session_item_id, reason_code, detail, request_id)
        values (actor, pinned.question_id, pinned.question_revision_id, item_id, reason_code, btrim(detail), request_id)
        returning * into report;
    end if;
    perform nuet_private.save_request(actor, 'question_report', request_id, payload, jsonb_build_object('id', report.id));
  end if;
  return nuet_private.success(jsonb_build_object('id', report.id, 'status', report.status), request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

create function nuet_api.admin_reports(status_filter text default 'open', before_time timestamptz default null,
  before_id uuid default null, page_size integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.content_actor(false, true);
  if (status_filter is not null and status_filter not in ('open','investigating','resolved','rejected')) or
    (before_time is null) <> (before_id is null) or page_size is null or page_size not between 1 and 100
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with candidates as (
      select r.id, r.question_id, r.revision_id, r.reason_code, r.detail, r.status, r.revision,
        r.created_at, r.resolved_at, r.resolution_note
      from nuet_private.question_reports r where (status_filter is null or r.status = status_filter)
        and (before_id is null or (r.created_at, r.id) < (before_time, before_id))
      order by r.created_at desc, r.id desc limit page_size + 1
    ), shown as (select * from candidates order by created_at desc, id desc limit page_size)
    select jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(shown) order by created_at desc, id desc) from shown), '[]'),
      'next_cursor', case when (select count(*) from candidates) > page_size then (
        select jsonb_build_object('id', id, 'created_at', created_at) from shown order by created_at, id limit 1
      ) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_report_resolve(report_id uuid, new_status text, reason text,
  expected_revision bigint, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  payload jsonb := jsonb_build_array(report_id, new_status, reason, expected_revision);
  report nuet_private.question_reports%rowtype;
  previous text;
  reply jsonb;
  now_at timestamptz;
begin
  actor := nuet_private.content_actor(true, true);
  if report_id is null or new_status is null or new_status not in ('investigating','resolved','rejected')
    or reason is null or length(btrim(reason)) not between 6 and 500
  then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  reply := nuet_private.request_replay(actor, 'moderate_report', request_id, payload);
  if reply is not null then return nuet_private.success(reply, request_id); end if;
  select * into report from nuet_private.question_reports where id = report_id for update;
  if not found then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if report.revision is distinct from expected_revision then
    return nuet_private.failure('REVISION_CONFLICT', request_id, jsonb_build_object('revision', report.revision));
  end if;
  if report.status in ('resolved','rejected') or report.status = new_status then
    return nuet_private.failure('VALIDATION_ERROR', request_id);
  end if;
  previous := report.status;
  now_at := clock_timestamp();
  update nuet_private.question_reports set status = new_status, revision = revision + 1, updated_at = now_at,
    resolved_at = case when new_status in ('resolved','rejected') then now_at end,
    resolved_by = case when new_status in ('resolved','rejected') then actor end, resolution_note = btrim(reason)
    where id = report_id returning * into report;
  reply := jsonb_build_object('id', report.id, 'status', report.status, 'revision', report.revision);
  perform nuet_private.content_audit(actor, 'question.report_status', 'question_report', report.id, request_id,
    jsonb_build_object('prior_status', previous, 'status', report.status, 'revision', report.revision), btrim(reason));
  perform nuet_private.save_request(actor, 'moderate_report', request_id, payload, reply);
  return nuet_private.success(reply, request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm, request_id);
end
$$;

alter function nuet_api.practice_asset_location(uuid,uuid,uuid,text) owner to nuet_rpc_owner;
alter function nuet_api.report_question(uuid,uuid,text,text,uuid) owner to nuet_rpc_owner;
alter function nuet_api.admin_reports(text,timestamptz,uuid,integer) owner to nuet_content_owner;
alter function nuet_api.admin_report_resolve(uuid,text,text,bigint,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.practice_asset_location(uuid,uuid,uuid,text),
  nuet_api.report_question(uuid,uuid,text,text,uuid), nuet_api.admin_reports(text,timestamptz,uuid,integer),
  nuet_api.admin_report_resolve(uuid,text,text,bigint,uuid) from public, anon, authenticated, service_role;
grant execute on function nuet_api.practice_asset_location(uuid,uuid,uuid,text),
  nuet_api.report_question(uuid,uuid,text,text,uuid), nuet_api.admin_reports(text,timestamptz,uuid,integer),
  nuet_api.admin_report_resolve(uuid,text,text,bigint,uuid) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner, nuet_content_owner;

commit;
