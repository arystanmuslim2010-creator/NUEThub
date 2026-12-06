begin;
set local search_path=public,extensions;
select no_plan();

-- Compatibility coverage for sessions issued before UAT-01.
create function pg_temp.start_legacy_vocab(mode text,minutes integer,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.issue_vocab(mode,minutes,request_id,true);
grant execute on function pg_temp.start_legacy_vocab(text,integer,uuid) to authenticated;

insert into auth.users(id,email,email_confirmed_at) values
  ('cc000000-0000-4000-8000-000000000001','vocab-qa-staff@example.invalid',now()),
  ('cc000000-0000-4000-8000-000000000002','vocab-qa-free@example.invalid',now()),
  ('cc000000-0000-4000-8000-000000000003','vocab-qa-premium@example.invalid',now());
insert into auth.sessions(id,user_id,aal) values
  ('cc100000-0000-4000-8000-000000000001','cc000000-0000-4000-8000-000000000001','aal2'),
  ('cc100000-0000-4000-8000-000000000002','cc000000-0000-4000-8000-000000000002','aal1'),
  ('cc100000-0000-4000-8000-000000000003','cc000000-0000-4000-8000-000000000003','aal1');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
values ('cc110000-0000-4000-8000-000000000001','cc100000-0000-4000-8000-000000000001','totp',now(),now());
insert into nuet_private.accounts(id) select id from auth.users where email like 'vocab-qa-%@example.invalid';
insert into nuet_private.user_roles(account_id,role) values ('cc000000-0000-4000-8000-000000000001','admin');
insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)
values ('cc000000-0000-4000-8000-000000000003','manual','local-premium-vocab-fixture','premium',now(),now()+interval '1 hour');

