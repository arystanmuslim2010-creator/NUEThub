begin;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,email,email_confirmed_at) values
  ('da000000-0000-4000-8000-000000000001','uat-vocab-admin@example.invalid',now()),
  ('da000000-0000-4000-8000-000000000002','uat-vocab-free@example.invalid',now()),
  ('da000000-0000-4000-8000-000000000003','uat-vocab-premium@example.invalid',now());
insert into auth.sessions(id,user_id,aal) values
  ('da100000-0000-4000-8000-000000000001','da000000-0000-4000-8000-000000000001','aal2'),
  ('da100000-0000-4000-8000-000000000002','da000000-0000-4000-8000-000000000002','aal1'),
  ('da100000-0000-4000-8000-000000000003','da000000-0000-4000-8000-000000000003','aal1');
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
values ('da110000-0000-4000-8000-000000000001','da100000-0000-4000-8000-000000000001','totp',
  now()-interval '45 minutes',now()-interval '45 minutes');
insert into nuet_private.accounts(id) select id from auth.users where email like 'uat-vocab-%@example.invalid';
insert into nuet_private.user_roles(account_id,role) values ('da000000-0000-4000-8000-000000000001','admin');
insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until)
values ('da000000-0000-4000-8000-000000000003','manual','uat-vocab-premium','premium',now(),now()+interval '1 hour');

