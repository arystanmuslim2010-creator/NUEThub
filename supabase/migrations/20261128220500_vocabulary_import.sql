begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.vocabulary_import_batches (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references nuet_private.accounts(id) on delete restrict,
  rows_json jsonb not null,
  manifest jsonb not null,
  manifest_hash text not null check(manifest_hash ~ '^[a-f0-9]{64}$'),
  request_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  receipt jsonb,
  unique(actor_id,request_id)
);
create index vocabulary_import_actor_time_idx on nuet_private.vocabulary_import_batches(actor_id,created_at);
alter table nuet_private.vocabulary_import_batches enable row level security;
create policy content_own_vocab_import on nuet_private.vocabulary_import_batches to nuet_content_owner
  using(actor_id=(select auth.uid()) and (select nuet_private.has_content_role()))
  with check(actor_id=(select auth.uid()) and (select nuet_private.has_content_role()));
grant select,insert on nuet_private.vocabulary_import_batches to nuet_content_owner;
grant update(receipt) on nuet_private.vocabulary_import_batches to nuet_content_owner;

create function nuet_private.vocab_import_errors(draft jsonb) returns text[]
language plpgsql set search_path='' as $$
declare
  bad text[]:='{}';
  field text;
  context jsonb;
begin
  if jsonb_typeof(draft) is distinct from 'object' or octet_length(draft::text)>150000
    or draft-array['term','definition','translation','examples','topic_id','level','access_tier','source','license',
      'rights_confirmed','contexts']<>'{}'::jsonb
  then return array['INVALID_FIELDS']; end if;
  foreach field in array array['term','definition','translation','source','license'] loop
    if jsonb_typeof(draft->field) is distinct from 'string' or length(btrim(draft->>field)) not between 1 and
      (case field when 'term' then 100 when 'definition' then 1000 when 'license' then 200 else 500 end)
      or (field in ('term','definition','translation') and draft->>field ~ '[<>]')
    then bad:=array_append(bad,'INVALID_'||upper(field)); end if;
  end loop;
  if draft->'rights_confirmed' is distinct from 'true'::jsonb then bad:=array_append(bad,'RIGHTS_REQUIRED'); end if;
  if draft->>'level' is null or draft->>'level' not in ('easy','medium','hard') or
    draft->>'access_tier' is null or draft->>'access_tier' not in ('free','premium')
  then bad:=array_append(bad,'INVALID_CLASSIFICATION'); end if;
  if draft->>'topic_id' is not null and not exists(select 1 from nuet_private.topics t where t.id=(draft->>'topic_id')::uuid
    and t.status='active') then bad:=array_append(bad,'INVALID_TOPIC'); end if;
  if not nuet_private.valid_safe_blocks(draft->'examples') then bad:=array_append(bad,'INVALID_EXAMPLES');
  elsif jsonb_array_length(draft->'examples')>8 or jsonb_path_exists(draft->'examples','$[*] ? (@.type != "text")')
  then bad:=array_append(bad,'INVALID_EXAMPLES'); end if;
  if jsonb_typeof(draft->'contexts') is distinct from 'array' then return array_append(bad,'INVALID_CONTEXT'); end if;
  if jsonb_array_length(draft->'contexts') not between 1 and 5 then return array_append(bad,'INVALID_CONTEXT'); end if;
  for context in select value from jsonb_array_elements(draft->'contexts') loop
    if jsonb_typeof(context)<>'object' or context-array['prompt_blocks','options','key','explanation']<>'{}'::jsonb
      or not nuet_private.valid_safe_blocks(context->'prompt_blocks') or not nuet_private.valid_question_options(context->'options')
      or not nuet_private.valid_safe_blocks(context->'explanation') or jsonb_typeof(context->'key') is distinct from 'string'
      or not ((context->'options')@>jsonb_build_array(jsonb_build_object('id',context->'key')))
      or jsonb_path_exists(context,'$.prompt_blocks[*] ? (@.type == "image")')
      or jsonb_path_exists(context,'$.options[*].blocks[*] ? (@.type == "image")')
      or jsonb_path_exists(context,'$.explanation[*] ? (@.type == "image")')
    then return array_append(bad,'INVALID_CONTEXT'); end if;
  end loop;
  return bad;
exception when invalid_text_representation then return array_append(bad,'INVALID_TOPIC');
end
$$;

