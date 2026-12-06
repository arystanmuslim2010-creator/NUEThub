-- Editorial metadata only. Keep the existing scoped question API for stage and exam editors.
create function nuet_api.admin_bank_catalog(archived boolean default false, after_id uuid default null,
  search_text text default null, status_filter text default null, subject_filter uuid default null,
  topic_filter uuid default null, level_filter text default null, access_filter text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform nuet_private.content_actor();
  if archived is null or length(search_text) > 120
    or status_filter not in ('draft', 'published', 'archived', 'withdrawn')
    or level_filter not in ('easy', 'medium', 'hard')
    or access_filter not in ('free', 'premium')
  then return nuet_private.failure('VALIDATION_ERROR'); end if;

  return nuet_private.success((
    with matches as (
      select q.id, q.bank_number, q.status, q.change_revision as revision, q.draft_revision_id, q.live_revision_id,
        q.mock_section_code, v.subject_id, v.topic_id, v.difficulty, v.access_tier, v.version_no,
        left(coalesce(prompt.snippet, ''), 180) as snippet
      from nuet_private.questions q
      join nuet_private.question_versions v on v.id = coalesce(q.draft_revision_id, q.live_revision_id, (
        select history.id from nuet_private.question_versions history
        where history.question_id = q.id order by history.version_no desc limit 1
      ))
      left join nuet_private.subjects s on s.id = v.subject_id
      left join nuet_private.topics t on t.id = v.topic_id
      cross join lateral (
        select string_agg(entry.block->>'data', ' ' order by entry.position) as snippet
        from jsonb_array_elements(v.prompt_blocks) with ordinality as entry(block, position)
        where entry.block->>'type' = 'text'
      ) prompt
      where q.owner_kind = 'bank' and archived = (q.status in ('archived', 'withdrawn'))
        and (status_filter is null or q.status = status_filter)
        and (subject_filter is null or v.subject_id = subject_filter)
        and (topic_filter is null or v.topic_id = topic_filter)
        and (level_filter is null or v.difficulty = level_filter)
        and (access_filter is null or v.access_tier = access_filter)
        and (nullif(btrim(search_text), '') is null
          or strpos(lower(concat_ws(' ', q.id, '#' || q.bank_number, s.title, t.title, prompt.snippet)), lower(btrim(search_text))) > 0)
    ), page as (
      select * from matches where after_id is null or id > after_id order by id limit 51
    ), shown as (
      select * from page order by id limit 50
    )
    select jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(shown) order by id) from shown), '[]'::jsonb),
      'total', (select count(*) from matches),
      'next_cursor', case when (select count(*) from page) > 50 then (select id from shown order by id desc limit 1) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

grant create on schema nuet_api to nuet_content_owner;
alter function nuet_api.admin_bank_catalog(boolean,uuid,text,text,uuid,uuid,text,text) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_bank_catalog(boolean,uuid,text,text,uuid,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_bank_catalog(boolean,uuid,text,text,uuid,uuid,text,text) to authenticated;
