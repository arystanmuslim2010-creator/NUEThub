begin;

grant create on schema nuet_api to nuet_content_owner;

create table nuet_private.words (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'draft' check(status in ('draft','published','archived')),
  live_version_id uuid,
  draft_version_id uuid,
  change_revision bigint not null default 1 check(change_revision>=1),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  check(status<>'published' or live_version_id is not null)
);

create table nuet_private.word_versions (
  id uuid primary key default gen_random_uuid(),
  word_id uuid not null references nuet_private.words(id) on delete restrict,
  version_no integer not null check(version_no>=1),
  semantic_epoch integer not null check(semantic_epoch between 1 and version_no),
  term text not null check(length(btrim(term)) between 1 and 100 and term !~ '[<>]'),
  definition text not null check(length(btrim(definition)) between 1 and 1000 and definition !~ '[<>]'),
  translation text not null check(length(btrim(translation)) between 1 and 500 and translation !~ '[<>]'),
  examples jsonb not null check(nuet_private.valid_safe_blocks(examples) and jsonb_array_length(examples)<=8
    and not jsonb_path_exists(examples,'$[*] ? (@.type != "text")')),
  topic_id uuid references nuet_private.topics(id) on delete restrict,
  level text not null check(level in ('easy','medium','hard')),
  access_tier text not null check(access_tier in ('free','premium')),
  source text not null check(length(btrim(source)) between 1 and 500),
  license text not null check(length(btrim(license)) between 1 and 200),
  rights_confirmed boolean not null,
  created_by uuid not null references nuet_private.accounts(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  immutable_at timestamptz,
  unique(word_id,id),
  unique(word_id,version_no)
);
create index vocab_published_lookup_idx on nuet_private.word_versions(lower(term),id) where immutable_at is not null;
alter table nuet_private.words
  add foreign key(id,live_version_id) references nuet_private.word_versions(word_id,id) on delete restrict,
  add foreign key(id,draft_version_id) references nuet_private.word_versions(word_id,id) on delete restrict;

create table nuet_private.word_context_items (
  id uuid primary key default gen_random_uuid(),
  word_version_id uuid not null references nuet_private.word_versions(id) on delete restrict,
  position integer not null check(position between 0 and 4),
  prompt_blocks jsonb not null check(nuet_private.valid_safe_blocks(prompt_blocks)
    and not jsonb_path_exists(prompt_blocks,'$[*] ? (@.type == "image")')),
  options jsonb not null check(nuet_private.valid_question_options(options)
    and not jsonb_path_exists(options,'$[*].blocks[*] ? (@.type == "image")')),
  unique(word_version_id,position),
  unique(word_version_id,id)
);
create table nuet_private.word_context_keys (
  context_item_id uuid primary key references nuet_private.word_context_items(id) on delete restrict,
  correct_option_id uuid not null,
  explanation jsonb not null check(nuet_private.valid_safe_blocks(explanation)
    and not jsonb_path_exists(explanation,'$[*] ? (@.type == "image")'))
);

create function nuet_private.guard_word_content() returns trigger language plpgsql set search_path='' as $$
declare pinned nuet_private.word_versions%rowtype;
begin
  if tg_op='DELETE' then raise exception 'Vocabulary versions are append-only' using errcode='23514'; end if;
  if tg_table_name='word_versions' then
    if tg_op='INSERT' and new.immutable_at is null then return new; end if;
    if tg_op='UPDATE' and old.immutable_at is null and new.immutable_at is not null and new.rights_confirmed
      and to_jsonb(old)-'immutable_at'=to_jsonb(new)-'immutable_at'
      and exists (select 1 from nuet_private.word_context_items i join nuet_private.word_context_keys k on k.context_item_id=i.id
        where i.word_version_id=new.id)
      and not exists (select 1 from nuet_private.word_context_items i where i.word_version_id=new.id
        and not exists (select 1 from nuet_private.word_context_keys k where k.context_item_id=i.id))
    then new.immutable_at:=clock_timestamp(); return new; end if;
  elsif tg_op='INSERT' and tg_table_name='word_context_items' then
    select * into pinned from nuet_private.word_versions v where v.id=new.word_version_id for update;
    if found and pinned.immutable_at is null then return new; end if;
  elsif tg_op='INSERT' then
    select v.* into pinned from nuet_private.word_versions v join nuet_private.word_context_items i on i.word_version_id=v.id
    where i.id=new.context_item_id and i.options@>jsonb_build_array(jsonb_build_object('id',new.correct_option_id)) for update of v;
    if found and pinned.immutable_at is null then return new; end if;
  end if;
  raise exception 'Invalid or immutable vocabulary content' using errcode='23514';
end
$$;

create trigger word_version_immutable before insert or update or delete on nuet_private.word_versions
  for each row execute function nuet_private.guard_word_content();
create trigger word_context_immutable before insert or update or delete on nuet_private.word_context_items
  for each row execute function nuet_private.guard_word_content();
create trigger word_context_key_immutable before insert or update or delete on nuet_private.word_context_keys
  for each row execute function nuet_private.guard_word_content();

do $$
declare table_name text;
begin
  foreach table_name in array array['words','word_versions','word_context_items','word_context_keys'] loop
    execute format('alter table nuet_private.%I enable row level security',table_name);
    execute format('create policy editorial_vocab on nuet_private.%I to nuet_content_owner
      using ((select nuet_private.has_content_role())) with check ((select nuet_private.has_content_role()))',table_name);
    execute format('grant select,insert on nuet_private.%I to nuet_content_owner',table_name);
  end loop;
end
$$;
grant update(status,live_version_id,draft_version_id,change_revision,updated_at) on nuet_private.words to nuet_content_owner;
grant update(immutable_at) on nuet_private.word_versions to nuet_content_owner;

create function nuet_private.word_draft_values(word_version uuid) returns jsonb language sql set search_path='' as $$
  select jsonb_build_object('term',v.term,'definition',v.definition,'translation',v.translation,'examples',v.examples,
    'topic_id',v.topic_id,'level',v.level,'access_tier',v.access_tier,'source',v.source,'license',v.license,
    'rights_confirmed',v.rights_confirmed,'contexts',coalesce((
      select jsonb_agg(jsonb_build_object('prompt_blocks',i.prompt_blocks,'options',i.options,'key',k.correct_option_id,
        'explanation',k.explanation) order by i.position)
      from nuet_private.word_context_items i join nuet_private.word_context_keys k on k.context_item_id=i.id
      where i.word_version_id=v.id
    ),'[]'::jsonb)) from nuet_private.word_versions v where v.id=word_version
$$;

create function nuet_api.admin_save_word(draft jsonb,expected_revision bigint,request_id uuid,word_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  identity nuet_private.words%rowtype;
  candidate nuet_private.word_versions;
  revision_id uuid;
  context_id uuid;
  context_row record;
  next_version integer;
  next_epoch integer;
  payload jsonb:=jsonb_build_array(draft,expected_revision,word_id);
  reply jsonb;
begin
  actor:=nuet_private.content_actor(true);
  if jsonb_typeof(draft) is distinct from 'object' or octet_length(draft::text)>150000
    or draft-array['term','definition','translation','examples','topic_id','level','access_tier','source','license',
      'rights_confirmed','contexts']<>'{}'::jsonb
    or jsonb_typeof(draft->'rights_confirmed') is distinct from 'boolean'
    or jsonb_typeof(draft->'contexts') is distinct from 'array'
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  if jsonb_array_length(draft->'contexts') not between 1 and 5 then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,'vocab_save_word',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  if word_id is null then
    if expected_revision is distinct from 0 then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    insert into nuet_private.words default values returning * into identity;
  else
    select * into identity from nuet_private.words w where w.id=word_id for update;
    if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
    if identity.change_revision is distinct from expected_revision then return nuet_private.failure('REVISION_CONFLICT',request_id,
      jsonb_build_object('revision',identity.change_revision)); end if;
  end if;
  candidate:=jsonb_populate_record(null::nuet_private.word_versions,draft-'contexts');
  select coalesce(max(v.version_no),0)+1 into next_version from nuet_private.word_versions v where v.word_id=identity.id;
  select coalesce((select v.semantic_epoch from nuet_private.word_versions v where v.id=identity.live_version_id),0)+1 into next_epoch;
  insert into nuet_private.word_versions(word_id,version_no,semantic_epoch,term,definition,translation,examples,topic_id,
    level,access_tier,source,license,rights_confirmed,created_by)
  values(identity.id,next_version,next_epoch,btrim(candidate.term),btrim(candidate.definition),btrim(candidate.translation),
    candidate.examples,candidate.topic_id,candidate.level,candidate.access_tier,btrim(candidate.source),btrim(candidate.license),
    candidate.rights_confirmed,actor) returning id into revision_id;
  for context_row in select value,ordinality from jsonb_array_elements(draft->'contexts') with ordinality loop
    if jsonb_typeof(context_row.value)<>'object' or
      context_row.value-array['prompt_blocks','options','key','explanation']<>'{}'::jsonb
    then raise exception using errcode='NX001',message='VALIDATION_ERROR'; end if;
    insert into nuet_private.word_context_items(word_version_id,position,prompt_blocks,options)
    values(revision_id,(context_row.ordinality-1)::integer,context_row.value->'prompt_blocks',context_row.value->'options')
    returning id into context_id;
    insert into nuet_private.word_context_keys(context_item_id,correct_option_id,explanation)
    values(context_id,(context_row.value->>'key')::uuid,context_row.value->'explanation');
  end loop;
  update nuet_private.words set draft_version_id=revision_id,updated_at=clock_timestamp(),
    change_revision=change_revision+case when word_id is null then 0 else 1 end where id=identity.id returning * into identity;
  reply:=jsonb_build_object('id',identity.id,'revision',identity.change_revision,'revision_id',revision_id);
  perform nuet_private.content_audit(actor,'vocab.word_save','word',identity.id,request_id,reply);
  perform nuet_private.save_request(actor,'vocab_save_word',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation then
    return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

create function nuet_api.admin_word_list(after_id uuid default null,page_size integer default 50)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform nuet_private.content_actor();
  if page_size is null or page_size not between 1 and 100 then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with candidates as (
      select w.id,w.status,w.change_revision,w.draft_version_id,v.term,v.level,v.access_tier
      from nuet_private.words w join nuet_private.word_versions v on v.id=coalesce(w.draft_version_id,w.live_version_id)
      where after_id is null or w.id>after_id order by w.id limit page_size+1
    ), visible as (select * from candidates order by id limit page_size)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(v) order by v.id) from visible v),'[]'),
      'next_cursor',case when (select count(*) from candidates)>page_size then (select id from visible order by id desc limit 1) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_get_word_draft(word_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare identity nuet_private.words%rowtype;
begin
  perform nuet_private.content_actor();
  select * into identity from nuet_private.words w where w.id=word_id;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object('id',identity.id,'revision',identity.change_revision,
    'draft',nuet_private.word_draft_values(coalesce(identity.draft_version_id,identity.live_version_id))));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_review_word(word_id uuid,expected_revision bigint,operation text,reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; identity nuet_private.words%rowtype; candidate nuet_private.word_versions%rowtype;
  review nuet_private.publication_reviews%rowtype; manifest jsonb; selected uuid;
begin
  actor:=nuet_private.content_actor(false,true);
  if word_id is null or operation is null or operation not in ('publish','archive')
    or reason is null or length(btrim(reason)) not between 6 and 500 then return nuet_private.failure('VALIDATION_ERROR'); end if;
  select * into identity from nuet_private.words where id=word_id for share;
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  if identity.change_revision is distinct from expected_revision then return nuet_private.failure('REVISION_CONFLICT'); end if;
  selected:=case operation when 'publish' then identity.draft_version_id else identity.live_version_id end;
  select * into candidate from nuet_private.word_versions v where v.id=selected;
  if not found or (operation='publish' and (not candidate.rights_confirmed or candidate.immutable_at is not null)) or
     (operation='archive' and identity.status<>'published') then
    return nuet_private.failure('VALIDATION_ERROR'); end if;
  manifest:=jsonb_build_object('term',candidate.term,'access',candidate.access_tier,'version_id',selected,'version',candidate.version_no);
  insert into nuet_private.publication_reviews(actor_id,entity_kind,entity_id,operation,expected_revision,
    manifest,manifest_hash,reason,expires_at)
  values(actor,'word',identity.id,operation,expected_revision,manifest,
    sha256(convert_to(jsonb_build_array(actor,identity.id,expected_revision,operation,btrim(reason),manifest)::text,'UTF8')),
    btrim(reason),statement_timestamp()+interval '15 minutes') returning * into review;
  return nuet_private.success(jsonb_build_object('review_id',review.id,'manifest',manifest,
    'manifest_hash',encode(review.manifest_hash,'hex'),'expires_at',review.expires_at));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.admin_apply_word_review(review_id uuid,manifest_hash text,request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid; identity nuet_private.words%rowtype; review nuet_private.publication_reviews%rowtype;
  applied_at timestamptz; payload jsonb:=jsonb_build_array(review_id,manifest_hash); reply jsonb;
begin
  actor:=nuet_private.content_actor(true,true);
  reply:=nuet_private.request_replay(actor,'vocab_apply_word',request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  select * into review from nuet_private.publication_reviews r where r.id=review_id and r.actor_id=actor
    and r.entity_kind='word' and r.operation in ('publish','archive') for update;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  select * into strict identity from nuet_private.words w where w.id=review.entity_id for update;
  applied_at:=clock_timestamp();
  if review.expires_at<=applied_at or review.consumed_at is not null or review.expected_revision<>identity.change_revision
    or encode(review.manifest_hash,'hex') is distinct from manifest_hash
  then return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',identity.change_revision)); end if;
  if not nuet_private.recent_auth(true) then return nuet_private.failure('MFA_REQUIRED',request_id); end if;
  if review.operation='publish' then
    update nuet_private.word_versions v set immutable_at=applied_at where id=identity.draft_version_id;
    update nuet_private.words set status='published',live_version_id=draft_version_id,draft_version_id=null,
      change_revision=change_revision+1,updated_at=applied_at where id=identity.id returning * into identity;
  else
    update nuet_private.words set status='archived',change_revision=change_revision+1,updated_at=applied_at
      where id=identity.id returning * into identity;
  end if;
  update nuet_private.publication_reviews r set consumed_at=applied_at where r.id=review.id;
  reply:=jsonb_build_object('id',identity.id,'revision',identity.change_revision,'status',identity.status);
  perform nuet_private.content_audit(actor,'vocab.word_'||review.operation,'word',identity.id,request_id,reply,review.reason);
  perform nuet_private.save_request(actor,'vocab_apply_word',request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when check_violation then return nuet_private.failure('VALIDATION_ERROR',request_id);
end
$$;

grant execute on function nuet_private.word_draft_values(uuid) to nuet_content_owner;
alter function nuet_api.admin_save_word(jsonb,bigint,uuid,uuid) owner to nuet_content_owner;
alter function nuet_api.admin_word_list(uuid,integer) owner to nuet_content_owner;
alter function nuet_api.admin_get_word_draft(uuid) owner to nuet_content_owner;
alter function nuet_api.admin_review_word(uuid,bigint,text,text) owner to nuet_content_owner;
alter function nuet_api.admin_apply_word_review(uuid,text,uuid) owner to nuet_content_owner;
revoke all on function nuet_api.admin_save_word(jsonb,bigint,uuid,uuid),nuet_api.admin_word_list(uuid,integer),
  nuet_api.admin_get_word_draft(uuid),nuet_api.admin_review_word(uuid,bigint,text,text),nuet_api.admin_apply_word_review(uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.admin_save_word(jsonb,bigint,uuid,uuid),nuet_api.admin_word_list(uuid,integer),
  nuet_api.admin_get_word_draft(uuid),nuet_api.admin_review_word(uuid,bigint,text,text),nuet_api.admin_apply_word_review(uuid,text,uuid)
  to authenticated;
revoke create on schema nuet_api from nuet_content_owner;

commit;
