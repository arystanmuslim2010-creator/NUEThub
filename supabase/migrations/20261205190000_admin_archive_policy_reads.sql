begin;

grant create on schema nuet_api to nuet_content_owner;
grant select (id, code, version, active_from, active_to) on nuet_private.plan_versions to nuet_content_owner;
grant select (plan_version_id, feature_code, enabled, limit_kind, max_units, unit_type, config)
  on nuet_private.plan_features to nuet_content_owner;
create policy staff_policy_versions on nuet_private.plan_versions for select to nuet_content_owner
  using ((select nuet_private.has_content_role(true)));
create policy staff_policy_features on nuet_private.plan_features for select to nuet_content_owner
  using ((select nuet_private.has_content_role(true)));

grant select (id, actor_id, action, resource_kind, resource_id, occurred_at)
  on nuet_private.audit_logs to nuet_content_owner;
create policy staff_content_history on nuet_private.audit_logs for select to nuet_content_owner
  using (resource_kind in ('question','stage','path','mock','word') and
    (select nuet_private.has_content_role(true) and nuet_private.recent_auth(true)));

create function nuet_api.admin_content_activity() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform nuet_private.content_actor(false,true);
  return nuet_private.success(coalesce((
    select jsonb_agg(to_jsonb(item) order by occurred_at desc,id) from (
      select id,actor_id,action,resource_kind,resource_id,occurred_at
      from nuet_private.audit_logs where resource_kind in ('question','stage','path','mock','word')
      order by occurred_at desc,id limit 20
    ) item
  ),'[]'::jsonb));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_access_policy() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform nuet_private.content_actor(false,true);
  return nuet_private.success(coalesce((
    select jsonb_agg(jsonb_build_object('plan',p.code,'version',p.version,'features',(
      select jsonb_agg(jsonb_build_object('feature',f.feature_code,'enabled',f.enabled,
        'cadence',f.limit_kind,'maximum',f.max_units,'unit',f.unit_type,
        'minutes',case when f.feature_code='vocab' then f.config->'minutes' end,
        'items',case when f.feature_code in ('vocab','adaptive_path') then f.config->'maxItems' end)
        order by f.feature_code)
      from nuet_private.plan_features f where f.plan_version_id=p.id))
      order by p.code)
    from (select distinct on (code) id,code,version from nuet_private.plan_versions
      where active_from <= statement_timestamp() and (active_to is null or active_to > statement_timestamp())
      order by code,version desc) p
  ),'[]'::jsonb));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_catalog_archive(collection text, search text default '', after_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare title_pattern text; entries jsonb;
begin
  perform nuet_private.content_actor(false);
  if collection is null or collection not in ('path','mocks','vocab') or search is null or length(search)>100 then
    raise exception using errcode='NX001',message='VALIDATION_ERROR';
  end if;
  title_pattern := '%' || replace(replace(replace(search,'!','!!'),'%','!%'),'_','!_') || '%';
  select coalesce(jsonb_agg(to_jsonb(row) order by id),'[]') into entries from (
    (select s.id,v.title,s.change_revision,s.updated_at from nuet_private.stages s
     join nuet_private.stage_versions v on v.id=coalesce(s.live_version_id,s.draft_version_id)
     where collection='path' and s.status='archived' and (after_id is null or s.id>after_id)
       and v.title ilike title_pattern escape '!' order by s.id limit 26)
    union all
    (select p.id,v.title,p.change_revision,p.updated_at from nuet_private.mock_papers p
     join nuet_private.mock_versions v on v.id=coalesce(p.live_version_id,p.draft_version_id)
     where collection='mocks' and p.status='archived' and (after_id is null or p.id>after_id)
       and v.title ilike title_pattern escape '!' order by p.id limit 26)
    union all
    (select w.id,v.term,w.change_revision,w.updated_at from nuet_private.words w
     join nuet_private.word_versions v on v.id=coalesce(w.live_version_id,w.draft_version_id)
     where collection='vocab' and w.status='archived' and (after_id is null or w.id>after_id)
       and v.term ilike title_pattern escape '!' order by w.id limit 26)
    order by id limit 26
  ) row;
  return nuet_private.success(entries);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.admin_access_policy() owner to nuet_content_owner;
alter function nuet_api.admin_content_activity() owner to nuet_content_owner;
alter function nuet_api.admin_catalog_archive(text,text,uuid) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_access_policy(),nuet_api.admin_content_activity(),nuet_api.admin_catalog_archive(text,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_access_policy(),nuet_api.admin_content_activity(),nuet_api.admin_catalog_archive(text,text,uuid)
  to authenticated;

commit;
