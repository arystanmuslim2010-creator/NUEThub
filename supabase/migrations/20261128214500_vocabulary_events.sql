begin;

grant create on schema nuet_api to nuet_rpc_owner;

create function nuet_private.record_vocab_progress(item nuet_private.vocabulary_session_items,action text,
  recalled boolean,context_correct boolean,recorded_at timestamptz) returns jsonb
language plpgsql set search_path='' as $$
declare
  current_progress nuet_private.vocabulary_progress%rowtype;
  epoch integer;
  known boolean;
  applied_correct boolean;
  chain integer;
  review_due timestamptz;
  advanced_item uuid;
  first_event boolean;
  became_due boolean;
begin
  select v.semantic_epoch into strict epoch from nuet_private.word_versions v where v.id=item.word_revision_id;
  select p.* into current_progress from nuet_private.vocabulary_progress p where p.account_id=item.account_id
    and p.word_id=item.word_id and p.semantic_epoch=epoch for update;
  known:=case when action='recall' then recalled else current_progress.recall_known end;
  applied_correct:=case when action='context' then context_correct else current_progress.last_context_correct end;
  chain:=coalesce(current_progress.consecutive_due_successes,0);
  review_due:=current_progress.due_at;
  advanced_item:=current_progress.last_advanced_item_id;
  select count(*)=1 into first_event from nuet_private.vocabulary_events e
    where e.session_item_id=item.id and e.event_kind in ('recall','context');
  became_due:=item.due_at_issue and advanced_item is distinct from item.id
    and (current_progress.due_at is null or current_progress.due_at<=recorded_at or not first_event);
  if recalled is false or context_correct is false then
    chain:=0;
    review_due:=recorded_at+interval '15 minutes';
  elsif known is true and applied_correct is true and became_due then
    chain:=least(4,chain+1);
    review_due:=recorded_at+make_interval(days=>(array[3,7,14,30])[chain]);
    advanced_item:=item.id;
  elsif review_due is null or (became_due and known is true and applied_correct is not true) then
    review_due:=recorded_at+interval '1 day';
  end if;
  insert into nuet_private.vocabulary_progress(account_id,word_id,semantic_epoch,recall_known,last_context_correct,
    consecutive_due_successes,seen_count,due_at,last_review_at,last_advanced_item_id)
  values(item.account_id,item.word_id,epoch,known,applied_correct,chain,
    coalesce(current_progress.seen_count,0)+case when first_event then 1 else 0 end,review_due,recorded_at,advanced_item)
  on conflict(account_id,word_id,semantic_epoch) do update set recall_known=excluded.recall_known,
    last_context_correct=excluded.last_context_correct,consecutive_due_successes=excluded.consecutive_due_successes,
    seen_count=excluded.seen_count,due_at=excluded.due_at,last_review_at=excluded.last_review_at,
    last_advanced_item_id=excluded.last_advanced_item_id,revision=vocabulary_progress.revision+1;
  return jsonb_build_object('known',known,'lastContextCorrect',applied_correct,'mastered',known is true and applied_correct is true,
    'dueAt',review_due,'consecutiveDueSuccesses',chain);
end
$$;

