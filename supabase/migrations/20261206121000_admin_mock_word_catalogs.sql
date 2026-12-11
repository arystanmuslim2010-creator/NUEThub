begin;
grant create on schema nuet_api to nuet_content_owner;

create function nuet_api.admin_media_catalog(collection text, after_id uuid default null,
  search_text text default null, status_filter text default null, access_filter text default null,
  topic_filter uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.content_actor();
  if collection is null or collection not in ('mock', 'word') or length(search_text) > 120
    or status_filter not in ('draft', 'published') or access_filter not in ('free', 'premium')
  then return nuet_private.failure('VALIDATION_ERROR'); end if;

  return nuet_private.success((
    with entries as (
      select p.id, p.status, p.change_revision, p.draft_version_id, v.title, v.access_tier, null::uuid as topic_id,
        v.version_no, jsonb_build_object('kind', p.kind, 'sections', detail.sections, 'seconds', detail.seconds,
          'questions', detail.questions, 'preview', p.status = 'published' and live.preview_enabled) as metadata
      from nuet_private.mock_papers p
      join nuet_private.mock_versions v on v.id = coalesce(p.draft_version_id, p.live_version_id)
      left join nuet_private.mock_versions live on live.id = p.live_version_id
      cross join lateral (
        select count(*) as sections, coalesce(sum(s.duration_seconds), 0) as seconds,
          (select count(*) from nuet_private.mock_questions q where q.mock_version_id = v.id) as questions
        from nuet_private.mock_sections s where s.mock_version_id = v.id
      ) detail
      where collection = 'mock' and p.status <> 'archived'
      union all
      select w.id, w.status, w.change_revision, w.draft_version_id, v.term, v.access_tier, v.topic_id, v.version_no,
        jsonb_build_object('definition', left(v.definition, 160), 'level', v.level, 'topic', t.title)
      from nuet_private.words w
      join nuet_private.word_versions v on v.id = coalesce(w.draft_version_id, w.live_version_id)
      left join nuet_private.topics t on t.id = v.topic_id
      where collection = 'word' and w.status <> 'archived'
    ), filtered as (
      select * from entries where (status_filter is null or status = status_filter)
        and (access_filter is null or access_tier = access_filter)
        and (topic_filter is null or topic_id = topic_filter)
        and (nullif(btrim(search_text), '') is null
          or strpos(lower(concat_ws(' ', title, metadata->>'topic', metadata->>'definition')), lower(btrim(search_text))) > 0)
    ), page as (
      select * from filtered where after_id is null or id > after_id order by id limit 51
    ), shown as (
      select * from page order by id limit 50
    )
    select jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(shown) order by id) from shown), '[]'::jsonb),
      'total', (select count(*) from filtered),
      'next_cursor', case when (select count(*) from page) > 50 then (select id from shown order by id desc limit 1) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.admin_media_catalog(text,uuid,text,text,text,uuid) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_media_catalog(text,uuid,text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_media_catalog(text,uuid,text,text,text,uuid) to authenticated;
commit;
