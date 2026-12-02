begin;
set local search_path = public, extensions;
select plan(13);

insert into auth.users(id,email,email_confirmed_at)
values ('f0000000-0000-4000-8000-000000000001','bank-load-fixture@example.invalid',now());
insert into auth.sessions(id,user_id)
values ('f1000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000001');
insert into nuet_private.accounts(id) values ('f0000000-0000-4000-8000-000000000001');
insert into nuet_private.topics(id,subject_id,code,title)
select 'f2000000-0000-4000-8000-000000000001',id,'sql-load-fixture','Local synthetic load topic'
from nuet_private.subjects where code = 'math';

create temporary table load_fixture (ordinal integer primary key, identity uuid not null, version uuid not null) on commit drop;
insert into load_fixture select ordinal, gen_random_uuid(), gen_random_uuid() from generate_series(1,10000) ordinal;
insert into nuet_private.questions(id,owner_kind)
select identity,'bank' from load_fixture order by ordinal;
insert into nuet_private.question_versions(id,question_id,version_no,semantic_epoch,subject_id,topic_id,difficulty,
  prompt_blocks,option_blocks,explanation_blocks,source,license,rights_confirmed,access_tier,created_by)
select f.version,f.identity,1,1,t.subject_id,t.id,case when ordinal % 2 = 0 then 'easy' else 'hard' end,
  jsonb_build_array(jsonb_build_object('type','text','data',
    case when ordinal <= 5000 then 'samplevisible' else 'samplehidden' end || ' ' || ordinal::text)),
  '[{"id":"f6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
    {"id":"f6000000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]',
  '[{"type":"text","data":"Local synthetic explanation"}]',
  'SQL load test','Synthetic',true,case when ordinal <= 5000 then 'free' else 'premium' end,'f0000000-0000-4000-8000-000000000001'
from load_fixture f cross join nuet_private.topics t where t.id = 'f2000000-0000-4000-8000-000000000001';
insert into nuet_private.question_keys(revision_id,correct_option_id)
select version,'f6000000-0000-4000-8000-000000000002' from load_fixture;
update nuet_private.question_versions v set immutable_at = clock_timestamp() from load_fixture f where v.id = f.version;
update nuet_private.questions q set live_revision_id = f.version, status = 'published' from load_fixture f where q.id = f.identity;
analyze nuet_private.questions;
analyze nuet_private.question_versions;
select set_config('fixture.load_1', identity::text, true) is not null from load_fixture where ordinal = 1;
select set_config('fixture.load_101', identity::text, true) is not null from load_fixture where ordinal = 101;

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"f0000000-0000-4000-8000-000000000001","session_id":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('fixture.load_start',clock_timestamp()::text,true) is not null;
select set_config('fixture.load_page',(nuet_api.bank_page(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  page_size => 100)->'data')::text,true) is not null;
select diag('10k rows, first page milliseconds: ' || round(extract(epoch from clock_timestamp() -
  current_setting('fixture.load_start')::timestamptz)::numeric * 1000, 1));
select is(current_setting('fixture.load_page')::jsonb->>'total','10000','exact safe metadata count over 10k questions');
select is(jsonb_array_length(current_setting('fixture.load_page')::jsonb->'items'),100,'response remains capped at requested page size');
select is(current_setting('fixture.load_page')::jsonb #>> '{items,0,id}',current_setting('fixture.load_1'),'first page is in bank number order');
select is(nuet_api.bank_page(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  after_bank_number => (current_setting('fixture.load_page')::jsonb #>> '{next_cursor,bankNumber}')::bigint,
  after_id => (current_setting('fixture.load_page')::jsonb #>> '{next_cursor,id}')::uuid,page_size => 100) #>> '{data,items,0,id}',
  current_setting('fixture.load_101'),'next page begins at row 101');
select is(nuet_api.bank_facets(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  difficulty => 'hard') #>> '{data,total}', '5000','difficulty facet counts are exact');
select is(nuet_api.bank_facets(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  search => 'samplevisible') #>> '{data,total}','5000','search counts accessible matches');
select is(nuet_api.bank_facets(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  search => 'samplehidden') #>> '{data,total}','0','search does not expose protected text or counts');
select is(current_setting('fixture.load_page')::jsonb #> '{facets,statuses}',
  '{"unseen":10000}'::jsonb,'counts include unseen across the full matching catalogue');
reset role;
select ok(not has_table_privilege('authenticated','nuet_private.bank_catalog_counts','select'),
  'aggregate table is not directly accessible');

update nuet_private.questions set status = 'archived'
where id = current_setting('fixture.load_1')::uuid;
set local role authenticated;
select is(nuet_api.bank_page(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  difficulty => 'hard') #>> '{data,total}', '4999', 'archive removes the question from the exact totals');
reset role;
update nuet_private.questions set status = 'published'
where id = current_setting('fixture.load_1')::uuid;
set local role authenticated;
select is(nuet_api.bank_page(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[],
  difficulty => 'hard') #>> '{data,total}', '5000', 'restoring the question restores the exact total');
reset role;
update nuet_private.topics set status = 'archived' where id = 'f2000000-0000-4000-8000-000000000001';
set local role authenticated;
select is(nuet_api.bank_page(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[]) #>> '{data,total}',
  '0', 'live taxonomy state governs totals');
select is(nuet_api.bank_page(topic_ids => array['f2000000-0000-4000-8000-000000000001']::uuid[]) #> '{data,facets,statuses}',
  '{}'::jsonb, 'empty results have empty status facets');
reset role;
select * from finish();
rollback;
