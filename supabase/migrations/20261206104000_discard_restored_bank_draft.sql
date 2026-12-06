begin;

grant create on schema nuet_api to nuet_content_owner;

create function nuet_api.admin_discard_restored_bank_draft(question_id uuid, expected_revision bigint, reason text, request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  entry nuet_private.questions%rowtype;
  payload jsonb := jsonb_build_array(question_id,expected_revision,btrim(reason));
  reply jsonb;
begin
  actor := nuet_private.publication_actor(true,true);
  if question_id is null or expected_revision is null or reason is null or length(btrim(reason)) not between 6 and 500 then
    return nuet_private.failure('VALIDATION_ERROR',request_id);
  end if;
  reply := nuet_private.request_replay(actor,'discard_bank_archive_draft',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into entry from nuet_private.questions q where q.id=question_id and q.owner_kind='bank' for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if entry.status<>'archived' or entry.draft_revision_id is null or entry.change_revision<>expected_revision then
    return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',entry.change_revision));
  end if;
  update nuet_private.questions set draft_revision_id=null,change_revision=change_revision+1,updated_at=clock_timestamp()
    where id=entry.id;
  reply := jsonb_build_object('id',entry.id,'revision',entry.change_revision+1,'status','archived');
  perform nuet_private.content_audit(actor,'archive.discard','question',entry.id,request_id,
    reply || jsonb_build_object('previous_draft_id',entry.draft_revision_id),btrim(reason));
  perform nuet_private.save_request(actor,'discard_bank_archive_draft',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

alter function nuet_api.admin_discard_restored_bank_draft(uuid,bigint,text,uuid) owner to nuet_content_owner;
revoke create on schema nuet_api from nuet_content_owner;
revoke all on function nuet_api.admin_discard_restored_bank_draft(uuid,bigint,text,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_discard_restored_bank_draft(uuid,bigint,text,uuid) to authenticated;

commit;
