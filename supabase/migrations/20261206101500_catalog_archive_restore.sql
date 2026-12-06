begin;

grant create on schema nuet_api to nuet_content_owner;

create function nuet_api.admin_change_archive_draft(collection text, item_id uuid, expected_revision bigint,
  operation text, reason text, request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  parent_id uuid;
  current_revision bigint;
  current_status text;
  source_id uuid;
  draft_id uuid;
  restored_id uuid;
  restore boolean := operation='restore';
  payload jsonb := jsonb_build_array(collection,item_id,expected_revision,operation,btrim(reason));
  reply jsonb;
begin
  actor := nuet_private.publication_actor(true,true);
  if collection is null or collection not in ('path','mocks','vocab') or item_id is null or expected_revision is null
    or operation is null or operation not in ('restore','discard')
    or reason is null or length(btrim(reason)) not between 6 and 500 then
    return nuet_private.failure('VALIDATION_ERROR',request_id);
  end if;
  reply := nuet_private.request_replay(actor,'archive_draft',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  if collection='path' then
    select path_id into parent_id from nuet_private.stages where id=item_id;
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    perform nuet_private.lock_path(parent_id);
    perform 1 from nuet_private.paths where id=parent_id and status<>'archived' for update;
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    select status,live_version_id,draft_version_id,change_revision into current_status,source_id,draft_id,current_revision
      from nuet_private.stages where id=item_id for update;
  elsif collection='mocks' then
    select status,live_version_id,draft_version_id,change_revision into current_status,source_id,draft_id,current_revision
      from nuet_private.mock_papers where id=item_id for update;
  else
    select status,live_version_id,draft_version_id,change_revision into current_status,source_id,draft_id,current_revision
      from nuet_private.words where id=item_id for update;
  end if;
  if not found or source_id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if current_revision is distinct from expected_revision
    or current_status <> (case when restore then 'archived' else 'draft' end)
    or (not restore and draft_id is null) then
    return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',current_revision));
  end if;

  if collection='path' then
    if restore then
      insert into nuet_private.stage_versions(stage_id,version_no,title,description,threshold_bp,access_tier,created_by)
        select item_id,(select max(v.version_no)+1 from nuet_private.stage_versions v where v.stage_id=item_id),
          s.title,s.description,s.threshold_bp,s.access_tier,actor from nuet_private.stage_versions s where s.id=source_id
        returning id into restored_id;
      insert into nuet_private.stage_version_items(stage_version_id,position,question_id,question_revision_id)
        select restored_id,i.position,i.question_id,i.question_revision_id
        from nuet_private.stage_version_items i where i.stage_version_id=source_id;
    end if;
    update nuet_private.stages set draft_version_id=restored_id,status=case when restore then 'draft' else 'archived' end,
      change_revision=change_revision+1,updated_at=clock_timestamp() where id=item_id;
    update nuet_private.paths set change_revision=change_revision+1,updated_at=clock_timestamp() where id=parent_id;
  elsif collection='mocks' then
    if restore then
      insert into nuet_private.mock_versions(paper_id,version_no,format_id,title,description,difficulty,access_tier,preview_enabled,created_by)
        select item_id,(select max(v.version_no)+1 from nuet_private.mock_versions v where v.paper_id=item_id),
          m.format_id,m.title,m.description,m.difficulty,m.access_tier,m.preview_enabled,actor
        from nuet_private.mock_versions m where m.id=source_id returning id into restored_id;
      insert into nuet_private.mock_sections(mock_version_id,format_section_id,title,position,duration_seconds,expected_count)
        select restored_id,s.format_section_id,s.title,s.position,s.duration_seconds,s.expected_count
        from nuet_private.mock_sections s where s.mock_version_id=source_id;
      insert into nuet_private.mock_questions(mock_version_id,mock_section_id,position,question_id,question_revision_id)
        select restored_id,new_section.id,q.position,q.question_id,q.question_revision_id
        from nuet_private.mock_questions q
        join nuet_private.mock_sections original on original.id=q.mock_section_id
        join nuet_private.mock_sections new_section on new_section.mock_version_id=restored_id and new_section.position=original.position
        where q.mock_version_id=source_id;
    end if;
    update nuet_private.mock_papers set draft_version_id=restored_id,status=case when restore then 'draft' else 'archived' end,
      change_revision=change_revision+1,updated_at=clock_timestamp() where id=item_id;
  else
    if restore then
      insert into nuet_private.word_versions(word_id,version_no,semantic_epoch,term,definition,translation,examples,
        topic_id,level,access_tier,source,license,rights_confirmed,created_by)
        select item_id,(select max(v.version_no)+1 from nuet_private.word_versions v where v.word_id=item_id),
          w.semantic_epoch,w.term,w.definition,w.translation,w.examples,w.topic_id,w.level,w.access_tier,w.source,w.license,w.rights_confirmed,actor
        from nuet_private.word_versions w where w.id=source_id returning id into restored_id;
      with copied as (
        insert into nuet_private.word_context_items(word_version_id,position,prompt_blocks,options)
          select restored_id,i.position,i.prompt_blocks,i.options from nuet_private.word_context_items i where i.word_version_id=source_id
        returning id,position
      )
      insert into nuet_private.word_context_keys(context_item_id,correct_option_id,explanation)
        select c.id,k.correct_option_id,k.explanation from copied c
        join nuet_private.word_context_items i on i.word_version_id=source_id and i.position=c.position
        join nuet_private.word_context_keys k on k.context_item_id=i.id;
    end if;
    update nuet_private.words set draft_version_id=restored_id,status=case when restore then 'draft' else 'archived' end,
      change_revision=change_revision+1,updated_at=clock_timestamp() where id=item_id;
  end if;
  reply := jsonb_build_object('id',item_id,'revision',current_revision+1,'path_id',parent_id,'draft_version_id',restored_id,
    'status',case when restore then 'draft' else 'archived' end);
  perform nuet_private.content_audit(actor,'archive.'||operation,
    case collection when 'path' then 'stage' when 'mocks' then 'mock' else 'word' end,item_id,request_id,
    reply || jsonb_build_object('source_version_id',source_id,'previous_draft_id',draft_id),btrim(reason));
  perform nuet_private.save_request(actor,'archive_draft',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

alter function nuet_api.admin_change_archive_draft(text,uuid,bigint,text,text,uuid) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_change_archive_draft(text,uuid,bigint,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_change_archive_draft(text,uuid,bigint,text,text,uuid) to authenticated;

commit;
