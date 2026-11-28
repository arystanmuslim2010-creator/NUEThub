begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nuet-question-assets', 'nuet-question-assets', false, 5242880, array['image/png']);

alter table nuet_private.assets add check (w <= 4096 and h <= 4096);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nuet_media_owner') then
    create role nuet_media_owner nologin noinherit;
  elsif exists (select 1 from pg_roles where rolname = 'nuet_media_owner'
    and (rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)) then
    raise exception 'NUET media role has unexpected attributes';
  end if;
end
$$;
grant nuet_media_owner to postgres;
grant usage on schema nuet_private to nuet_media_owner;
grant usage, create on schema nuet_api to nuet_media_owner, nuet_content_owner;
alter default privileges for role nuet_media_owner revoke execute on functions from public;
grant execute on function nuet_private.success(jsonb,uuid), nuet_private.failure(text,uuid,jsonb) to nuet_media_owner;

create table nuet_private.asset_upload_requests (
  account_id uuid not null references nuet_private.accounts(id) on delete restrict,
  request_id uuid not null,
  asset_id uuid not null references nuet_private.assets(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  primary key (account_id, request_id)
);
create index asset_upload_requests_rate_idx on nuet_private.asset_upload_requests (account_id, created_at);
alter table nuet_private.asset_upload_requests enable row level security;

create policy media_active_accounts on nuet_private.accounts for select to nuet_media_owner using (status = 'active');
create policy media_editor_roles on nuet_private.user_roles for select to nuet_media_owner
  using (role in ('editor', 'admin', 'owner') and revoked_at is null);
create policy media_assets on nuet_private.assets to nuet_media_owner using (true) with check (true);
create policy media_requests on nuet_private.asset_upload_requests to nuet_media_owner using (true) with check (true);
grant select (id, status) on nuet_private.accounts to nuet_media_owner;
grant select (account_id, role, revoked_at) on nuet_private.user_roles to nuet_media_owner;
grant select, insert on nuet_private.assets, nuet_private.asset_upload_requests to nuet_media_owner;
grant update (state, updated_at) on nuet_private.assets to nuet_media_owner;

create function nuet_api.admin_media_access() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return nuet_private.success(jsonb_build_object('account_id', nuet_private.content_actor()));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_asset_location(asset_id uuid, revision_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  location text;
begin
  actor := nuet_private.content_actor();
  select a.storage_key into location from nuet_private.assets a
  where a.id = $1 and a.state = 'ready' and (
    ($2 is null and a.uploader_id = actor)
    or ($2 is not null and exists (
      select 1 from nuet_private.question_assets link
      join nuet_private.question_versions v on v.id = link.revision_id
      join nuet_private.questions q on q.id = v.question_id
      where link.asset_id = $1 and link.revision_id = $2 and q.status <> 'withdrawn'
    ))
  );
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object('storage_key', location));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.question_asset_store(actor uuid, request_id uuid, digest_hex text,
  width integer, height integer, byte_count integer, stored boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  asset nuet_private.assets%rowtype;
  identity uuid := gen_random_uuid();
  digest bytea;
begin
  if actor is null or request_id is null or digest_hex is null or digest_hex !~ '^[0-9a-f]{64}$'
    or width is null or width not between 1 and 4096 or height is null or height not between 1 and 4096
    or byte_count is null or byte_count not between 1 and 5242880 or stored is null
  then return nuet_private.failure('VALIDATION_ERROR', request_id); end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('nuet:owner-role-changes', 0));
  if not exists (select 1 from nuet_private.accounts a where a.id = actor and a.status = 'active')
    or not exists (select 1 from nuet_private.user_roles r where r.account_id = actor
      and r.revoked_at is null and r.role in ('editor', 'admin', 'owner'))
  then return nuet_private.failure('PERMISSION_DENIED', request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:asset-upload:' || actor::text, 0));
  digest := decode(digest_hex, 'hex');
  select a.* into asset from nuet_private.asset_upload_requests upload
    join nuet_private.assets a on a.id = upload.asset_id
    where upload.account_id = actor and upload.request_id = question_asset_store.request_id;
  if found then
    if (asset.content_sha256, asset.w, asset.h, asset.byte_size) is distinct from (digest, width, height, byte_count) then
      return nuet_private.failure('IDEMPOTENCY_CONFLICT', request_id);
    end if;
  elsif stored then
    return nuet_private.failure('NOT_FOUND', request_id);
  else
    if (select count(*) from nuet_private.asset_upload_requests r
        where r.account_id = actor and r.created_at > clock_timestamp() - interval '1 hour') >= 30 then
      return nuet_private.failure('TOO_MANY_REQUESTS', request_id);
    end if;
    insert into nuet_private.assets (id, storage_key, content_sha256, content_type, byte_size, w, h, uploader_id)
      values (identity, actor::text || '/' || identity::text, digest, 'image/png', byte_count, width, height, actor)
      on conflict (uploader_id, content_sha256) do nothing returning * into asset;
    if not found then
      select * into strict asset from nuet_private.assets where uploader_id = actor and content_sha256 = digest;
    end if;
    insert into nuet_private.asset_upload_requests (account_id, request_id, asset_id) values (actor, request_id, asset.id);
  end if;
  if asset.state = 'blocked' then return nuet_private.failure('NOT_FOUND', request_id); end if;
  if stored and asset.state = 'pending' then
    update nuet_private.assets set state = 'ready', updated_at = clock_timestamp()
      where id = asset.id returning * into asset;
  end if;
  return nuet_private.success(jsonb_build_object('id', asset.id, 'storage_key', asset.storage_key,
    'width', asset.w, 'height', asset.h, 'state', asset.state), request_id);
exception when check_violation then return nuet_private.failure('VALIDATION_ERROR', request_id);
end
$$;

alter function nuet_api.admin_media_access() owner to nuet_content_owner;
alter function nuet_api.admin_asset_location(uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.question_asset_store(uuid,uuid,text,integer,integer,integer,boolean) owner to nuet_media_owner;
revoke all on function nuet_api.admin_media_access(), nuet_api.admin_asset_location(uuid,uuid),
  nuet_api.question_asset_store(uuid,uuid,text,integer,integer,integer,boolean) from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_media_access(), nuet_api.admin_asset_location(uuid,uuid) to authenticated;
grant execute on function nuet_api.question_asset_store(uuid,uuid,text,integer,integer,integer,boolean) to service_role;
revoke create on schema nuet_api from nuet_media_owner, nuet_content_owner;

commit;