create function nuet_private.inspect_vocab_import(rows_json jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  row_data record;
  terms text[]:='{}';
  errors text[];
  normalized_term text;
  valid boolean:=true;
  report jsonb:='[]';
begin
  for row_data in select value,ordinality from jsonb_array_elements(rows_json) with ordinality loop
    errors:=nuet_private.vocab_import_errors(row_data.value);
    normalized_term:=lower(btrim(row_data.value->>'term'));
    if cardinality(errors)=0 then
      if normalized_term=any(terms) or exists(select 1 from nuet_private.words w
        join nuet_private.word_versions v on v.id in (w.draft_version_id,w.live_version_id)
        where w.status<>'archived' and lower(btrim(v.term))=normalized_term)
      then errors:=array_append(errors,'DUPLICATE_TERM'); end if;
      terms:=array_append(terms,normalized_term);
    end if;
    valid:=valid and cardinality(errors)=0;
    report:=report||jsonb_build_array(jsonb_build_object('row',row_data.ordinality,'errors',errors));
  end loop;
  return jsonb_build_object('valid',valid,'rows',report);
end
$$;

create function nuet_api.admin_stage_vocab_import(rows_json jsonb,request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid; submission nuet_private.vocabulary_import_batches%rowtype; review jsonb; reply jsonb;
begin
  actor:=nuet_private.content_actor(true);
  if jsonb_typeof(rows_json) is distinct from 'array' or octet_length(rows_json::text)>10485760 then
    return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  if jsonb_array_length(rows_json) not between 1 and 500 then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,'vocab_import_stage',request_id,rows_json);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:vocab-import-rate:'||actor::text,0));
  if (select count(*) from nuet_private.vocabulary_import_batches b where b.actor_id=actor
    and b.created_at>clock_timestamp()-interval '1 hour')>=12 then return nuet_private.failure('TOO_MANY_REQUESTS',request_id); end if;
  review:=nuet_private.inspect_vocab_import(rows_json);
  insert into nuet_private.vocabulary_import_batches(actor_id,rows_json,manifest,manifest_hash,request_id)
  values(actor,rows_json,review,encode(sha256(convert_to(jsonb_build_array(actor,rows_json,review)::text,'UTF8')),'hex'),request_id)
    returning * into submission;
  reply:=review||jsonb_build_object('id',submission.id,'hash',submission.manifest_hash);
  perform nuet_private.save_request(actor,'vocab_import_stage',request_id,rows_json,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.admin_commit_vocab_import(batch_id uuid,manifest_hash text,request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid; submission nuet_private.vocabulary_import_batches%rowtype;
  draft jsonb; receipt jsonb; draft_ids jsonb:='[]'; payload jsonb:=jsonb_build_array(batch_id,manifest_hash); reply jsonb;
begin
  actor:=nuet_private.content_actor(true);
  reply:=nuet_private.request_replay(actor,'vocab_import_commit',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into submission from nuet_private.vocabulary_import_batches b where b.id=batch_id and b.actor_id=actor for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if submission.manifest_hash is distinct from manifest_hash then return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  if submission.receipt is not null then
    perform nuet_private.save_request(actor,'vocab_import_commit',request_id,payload,submission.receipt);
    return nuet_private.success(submission.receipt,request_id);
  end if;
  if submission.manifest->>'valid'<>'true' then return nuet_private.failure('VALIDATION_ERROR',request_id,submission.manifest); end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:vocab-import-commit',0));
  if nuet_private.inspect_vocab_import(submission.rows_json)<>submission.manifest then
    return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
  for draft in select value from jsonb_array_elements(submission.rows_json) loop
    receipt:=nuet_api.admin_save_word(draft,0,gen_random_uuid());
    if receipt->>'ok'<>'true' then raise exception using errcode='NX001',message=receipt#>>'{error,code}'; end if;
    draft_ids:=draft_ids||jsonb_build_array(receipt#>'{data,id}');
  end loop;
  reply:=jsonb_build_object('batch_id',submission.id,'word_ids',draft_ids,'count',jsonb_array_length(draft_ids));
  update nuet_private.vocabulary_import_batches b set receipt=reply where b.id=submission.id;
  perform nuet_private.content_audit(actor,'vocab.import','word',submission.id,request_id,jsonb_build_object('count',jsonb_array_length(draft_ids)));
  perform nuet_private.save_request(actor,'vocab_import_commit',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

grant execute on function nuet_private.vocab_import_errors(jsonb),nuet_private.inspect_vocab_import(jsonb) to nuet_content_owner;
alter function nuet_api.admin_stage_vocab_import(jsonb,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_commit_vocab_import(uuid,text,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_stage_vocab_import(jsonb,uuid),nuet_api.admin_commit_vocab_import(uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_stage_vocab_import(jsonb,uuid),nuet_api.admin_commit_vocab_import(uuid,text,uuid) to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