set local role authenticated;
set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000001","session_id":"da100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
do $$
declare i integer; result jsonb;
begin
  for i in 1..4 loop
    result:=nuet_api.admin_save_word(jsonb_build_object(
      'term','UAT term '||i,'definition','Definition','translation','Translation',
      'examples','[{"type":"text","data":"An example."}]'::jsonb,'level','easy',
      'access_tier',case when i<=2 then 'free' else 'premium' end,'source','SQL UAT','license','Synthetic',
      'rights_confirmed',true,'contexts','[{
        "prompt_blocks":[{"type":"text","data":"Which word fits?"}],
        "options":[{"id":"da300000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
         {"id":"da300000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}],
        "key":"da300000-0000-4000-8000-000000000001","explanation":[{"type":"text","data":"Correct meaning."}]
      }]'::jsonb),0,gen_random_uuid());
    if result->>'ok'<>'true' then raise exception 'Fixture draft: %',result; end if;
    result:=nuet_api.publish_content('word',(result#>>'{data,id}')::uuid,1,gen_random_uuid());
    if result->>'ok'<>'true' then raise exception 'Fixture publication: %',result; end if;
  end loop;
end
$$;
select is((select count(*) from jsonb_array_elements(nuet_api.admin_word_list()#>'{data,items}') w
  where w->>'status'='published'),4::bigint,'AAL2 admin with aged MFA publishes standard words without a reason');

set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000002","session_id":"da100000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
select is(nuet_api.start_vocab('mixed',10,gen_random_uuid())#>>'{error,code}','PLAN_REQUIRED','Free keeps five-minute limit');
select is(nuet_api.start_vocab('context',5,gen_random_uuid())#>>'{error,code}','PLAN_REQUIRED','Free cannot request test-only access');
select is(nuet_api.vocab_practice_counts()#>>'{error,code}','PLAN_REQUIRED','Free cannot read premium Practice filter counts');
select is(nuet_api.start_vocab_practice(5,array['new'],gen_random_uuid())#>>'{error,code}',
  'PLAN_REQUIRED','Filtered Practice retains plan checks');
select set_config('fixture.free',(nuet_api.start_vocab('mixed',5,gen_random_uuid())->'data')::text,true) is not null;
select is(current_setting('fixture.free')::jsonb->>'flow','recall','Free starts a server-controlled recall flow');
select is(jsonb_array_length(current_setting('fixture.free')::jsonb->'items'),2,'Free sees only eligible words');
select is(current_setting('fixture.free')::jsonb#>'{items,0,context}','null'::jsonb,'No context material in the Free response');
select is(nuet_api.advance_vocab((current_setting('fixture.free')::jsonb->>'id')::uuid,1,1,gen_random_uuid())#>>'{error,code}',
  'VALIDATION_ERROR','Free cannot bypass rating by manually advancing');
select is(nuet_api.reveal_word((current_setting('fixture.free')::jsonb->>'id')::uuid,
  (current_setting('fixture.free')::jsonb#>>'{items,0,itemId}')::uuid,gen_random_uuid())->>'ok','true','Free reveal');
select is(nuet_api.rate_recall((current_setting('fixture.free')::jsonb->>'id')::uuid,
  (current_setting('fixture.free')::jsonb#>>'{items,0,itemId}')::uuid,true,'da400000-0000-4000-8000-000000000001')
  #>>'{data,progress,status}','known','Free known status is server-side');
select is(nuet_api.rate_recall((current_setting('fixture.free')::jsonb->>'id')::uuid,
  (current_setting('fixture.free')::jsonb#>>'{items,0,itemId}')::uuid,true,'da400000-0000-4000-8000-000000000001')
  #>>'{data,progress,status}','known','Identical retry does not move twice');
select set_config('fixture.free2',(nuet_api.resume_vocab()->'data')::text,true) is not null;
select is(current_setting('fixture.free2')::jsonb->>'position','1','Free rating advances automatically and resumes on the next card');
select is(nuet_api.reveal_word((current_setting('fixture.free2')::jsonb->>'id')::uuid,
  (current_setting('fixture.free2')::jsonb#>>'{items,1,itemId}')::uuid,gen_random_uuid())->>'ok','true','Free second reveal');
select is(nuet_api.rate_recall((current_setting('fixture.free2')::jsonb->>'id')::uuid,
  (current_setting('fixture.free2')::jsonb#>>'{items,1,itemId}')::uuid,false,gen_random_uuid())
  #>>'{data,progress,status}','still_learning','Free Still learning is persisted');
select is(nuet_api.resume_vocab((current_setting('fixture.free2')::jsonb->>'id')::uuid)#>>'{data,status}',
  'completed','Last Free rating completes the session without an interstitial');
select is((select count(*) from jsonb_array_elements(nuet_api.vocab_page()#>'{data,items}') w where w->>'learning_status'='known'),
  1::bigint,'Fresh reads show persisted vocabulary state');
select is(nuet_api.vocab_summary()#>>'{data,mastered}','0','Recall alone does not master a word');
select is(nuet_api.start_vocab('mixed',5,gen_random_uuid())#>>'{error,code}','QUOTA_EXCEEDED','Free daily quota is unchanged');

set local "request.jwt.claims"='{"sub":"da000000-0000-4000-8000-000000000003","session_id":"da100000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}';
select nuet_api.account_bootstrap(gen_random_uuid())->>'ok' as bootstrap_premium;
select is(nuet_api.resume_vocab((current_setting('fixture.free2')::jsonb->>'id')::uuid)#>>'{error,code}','NOT_FOUND','Other accounts cannot read the Free session');
select set_config('fixture.cards',(nuet_api.start_vocab('cards',5,gen_random_uuid())->'data')::text,true) is not null;
select is(current_setting('fixture.cards')::jsonb->>'flow','recall','Premium Flashcards stays in recall mode');
select is(nuet_api.finish_vocab((current_setting('fixture.cards')::jsonb->>'id')::uuid,gen_random_uuid())->>'ok',
  'true','Premium can finish the cards-only session');
select set_config('fixture.premium',(nuet_api.start_vocab('mixed',10,gen_random_uuid())->'data')::text,true) is not null;
select is(current_setting('fixture.premium')::jsonb->>'flow','phased','Premium uses server-controlled two-phase flow');
select is(current_setting('fixture.premium')::jsonb->>'phase','recall','Recall is issued first');
select is(current_setting('fixture.premium')::jsonb#>'{items,0,context}','null'::jsonb,'No test prompts before learning');
select is(nuet_api.check_context((current_setting('fixture.premium')::jsonb->>'id')::uuid,
  (current_setting('fixture.premium')::jsonb#>>'{items,0,itemId}')::uuid,gen_random_uuid(),gen_random_uuid(),gen_random_uuid())
  #>>'{error,code}','PERMISSION_DENIED','Direct API test attempt cannot bypass recall phase');

do $$
declare snap jsonb:=current_setting('fixture.premium')::jsonb; id uuid:=(snap->>'id')::uuid; i integer;
  item jsonb; result jsonb;
begin
  for i in 0..3 loop
    if snap->>'phase'<>'recall' or (snap->>'position')::int<>i or snap->'items'->i->'context'<>'null'::jsonb then
      raise exception 'Started the test before the last rated card';
    end if;
    item:=snap->'items'->i;
    result:=nuet_api.reveal_word(id,(item->>'itemId')::uuid,gen_random_uuid());
    if result->>'ok'<>'true' then raise exception 'Could not reveal: %',result; end if;
    result:=nuet_api.rate_recall(id,(item->>'itemId')::uuid,i<2,gen_random_uuid());
    if result->>'ok'<>'true' then raise exception 'Could not rate: %',result; end if;
    snap:=nuet_api.resume_vocab(id)->'data';
  end loop;
  perform set_config('fixture.test',snap::text,true);
end
$$;
select is(current_setting('fixture.test')::jsonb->>'phase','test','Last card advances to the final test');
select is(current_setting('fixture.test')::jsonb->>'position','0','Final test starts at the first pinned word');
select is(current_setting('fixture.test')::jsonb#>'{items,0,revealed}','null'::jsonb,'Final test does not disclose flashcard meanings');
select is(nuet_api.advance_vocab((current_setting('fixture.test')::jsonb->>'id')::uuid,1,
  (current_setting('fixture.test')::jsonb->>'revision')::bigint,gen_random_uuid())#>>'{error,code}',
  'VALIDATION_ERROR','Cannot skip unchecked prompts');

do $$
declare snap jsonb:=current_setting('fixture.test')::jsonb; id uuid:=(snap->>'id')::uuid; i integer;
  item jsonb; result jsonb; choices uuid[]:=array[
    'da300000-0000-4000-8000-000000000001','da300000-0000-4000-8000-000000000002']::uuid[];
begin
  for i in 0..3 loop
    item:=snap->'items'->i;
    result:=nuet_api.check_context(id,(item->>'itemId')::uuid,(item#>>'{context,id}')::uuid,choices[1+i%2],gen_random_uuid());
    if result->>'ok'<>'true' then raise exception 'Could not check: %',result; end if;
    if (result#>>'{data,progress,mastered}')::boolean then raise exception 'A first test answer marked a new word mastered'; end if;
    snap:=case when i=3 then nuet_api.finish_vocab(id,gen_random_uuid())->'data'
      else nuet_api.advance_vocab(id,i+1,(snap->>'revision')::bigint,gen_random_uuid())->'data' end;
  end loop;
  perform set_config('fixture.results',snap::text,true);
end
$$;
select is((select jsonb_agg(outcome->>'status') from jsonb_array_elements(current_setting('fixture.results')::jsonb#>'{result,outcomes}') outcome),
  '["known","needs_review","learned","still_learning"]'::jsonb,'Recall and correctness map to the four agreed statuses');
select is(nuet_api.get_dashboard()#>>'{data,vocab,learned}','2','Dashboard counts known and learned from confirmed results');
select is(nuet_api.get_analytics()#>>'{data,vocab,mastered}','0','Analytics separates a single correct answer from long-term mastery');
reset role;
update nuet_private.vocabulary_progress set due_at=now()-interval '1 minute'
  where account_id='da000000-0000-4000-8000-000000000003' and learning_status='known';
set local role authenticated;
select set_config('fixture.due_review',(nuet_api.start_vocab('review',5,gen_random_uuid())->'data')::text,true) is not null;
select is(jsonb_array_length(current_setting('fixture.due_review')::jsonb->'items'),1,'Review selects the due word');
select nuet_api.reveal_word((current_setting('fixture.due_review')::jsonb->>'id')::uuid,
  (current_setting('fixture.due_review')::jsonb#>>'{items,0,itemId}')::uuid,gen_random_uuid())->>'ok' as revealed_due;
select nuet_api.rate_recall((current_setting('fixture.due_review')::jsonb->>'id')::uuid,
  (current_setting('fixture.due_review')::jsonb#>>'{items,0,itemId}')::uuid,false,gen_random_uuid())->>'ok' as rated_due;
select set_config('fixture.due_test',(nuet_api.resume_vocab()->'data')::text,true) is not null;
select set_config('fixture.due_outcome',(nuet_api.check_context(
  (current_setting('fixture.due_test')::jsonb->>'id')::uuid,(current_setting('fixture.due_test')::jsonb#>>'{items,0,itemId}')::uuid,
  (current_setting('fixture.due_test')::jsonb#>>'{items,0,context,id}')::uuid,'da300000-0000-4000-8000-000000000001',
  gen_random_uuid())#>'{data,progress}')::text,true) is not null;
select is(current_setting('fixture.due_outcome')::jsonb->>'status','learned','Verified recall result uses the current pairing');
select is(current_setting('fixture.due_outcome')::jsonb->>'consecutiveDueSuccesses','2',
  'A second correct answer when due advances review even after a low self-rating');
select ok((current_setting('fixture.due_outcome')::jsonb->>'dueAt')::timestamptz between
  now()+interval '7 days' and clock_timestamp()+interval '7 days','Second verified review is scheduled seven days out');
select is(nuet_api.get_analytics()#>>'{data,vocab,mastered}','1','Mastery appears after spaced verified evidence');
select is(nuet_api.finish_vocab((current_setting('fixture.due_test')::jsonb->>'id')::uuid,gen_random_uuid())->>'ok',
  'true','The review is completed before the next deck');
select is(nuet_api.vocab_practice_counts()->'data',
  '{"learned":2,"needs_review":1,"still_learning":1}'::jsonb,'Practice counts use exclusive current progress states');
select is(nuet_api.start_vocab_practice(5,array[]::text[],gen_random_uuid())#>>'{error,code}',
  'VALIDATION_ERROR','An empty filter never falls back to All');
select is(nuet_api.start_vocab_practice(5,array['other'],gen_random_uuid())#>>'{error,code}',
  'VALIDATION_ERROR','Unknown categories are rejected');
select is(nuet_api.start_vocab_practice(5,array['new'],gen_random_uuid())#>>'{error,code}',
  'INSUFFICIENT_POOL','No matching words never falls back to another category');
select set_config('fixture.filtered',(nuet_api.start_vocab_practice(5,array['still_learning','needs_review'],
  'da400000-0000-4000-8000-000000000002')->'data')::text,true) is not null;
select is(jsonb_array_length(current_setting('fixture.filtered')::jsonb->'items'),2,'Practice selects the union before pinning');
select is(current_setting('fixture.filtered')::jsonb#>'{items,0,context}','null'::jsonb,'Filtered queue still begins with private recall');
select is(nuet_api.start_vocab_practice(5,array['needs_review','still_learning'],
  'da400000-0000-4000-8000-000000000002')#>>'{data,id}',current_setting('fixture.filtered')::jsonb->>'id',
  'Retry with reordered filters resumes the pinned queue');
select is(nuet_api.start_vocab_practice(5,array['learned'],
  'da400000-0000-4000-8000-000000000002')#>>'{error,code}','IDEMPOTENCY_CONFLICT',
  'Changed filters cannot reuse a request ID');
select is(nuet_api.start_vocab_practice(5,array['learned'],gen_random_uuid())#>>'{error,code}','ACTIVE_SESSION',
  'Changing filters cannot replace an active queue');
select ok(not has_function_privilege('anon','nuet_api.vocab_practice_counts()','execute'),
  'Practice counts require authentication');
reset role;
select ok(not has_function_privilege('authenticated','nuet_private.issue_vocab(text,integer,uuid,boolean,text[])','execute'),
  'Learners cannot call the internal pinned queue issuer');
select * from finish();
rollback;