select set_config('fixture.word','{
  "term":"Local vocabulary fixture", "definition":"Definition after reveal", "translation":"Translation after reveal",
  "examples":[{"type":"text","data":"Example after reveal"}], "topic_id":null, "level":"easy", "access_tier":"free",
  "source":"Local synthetic fixture", "license":"Synthetic", "rights_confirmed":true,
  "contexts":[{
    "prompt_blocks":[{"type":"text","data":"Complete the ___ prompt."}],
    "options":[
      {"id":"cc600000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"first option"}]},
      {"id":"cc600000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"second option"}]}],
    "key":"cc600000-0000-4000-8000-000000000001",
    "explanation":[{"type":"text","data":"Explanation after context check"}]
  }]
}',true) is not null;

set local role authenticated;
set local "request.jwt.claims"='{"sub":"cc000000-0000-4000-8000-000000000001","session_id":"cc100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is(nuet_api.admin_stage_vocab_import(jsonb_build_array(current_setting('fixture.word')::jsonb||
  '{"rights_confirmed":false}'::jsonb),gen_random_uuid())#>>'{data,rows,0,errors,0}','RIGHTS_REQUIRED','import requires rights');
select is(nuet_api.admin_stage_vocab_import(jsonb_build_array(current_setting('fixture.word')::jsonb,
  current_setting('fixture.word')::jsonb),gen_random_uuid())#>>'{data,rows,1,errors,0}','DUPLICATE_TERM','import detects a duplicate term');
select set_config('fixture.batch',(nuet_api.admin_stage_vocab_import(jsonb_build_array(
  current_setting('fixture.word')::jsonb,current_setting('fixture.word')::jsonb||
  '{"term":"Premium vocabulary fixture","access_tier":"premium"}'::jsonb),gen_random_uuid())->'data')::text,true) is not null;
select is(current_setting('fixture.batch')::jsonb->>'valid','true','valid import is reviewed');
select set_config('fixture.words',(nuet_api.admin_commit_vocab_import(
  (current_setting('fixture.batch')::jsonb->>'id')::uuid,current_setting('fixture.batch')::jsonb->>'hash',gen_random_uuid())
  #>'{data,word_ids}')::text,true) is not null;
select is(jsonb_array_length(current_setting('fixture.words')::jsonb),2,'atomic import produces two drafts');
select is(nuet_api.admin_commit_vocab_import((current_setting('fixture.batch')::jsonb->>'id')::uuid,
  current_setting('fixture.batch')::jsonb->>'hash',gen_random_uuid())#>'{data,word_ids}',current_setting('fixture.words')::jsonb,
  'repeating import returns the same drafts');
select is(nuet_api.vocab_summary()#>>'{data,available}','0','drafts are absent from the student-facing summary');

do $$
declare word uuid; review jsonb; receipt jsonb;
begin
  for word in select value::uuid from jsonb_array_elements_text(current_setting('fixture.words')::jsonb) loop
    review:=nuet_api.admin_review_word(word,1,'publish','Publish isolated SQL fixture')->'data';
    receipt:=nuet_api.admin_apply_word_review((review->>'review_id')::uuid,review->>'manifest_hash',gen_random_uuid());
    if receipt->>'ok' is distinct from 'true' then raise exception 'Fixture publication failed: %',receipt#>>'{error,code}'; end if;
  end loop;
end $$;

set local "request.jwt.claims"='{"sub":"cc000000-0000-4000-8000-000000000002","session_id":"cc100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select nuet_api.account_bootstrap(gen_random_uuid())->>'ok' as bootstrap_free;
select is(nuet_api.admin_word_list()#>>'{error,code}','PERMISSION_DENIED','learner cannot open staff word drafts');
select ok(not has_schema_privilege('authenticated','nuet_private','usage'),'authenticated has no access to the private key schema');
select ok(not has_function_privilege('anon','nuet_api.get_dashboard()','execute'),'anonymous dashboard is denied');
select is(nuet_api.get_dashboard()#>'{data,practice,firstAccuracy}','null'::jsonb,'dashboard uses null when there is no practice evidence');
select is(nuet_api.get_analytics()#>'{data,practice,firstAccuracy}','null'::jsonb,'analytics uses null when there is no practice evidence');
select is(nuet_api.get_analytics(30)#>>'{error,code}','PLAN_REQUIRED','advanced filtering requires Premium');
select is(nuet_api.vocab_page()#>>'{data,items,0,term}','Local vocabulary fixture','catalog returns only published eligible words');
select is(jsonb_array_length(nuet_api.vocab_page()#>'{data,items}'),1,'Premium word is absent from the Free catalog');
select is(pg_temp.start_legacy_vocab('mixed',10,gen_random_uuid())#>>'{error,code}','PLAN_REQUIRED','Free may not start 10 minutes');
select set_config('fixture.session',(pg_temp.start_legacy_vocab('mixed',5,'cc700000-0000-4000-8000-000000000001')->'data')::text,true) is not null;
select set_config('fixture.session_id',current_setting('fixture.session')::jsonb->>'id',true) is not null;
select set_config('fixture.item_id',current_setting('fixture.session')::jsonb#>>'{items,0,itemId}',true) is not null;
select set_config('fixture.context_id',current_setting('fixture.session')::jsonb#>>'{items,0,context,id}',true) is not null;
select is((current_setting('fixture.session')::jsonb->>'deadline')::timestamptz-
  (current_setting('fixture.session')::jsonb->>'startedAt')::timestamptz,interval '5 minutes','server pins exactly five minutes');
select ok(current_setting('fixture.session') not like '%after reveal%' and current_setting('fixture.session') not like '%after context check%',
  'session payload hides definitions and context explanation');
select is(pg_temp.start_legacy_vocab('mixed',5,'cc700000-0000-4000-8000-000000000001')#>>'{data,id}',
  current_setting('fixture.session_id'),'start replay keeps the original session and quota');
select is(pg_temp.start_legacy_vocab('mixed',5,gen_random_uuid())#>>'{error,code}','ACTIVE_SESSION','one open vocabulary session per account');
select is(nuet_api.get_dashboard()#>>'{data,resume,vocab}',current_setting('fixture.session_id'),'dashboard uses the canonical resume ID');
select is(nuet_api.rate_recall(current_setting('fixture.session_id')::uuid,current_setting('fixture.item_id')::uuid,true,gen_random_uuid())
  #>>'{error,code}','VALIDATION_ERROR','recall cannot be saved before reveal');
select is(nuet_api.reveal_word(current_setting('fixture.session_id')::uuid,current_setting('fixture.item_id')::uuid,gen_random_uuid())
  #>>'{data,translation}','Translation after reveal','revealed definition belongs to the current pin');
select is(nuet_api.rate_recall(current_setting('fixture.session_id')::uuid,current_setting('fixture.item_id')::uuid,true,gen_random_uuid())
  #>>'{data,progress,mastered}','false','recall alone is not mastery');
select is(nuet_api.check_context(current_setting('fixture.session_id')::uuid,current_setting('fixture.item_id')::uuid,
  current_setting('fixture.context_id')::uuid,'cc600000-0000-4000-8000-000000000002','cc700000-0000-4000-8000-000000000002')
  #>>'{data,progress,mastered}','false','known with incorrect context does not master');
select is(nuet_api.check_context(current_setting('fixture.session_id')::uuid,current_setting('fixture.item_id')::uuid,
  current_setting('fixture.context_id')::uuid,'cc600000-0000-4000-8000-000000000002','cc700000-0000-4000-8000-000000000002')
  #>>'{data,correct}','false','repeat request returns original grade');
select is(nuet_api.check_context(current_setting('fixture.session_id')::uuid,current_setting('fixture.item_id')::uuid,
  current_setting('fixture.context_id')::uuid,'cc600000-0000-4000-8000-000000000001',gen_random_uuid())
  #>>'{error,code}','ALREADY_CHECKED','new request cannot overwrite the saved context grade');
select is(nuet_api.finish_vocab(current_setting('fixture.session_id')::uuid,gen_random_uuid())#>>'{data,result,contextAnswered}','1',
  'finish exposes the acknowledged count only');
select is(pg_temp.start_legacy_vocab('mixed',5,gen_random_uuid())#>>'{error,code}','QUOTA_EXCEEDED','second Free session is denied on the same service day');

set local "request.jwt.claims"='{"sub":"cc000000-0000-4000-8000-000000000003","session_id":"cc100000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}';
select nuet_api.account_bootstrap(gen_random_uuid())->>'ok' as bootstrap_premium;
select is(nuet_api.resume_vocab(current_setting('fixture.session_id')::uuid)#>>'{error,code}','NOT_FOUND','other accounts cannot resume the session');
select is(nuet_api.get_analytics(30)#>>'{data,days}','30','advanced time period works for Premium');
select is(nuet_api.vocab_summary()#>>'{data,mastered}','0','other account cannot see learner progress');
select set_config('fixture.paid',(pg_temp.start_legacy_vocab('context',10,gen_random_uuid())->'data')::text,true) is not null;
select is(jsonb_array_length(current_setting('fixture.paid')::jsonb->'items'),2,'Premium session includes both tiers');
select is(current_setting('fixture.paid')::jsonb#>'{items,0,term}','null'::jsonb,'context-only hides identifying term before grading');
select is(current_setting('fixture.paid')::jsonb#>'{items,1,context}','null'::jsonb,'snapshot hides context of other pins');
select is(nuet_api.check_context((current_setting('fixture.paid')::jsonb->>'id')::uuid,
  (current_setting('fixture.paid')::jsonb#>>'{items,0,itemId}')::uuid,
  (current_setting('fixture.paid')::jsonb#>>'{items,0,context,id}')::uuid,'cc600000-0000-4000-8000-000000000001',gen_random_uuid())
  #>>'{data,progress,mastered}','false','correct context without a recall rating does not master');
reset role;
update nuet_private.vocabulary_sessions set started_at=statement_timestamp()-interval '11 minutes',
  deadline_at=statement_timestamp()-interval '11 minutes'+make_interval(mins=>minutes)
  where id=(current_setting('fixture.paid')::jsonb->>'id')::uuid;
set local role authenticated;
select is(nuet_api.resume_vocab((current_setting('fixture.paid')::jsonb->>'id')::uuid)#>>'{data,status}','expired',
  'reconciliation expires the session without losing prior answers');
select is(nuet_api.finish_vocab((current_setting('fixture.paid')::jsonb->>'id')::uuid,gen_random_uuid())
  #>>'{data,result,contextCorrect}','1','expiry preserves the acknowledged grade');
select is(nuet_api.reveal_word((current_setting('fixture.paid')::jsonb->>'id')::uuid,
  (current_setting('fixture.paid')::jsonb#>>'{items,0,itemId}')::uuid,gen_random_uuid())#>>'{error,code}','SESSION_CLOSED','a late action is denied');

reset role;
create function pg_temp.review_occurrence(mode text,target_word uuid) returns jsonb language plpgsql as $$
declare
  snapshot jsonb; item jsonb; session_id uuid; item_id uuid; context_id uuid;
  result jsonb; response jsonb; replay uuid:=gen_random_uuid();
begin
  snapshot:=pg_temp.start_legacy_vocab(mode,5,gen_random_uuid())->'data';
  session_id:=(snapshot->>'id')::uuid;
  if session_id is null then raise exception 'Voucher fixture could not start'; end if;
  if target_word is not null and (snapshot#>>'{items,0,wordId}')::uuid<>target_word then
    snapshot:=nuet_api.advance_vocab(session_id,1,1,gen_random_uuid())->'data';
  end if;
  item:=snapshot->'items'->((snapshot->>'position')::integer);
  item_id:=(item->>'itemId')::uuid;
  context_id:=(item#>>'{context,id}')::uuid;
  response:=nuet_api.reveal_word(session_id,item_id,gen_random_uuid());
  if response->>'ok' is distinct from 'true' then raise exception 'Reveal failed: %',response#>>'{error,code}'; end if;
  response:=nuet_api.rate_recall(session_id,item_id,true,gen_random_uuid());
  if response->>'ok' is distinct from 'true' then raise exception 'Recall failed: %',response#>>'{error,code}'; end if;
  result:=nuet_api.check_context(session_id,item_id,context_id,'cc600000-0000-4000-8000-000000000001',replay);
  if result->>'ok' is distinct from 'true' then raise exception 'Context failed: %',result#>>'{error,code}'; end if;
  response:=nuet_api.check_context(session_id,item_id,context_id,'cc600000-0000-4000-8000-000000000001',replay);
  if result->'data' is distinct from response->'data' then raise exception 'Retry changed the canonical result'; end if;
  response:=nuet_api.finish_vocab(session_id,gen_random_uuid());
  if response->>'ok' is distinct from 'true' then raise exception 'Finish failed: %',response#>>'{error,code}'; end if;
  return result#>'{data,progress}'||jsonb_build_object('wordId',item->>'wordId');
end
$$;
grant execute on function pg_temp.review_occurrence(text,uuid) to authenticated;
set local role authenticated;
select set_config('fixture.mastery',pg_temp.review_occurrence('mixed',null)::text,true) is not null;
select set_config('fixture.mastered_word',current_setting('fixture.mastery')::jsonb->>'wordId',true) is not null;
select is(current_setting('fixture.mastery')::jsonb->>'consecutiveDueSuccesses','1','first confirmed mastery creates one interval');
select ok((current_setting('fixture.mastery')::jsonb->>'dueAt')::timestamptz between
  clock_timestamp()+interval '3 days' - interval '2 seconds' and clock_timestamp()+interval '3 days',
  'first confirmed mastery is due in three days');
select is(pg_temp.review_occurrence('mixed',current_setting('fixture.mastered_word')::uuid)->>'dueAt',
  current_setting('fixture.mastery')::jsonb->>'dueAt','an early successful repeat does not advance schedule');
reset role;

do $$
declare days integer; saved jsonb; outcome jsonb:='[]'; target_id uuid:=current_setting('fixture.mastered_word')::uuid;
begin
  foreach days in array array[7,14,30,30] loop
    update nuet_private.vocabulary_progress p set due_at=clock_timestamp()-interval '1 minute'
      where p.word_id=target_id and account_id='cc000000-0000-4000-8000-000000000003';
    execute 'set local role authenticated';
    saved:=pg_temp.review_occurrence('review',target_id);
    execute 'reset role';
    outcome:=outcome||jsonb_build_array(round(extract(epoch from ((saved->>'dueAt')::timestamptz-clock_timestamp()))/86400));
    if saved->>'wordId'<>target_id::text then raise exception 'Due selector chose another word'; end if;
  end loop;
  perform set_config('fixture.intervals',outcome::text,true);
end
$$;
select is(current_setting('fixture.intervals')::jsonb,'[7,14,30,30]'::jsonb,'later due reviews grow to 7, 14 and 30 days, then cap');
select is((select count(*) from nuet_private.vocabulary_events e join nuet_private.vocabulary_session_items i on i.id=e.session_item_id
  where i.word_id=current_setting('fixture.mastered_word')::uuid and e.account_id='cc000000-0000-4000-8000-000000000003'
    and e.event_kind='context'),6::bigint+((current_setting('fixture.paid')::jsonb#>>'{items,0,wordId}')=
      current_setting('fixture.mastered_word'))::integer,'grading retries leave one event for each authorized occurrence');

insert into nuet_private.questions(id,owner_kind) values('cc300000-0000-4000-8000-000000000001','bank');
insert into nuet_private.topics(id,subject_id,code,title)
select 'cc200000-0000-4000-8000-000000000001',id,'sql-analytics-fixture','Local analytics fixture' from nuet_private.subjects where code='math';
insert into nuet_private.question_versions(id,question_id,version_no,semantic_epoch,subject_id,topic_id,difficulty,prompt_blocks,option_blocks,
  explanation_blocks,source,license,rights_confirmed,access_tier,created_by)
select ('cc500000-0000-4000-8000-00000000000'||version)::uuid,'cc300000-0000-4000-8000-000000000001',
  version,version,id,'cc200000-0000-4000-8000-000000000001','easy','[{"type":"text","data":"Versioned analytics fixture"}]',
  '[{"id":"cc600000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"cc600000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]',
  '[{"type":"text","data":"Synthetic explanation"}]','Local SQL fixture','Synthetic',true,'free','cc000000-0000-4000-8000-000000000001'
from nuet_private.subjects cross join generate_series(1,2) version where code='math';
insert into nuet_private.question_keys(revision_id,correct_option_id)
select id,'cc600000-0000-4000-8000-000000000001' from nuet_private.question_versions where question_id='cc300000-0000-4000-8000-000000000001';
update nuet_private.question_versions set immutable_at=clock_timestamp() where question_id='cc300000-0000-4000-8000-000000000001';
update nuet_private.questions set status='published',live_revision_id='cc500000-0000-4000-8000-000000000001'
  where id='cc300000-0000-4000-8000-000000000001';

create function pg_temp.check_attempts(amount integer, first_correct boolean) returns void language plpgsql as $$
declare number integer; snapshot jsonb; session_id uuid; item_id uuid; revision_id uuid; choice uuid; result jsonb;
begin
  for number in 1..amount loop
    snapshot:=nuet_api.start_practice('bank',gen_random_uuid(),
      ordered_question_ids=>array['cc300000-0000-4000-8000-000000000001']::uuid[])#>'{data,session}';
    session_id:=(snapshot->>'sessionId')::uuid;
    item_id:=(snapshot#>>'{items,0,itemId}')::uuid;
    revision_id:=(snapshot#>>'{items,0,question,revisionId}')::uuid;
    choice:=case when number=1 and first_correct then 'cc600000-0000-4000-8000-000000000001'::uuid
      else 'cc600000-0000-4000-8000-000000000002'::uuid end;
    result:=nuet_api.check_practice_answer(session_id,item_id,revision_id,choice,1,gen_random_uuid());
    if result->>'ok' is distinct from 'true' then raise exception 'Fixture check failed: %',result#>>'{error,code}'; end if;
    result:=nuet_api.finish_practice(session_id,false,1,gen_random_uuid());
    if result->>'ok' is distinct from 'true' then raise exception 'Fixture finish failed: %',result#>>'{error,code}'; end if;
  end loop;
end
$$;
grant execute on function pg_temp.check_attempts(integer,boolean) to authenticated;
set local role authenticated;
select pg_temp.check_attempts(30,true);
select is(nuet_api.get_analytics()#>>'{data,practice,firstAccuracy}','100','twenty-nine repeats do not dilute the first attempt');
reset role;
update nuet_private.questions set live_revision_id='cc500000-0000-4000-8000-000000000002'
  where id='cc300000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.check_attempts(1,false);
select is(nuet_api.get_analytics()#>>'{data,practice,unique}','1','both semantic epochs count as one logical question');
select is(nuet_api.get_analytics()#>>'{data,practice,total}','31','every completed check counts once');
select is(nuet_api.get_analytics()#>>'{data,practice,firstAccuracy}','50','a new semantic epoch has independent first evidence');
select is(nuet_api.get_dashboard()#>>'{data,daily,completed}','1','daily goal counts distinct questions');
select is(nuet_api.get_analytics()#>>'{data,daily,6,checked}','31','the current service day bucket counts all checked attempts');
select is(nuet_api.get_analytics()#>>'{data,daily,6,first_count}','2','Daily accuracy counts each semantic epoch once');
select is(nuet_api.get_analytics()#>>'{data,daily,6,first_correct}','1','Daily accuracy excludes retry outcomes');
select is(nuet_api.get_analytics()#>>'{data,daily,5,first_count}','0','A day without evidence is available as a chart gap');
select is(nuet_api.get_analytics()#>>'{data,daily,5,checked}','0','the previous service day bucket remains empty');
select is(nuet_api.get_analytics(7,kind=>'fixed')#>'{data,practice,firstAccuracy}','null'::jsonb,
  'mode filters do not create evidence');

set local "request.jwt.claims"='{"sub":"cc000000-0000-4000-8000-000000000001","session_id":"cc100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select set_config('fixture.correction',(nuet_api.admin_correction_preview('cc500000-0000-4000-8000-000000000001',
  'cc600000-0000-4000-8000-000000000002','Fix the isolated analytics fixture')->'data')::text,true) is not null;
select is(nuet_api.admin_apply_correction((current_setting('fixture.correction')::jsonb->>'review_id')::uuid,
  current_setting('fixture.correction')::jsonb->>'manifest_hash',gen_random_uuid())->>'ok','true','staff can apply audited correction');
set local "request.jwt.claims"='{"sub":"cc000000-0000-4000-8000-000000000003","session_id":"cc100000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}';
select is(nuet_api.get_analytics()#>>'{data,practice,firstAccuracy}','0','analytics reads the effective first score after correction');
select is(nuet_api.get_dashboard()#>>'{data,practice,firstAccuracy}','0','dashboard uses the same effective history');
set local "request.jwt.claims"='{"sub":"cc000000-0000-4000-8000-000000000002","session_id":"cc100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.get_analytics()#>>'{data,practice,total}','0','corrections do not disclose another account history');
select * from finish();
rollback;
