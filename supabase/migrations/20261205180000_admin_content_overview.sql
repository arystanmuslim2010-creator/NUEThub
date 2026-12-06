begin;

grant create on schema nuet_api to nuet_content_owner;

create function nuet_api.admin_content_overview() returns jsonb
language plpgsql security definer set search_path='' as $$
declare published jsonb; drafts jsonb; draft_total bigint; open_reports bigint;
begin
  perform nuet_private.content_actor(false);
  select jsonb_build_object(
    'bank',(select count(*) from nuet_private.questions where owner_kind='bank' and status='published'),
    'path',(select count(*) from nuet_private.stages where status='published'),
    'mocks',(select count(*) from nuet_private.mock_papers where status='published'),
    'vocab',(select count(*) from nuet_private.words where status='published')
  ) into published;

  select (select count(*) from nuet_private.questions where owner_kind='bank' and draft_revision_id is not null and status not in ('archived','withdrawn'))
    + (select count(*) from nuet_private.stages where draft_version_id is not null and status <> 'archived')
    + (select count(*) from nuet_private.mock_papers where draft_version_id is not null and status <> 'archived')
    + (select count(*) from nuet_private.words where draft_version_id is not null and status <> 'archived')
    into draft_total;

  select coalesce(jsonb_agg(to_jsonb(queue) order by updated_at desc,id),'[]') into drafts
  from (
    (select id, 'bank' as collection, 'Question #'||bank_number as title, updated_at, null::uuid as parent_id
     from nuet_private.questions where owner_kind='bank' and draft_revision_id is not null and status not in ('archived','withdrawn')
     order by updated_at desc,id limit 16)
    union all
    (select s.id,'path',v.title,s.updated_at,s.path_id from nuet_private.stages s
     join nuet_private.stage_versions v on v.id=s.draft_version_id
     where s.status <> 'archived' order by s.updated_at desc,s.id limit 16)
    union all
    (select p.id,'mocks',v.title,p.updated_at,null::uuid from nuet_private.mock_papers p
     join nuet_private.mock_versions v on v.id=p.draft_version_id
     where p.status <> 'archived' order by p.updated_at desc,p.id limit 16)
    union all
    (select w.id,'vocab',v.term,w.updated_at,null::uuid from nuet_private.words w
     join nuet_private.word_versions v on v.id=w.draft_version_id
     where w.status <> 'archived' order by w.updated_at desc,w.id limit 16)
    order by updated_at desc,id limit 16
  ) queue;

  if nuet_private.has_content_role(true) and nuet_private.recent_auth(true) then
    perform nuet_private.content_actor(false,true);
    select count(*) into open_reports from nuet_private.question_reports where status='open';
  end if;
  return nuet_private.success(jsonb_build_object('published',published,'drafts',drafts,
    'draft_total',draft_total,'open_reports',open_reports));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.admin_content_overview() owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_content_overview() from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_content_overview() to authenticated;

commit;
