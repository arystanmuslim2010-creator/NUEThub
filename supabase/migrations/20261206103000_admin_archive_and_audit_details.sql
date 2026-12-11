begin;

grant create on schema nuet_api to nuet_content_owner;
grant select (reason,redacted_before_after) on nuet_private.audit_logs to nuet_content_owner;

create policy staff_policy_history on nuet_private.audit_logs for select to nuet_content_owner
  using (resource_kind='access_policy' and (select nuet_private.has_content_role(true) and nuet_private.recent_auth(true)));

create function nuet_api.admin_editorial_audit_page(category text default null, before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cursor_date timestamptz;
begin
  perform nuet_private.content_actor(false,true);
  if category is not null and category not in ('question','stage','path','mock','word','access_policy') then
    return nuet_private.failure('VALIDATION_ERROR');
  end if;
  if before_id is not null then
    select a.occurred_at into cursor_date from nuet_private.audit_logs a where a.id=before_id;
    if not found then return nuet_private.failure('NOT_FOUND'); end if;
  end if;
  return nuet_private.success(coalesce((
    select jsonb_agg(to_jsonb(page) order by occurred_at desc,id desc) from (
      select a.id,a.actor_id,a.action,a.resource_kind,a.resource_id,a.occurred_at,
        case when a.action in ('policy.free_publish','archive.restore','archive.discard','mock.archive','vocab.word_archive',
          'question.archive','question.restore') then a.reason end as reason,
        case when a.action='policy.free_publish' then a.redacted_before_after->>'version'
          else a.redacted_before_after->>'revision' end as version,
        case when a.action='policy.free_publish' then a.redacted_before_after->'before' end as before_values,
        case when a.action='policy.free_publish' then a.redacted_before_after->'after' end as after_values
      from nuet_private.audit_logs a
      where a.resource_kind in ('question','stage','path','mock','word','access_policy')
        and (category is null or a.resource_kind=category)
        and (before_id is null or (a.occurred_at,a.id)<(cursor_date,before_id))
      order by a.occurred_at desc,a.id desc limit 21
    ) page
  ),'[]'::jsonb));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create or replace function nuet_api.admin_catalog_archive(collection text, search text default '', after_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare title_pattern text; entries jsonb;
begin
  perform nuet_private.content_actor(false);
  if collection is null or collection not in ('path','mocks','vocab') or search is null or length(search)>100 then
    raise exception using errcode='NX001',message='VALIDATION_ERROR';
  end if;
  title_pattern := '%' || replace(replace(replace(search,'!','!!'),'%','!%'),'_','!_') || '%';
  select coalesce(jsonb_agg(to_jsonb(page) order by id),'[]') into entries from (
    select item.*, event.reason, event.actor_id from (
      select s.id,v.title,s.change_revision,s.updated_at,v.version_no,s.path_id,s.status,'stage' as kind
      from nuet_private.stages s join nuet_private.stage_versions v on v.id=s.live_version_id
      where collection='path' and s.status in ('archived','draft')
      union all
      select p.id,v.title,p.change_revision,p.updated_at,v.version_no,null,p.status,'mock'
      from nuet_private.mock_papers p join nuet_private.mock_versions v on v.id=p.live_version_id
      where collection='mocks' and p.status in ('archived','draft')
      union all
      select w.id,v.term,w.change_revision,w.updated_at,v.version_no,null,w.status,'word'
      from nuet_private.words w join nuet_private.word_versions v on v.id=w.live_version_id
      where collection='vocab' and w.status in ('archived','draft')
    ) item
    left join lateral (
      select a.action,a.reason,a.actor_id from nuet_private.audit_logs a
      where a.resource_kind=item.kind and a.resource_id=item.id
        and a.action in ('mock.archive','vocab.word_archive','archive.restore','archive.discard')
      order by a.occurred_at desc,a.id desc limit 1
    ) event on true
    where (item.status='archived' or event.action='archive.restore')
      and (after_id is null or item.id>after_id)
      and (item.title ilike title_pattern escape '!' or event.reason ilike title_pattern escape '!')
    order by item.id limit 26
  ) page;
  return nuet_private.success(entries);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.admin_editorial_audit_page(text,uuid) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_editorial_audit_page(text,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_editorial_audit_page(text,uuid) to authenticated;

commit;