create function nuet_private.record_vocab_event(session_id uuid,item_id uuid,context_id uuid,
  selected_option uuid,known boolean,event_kind text,request_id uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor uuid; session_row nuet_private.vocabulary_sessions%rowtype;
  item nuet_private.vocabulary_session_items%rowtype; saved nuet_private.vocabulary_events%rowtype;
  context_row nuet_private.word_context_items%rowtype; answer nuet_private.word_context_keys%rowtype;
  payload jsonb:=jsonb_build_array(session_id,item_id,context_id,selected_option,known);
  scope text:='vocab_'||event_kind; reply jsonb; progress jsonb; observed timestamptz; correct boolean;
begin
  actor:=nuet_private.active_actor();
  if session_id is null or item_id is null or (event_kind='recall' and known is null)
    or (event_kind='context' and (context_id is null or selected_option is null))
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,scope,request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  session_row:=nuet_private.lock_vocab_session(session_id,actor);
  if session_row.id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if session_row.status<>'open' then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
  select * into item from nuet_private.vocabulary_session_items i where i.id=item_id and i.session_id=session_row.id
    and i.account_id=actor and i.position=session_row.current_position;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if (event_kind='recall' and session_row.mode='context')
    or (event_kind='context' and item.context_item_id is distinct from context_id)
    or (event_kind='reveal' and session_row.mode='context' and not exists(
      select 1 from nuet_private.vocabulary_events e where e.session_item_id=item.id and e.event_kind='context'))
  then return nuet_private.failure('PERMISSION_DENIED',request_id); end if;
  select * into saved from nuet_private.vocabulary_events e where e.session_item_id=item.id and e.event_kind=$6;
  if found then
    if event_kind='reveal' then
      select jsonb_build_object('definition',v.definition,'translation',v.translation,'examples',v.examples)
        into reply from nuet_private.word_versions v where v.id=item.word_revision_id;
      perform nuet_private.save_request(actor,scope,request_id,payload,reply);
      return nuet_private.success(reply,request_id);
    end if;
    return nuet_private.failure('ALREADY_CHECKED',request_id);
  end if;
  if event_kind='recall' and not exists(select 1 from nuet_private.vocabulary_events e
      where e.session_item_id=item.id and e.event_kind='reveal')
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  if event_kind='context' then
    select * into strict context_row from nuet_private.word_context_items c where c.id=item.context_item_id;
    if not context_row.options@>jsonb_build_array(jsonb_build_object('id',selected_option)) then
      return nuet_private.failure('VALIDATION_ERROR',request_id);
    end if;
    select * into strict answer from nuet_private.word_context_keys k where k.context_item_id=context_row.id;
    correct:=answer.correct_option_id=selected_option;
  end if;
  observed:=clock_timestamp();
  if observed>=session_row.deadline_at then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
  insert into nuet_private.vocabulary_events(account_id,session_item_id,event_kind,known,selected_option_id,correct,event_at,request_id)
  values(actor,item.id,event_kind,known,selected_option,correct,observed,request_id);
  if event_kind='reveal' then
    select jsonb_build_object('definition',v.definition,'translation',v.translation,'examples',v.examples)
      into reply from nuet_private.word_versions v where v.id=item.word_revision_id;
  else
    progress:=nuet_private.record_vocab_progress(item,event_kind,known,correct,observed);
    reply:=jsonb_build_object('progress',progress,'known',known,'correct',correct,'selectedOptionId',selected_option,
      'correctOptionId',answer.correct_option_id,'explanation',answer.explanation);
  end if;
  perform nuet_private.save_request(actor,scope,request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
  when unique_violation then return nuet_private.failure('IDEMPOTENCY_CONFLICT',request_id);
end
$$;

create function nuet_api.reveal_word(session_id uuid,item_id uuid,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.record_vocab_event(session_id,item_id,null,null,null,'reveal',request_id);

create function nuet_api.rate_recall(session_id uuid,item_id uuid,known boolean,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.record_vocab_event(session_id,item_id,null,null,known,'recall',request_id);

create function nuet_api.check_context(session_id uuid,item_id uuid,context_item_id uuid,option_id uuid,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.record_vocab_event(session_id,item_id,context_item_id,option_id,null,'context',request_id);

create function nuet_private.mutate_vocab_session(session_id uuid,target_position integer,expected_revision bigint,
  request_id uuid,action text) returns jsonb language plpgsql set search_path='' as $$
declare
  actor uuid; current_session nuet_private.vocabulary_sessions%rowtype;
  prior jsonb; scope text:='vocab_'||action;
  payload jsonb:=jsonb_build_array(session_id,target_position,expected_revision);
begin
  actor:=nuet_private.active_actor();
  if session_id is null then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  prior:=nuet_private.request_replay(actor,scope,request_id,payload);
  current_session:=nuet_private.lock_vocab_session(session_id,actor);
  if current_session.id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if prior is not null then return nuet_private.success(nuet_private.vocab_snapshot(current_session),request_id); end if;
  if action='advance' then
    if current_session.status<>'open' then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
    if current_session.revision is distinct from expected_revision then return nuet_private.failure('REVISION_CONFLICT',request_id,
      jsonb_build_object('revision',current_session.revision,'position',current_session.current_position)); end if;
    if target_position is null or target_position<>current_session.current_position+1 or not exists(
      select 1 from nuet_private.vocabulary_session_items i where i.session_id=current_session.id and i.position=target_position)
    then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
    update nuet_private.vocabulary_sessions s set current_position=target_position,revision=s.revision+1
      where id=current_session.id returning * into current_session;
  elsif current_session.status='open' then
    update nuet_private.vocabulary_sessions s set status='completed',finished_at=clock_timestamp(),revision=s.revision+1
      where id=current_session.id returning * into current_session;
  end if;
  perform nuet_private.save_request(actor,scope,request_id,payload,jsonb_build_object('id',current_session.id));
  return nuet_private.success(nuet_private.vocab_snapshot(current_session),request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.advance_vocab(session_id uuid,"position" integer,expected_revision bigint,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.mutate_vocab_session(session_id,"position",expected_revision,request_id,'advance');

create function nuet_api.finish_vocab(session_id uuid,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.mutate_vocab_session(session_id,null,null,request_id,'finish');

grant execute on function nuet_private.record_vocab_progress(nuet_private.vocabulary_session_items,text,boolean,boolean,timestamptz),
  nuet_private.record_vocab_event(uuid,uuid,uuid,uuid,boolean,text,uuid),
  nuet_private.mutate_vocab_session(uuid,integer,bigint,uuid,text) to nuet_rpc_owner;
alter function nuet_api.reveal_word(uuid,uuid,uuid) owner to nuet_rpc_owner;
alter function nuet_api.rate_recall(uuid,uuid,boolean,uuid) owner to nuet_rpc_owner;
alter function nuet_api.check_context(uuid,uuid,uuid,uuid,uuid) owner to nuet_rpc_owner;
alter function nuet_api.advance_vocab(uuid,integer,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.finish_vocab(uuid,uuid) owner to nuet_rpc_owner;
revoke all on function nuet_api.reveal_word(uuid,uuid,uuid),nuet_api.rate_recall(uuid,uuid,boolean,uuid),
  nuet_api.check_context(uuid,uuid,uuid,uuid,uuid),nuet_api.advance_vocab(uuid,integer,bigint,uuid),
  nuet_api.finish_vocab(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function nuet_api.reveal_word(uuid,uuid,uuid),nuet_api.rate_recall(uuid,uuid,boolean,uuid),
  nuet_api.check_context(uuid,uuid,uuid,uuid,uuid),nuet_api.advance_vocab(uuid,integer,bigint,uuid),
  nuet_api.finish_vocab(uuid,uuid) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
