begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

insert into auth.users(id, email, email_confirmed_at) values
  ('a0000000-0000-4000-8000-000000000001', 'content-author@example.invalid', now());
insert into nuet_private.accounts(id) values ('a0000000-0000-4000-8000-000000000001');

insert into nuet_private.topics(id, subject_id, code, title)
select 'a1000000-0000-4000-8000-000000000001', id, 'sql-test-root', 'Synthetic topic'
from nuet_private.subjects where code = 'math';
insert into nuet_private.topics(id, subject_id, parent_id, code, title)
select 'a1000000-0000-4000-8000-000000000002', subject_id, id, 'sql-test-child', 'Synthetic child'
from nuet_private.topics where id = 'a1000000-0000-4000-8000-000000000001';

insert into nuet_private.paths(id, subject_id, title)
select 'a2000000-0000-4000-8000-000000000001', id, 'Synthetic path'
from nuet_private.subjects where code = 'math';
insert into nuet_private.stages(id, path_id) values
  ('a3000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001');
insert into nuet_private.mock_papers(id, kind) values ('a4000000-0000-4000-8000-000000000001', 'thinking');

insert into nuet_private.questions(id, owner_kind, stage_id) values
  ('a5000000-0000-4000-8000-000000000001', 'bank', null),
  ('a5000000-0000-4000-8000-000000000002', 'bank', null),
  ('a5000000-0000-4000-8000-000000000003', 'stage', 'a3000000-0000-4000-8000-000000000001');
insert into nuet_private.questions(id, owner_kind, mock_paper_id, mock_section_code) values
  ('a5000000-0000-4000-8000-000000000004', 'mock', 'a4000000-0000-4000-8000-000000000001', 'ctps');

create function pg_temp.make_version(identity uuid, version_id uuid, subject text, topic uuid, rights boolean default true)
returns void language sql set search_path = '' as $$
  insert into nuet_private.question_versions
    (id, question_id, version_no, semantic_epoch, subject_id, topic_id, difficulty, prompt_blocks,
      option_blocks, explanation_blocks, source, license, rights_confirmed, access_tier, created_by)
  select version_id, identity, 1, 1, id, topic, 'easy',
    '[{"type":"text","data":"Synthetic prompt"}]',
    '[{"id":"a6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
      {"id":"a6000000-0000-4000-8000-000000000002","blocks":[{"type":"text","data":"B"}]}]',
    '[{"type":"text","data":"Synthetic explanation"}]', 'Local test', 'Synthetic fixture', rights, 'free',
    'a0000000-0000-4000-8000-000000000001'
  from nuet_private.subjects where code = subject
$$;

select results_eq(
  $$select s.code, s.required_count, s.duration_seconds from nuet_private.exam_format_sections s
     join nuet_private.exam_formats f on f.id = s.format_id where f.code = 'nuet' and f.version = 1 order by s.position$$,
  $$values ('math'::text, 30, 3600), ('ctps'::text, 30, 3600)$$, 'v1 pins math and CTPS sections');
select throws_ok($$update nuet_private.exam_format_sections set required_count = 31$$,
  '23514', 'Published exam sections are immutable', 'section specifications cannot change in place');
select throws_ok($$update nuet_private.exam_formats set title = 'Changed' where code = 'nuet'$$,
  '23514', 'Exam format requires sections and a published format is immutable', 'format is frozen');
select throws_ok($$update nuet_private.subjects set code = 'ct', exam_section_code = 'ctps' where code = 'math'$$,
  '23514', 'Subject identity and section are immutable', 'subject to section mapping is stable');
select throws_ok($$update nuet_private.topics set parent_id = 'a1000000-0000-4000-8000-000000000002'
  where id = 'a1000000-0000-4000-8000-000000000001'$$,
  '23514', 'Topic ancestry cannot contain a cycle', 'cannot make a parent its own descendant');
select throws_ok($$insert into nuet_private.topics(subject_id, parent_id, code, title)
  select id, 'a1000000-0000-4000-8000-000000000001', 'cross-subject', 'Invalid' from nuet_private.subjects where code = 'ct'$$,
  '23503', null, 'cannot parent a topic in a different subject');

select ok((select min(bank_number) < max(bank_number) from nuet_private.questions
  where id in ('a5000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000002')),
  'banks receive distinct sequence numbers');
select is((select count(bank_number) from nuet_private.questions
  where id in ('a5000000-0000-4000-8000-000000000003','a5000000-0000-4000-8000-000000000004')),
  0::bigint, 'stage and mock questions have no bank number');
select throws_ok($$insert into nuet_private.questions(owner_kind,bank_number) values ('bank', 10)$$,
  '23514', 'Bank number is allocated by the server', 'an explicit bank number is refused');
select throws_ok($$update nuet_private.questions set bank_number = bank_number + 100000 where id = 'a5000000-0000-4000-8000-000000000001'$$,
  '23514', 'Question identity, owner and number are immutable', 'bank number stays stable');
select throws_ok($$update nuet_private.questions set owner_kind = 'bank' where id = 'a5000000-0000-4000-8000-000000000003'$$,
  '23514', 'Question identity, owner and number are immutable', 'no stage to bank reassignment');
select throws_ok($$delete from nuet_private.questions where id = 'a5000000-0000-4000-8000-000000000001'$$,
  '23514', 'Question identities must be archived', 'numbers cannot be reused by deleting an identity');
select throws_ok($$insert into nuet_private.questions(owner_kind, stage_id) values ('bank', 'a3000000-0000-4000-8000-000000000001')$$,
  '23514', null, 'a bank question cannot have a stage owner');
select throws_ok($$insert into nuet_private.questions(owner_kind, mock_paper_id, mock_section_code)
  values ('mock', 'a4000000-0000-4000-8000-000000000001', 'math')$$,
  '23514', 'Question section is incompatible with mock paper', 'a thinking paper cannot own a math item');

select ok(nuet_private.valid_safe_blocks($json$[{"type":"math","data":"x^2 < 5"},
  {"type":"image","data":{"assetId":"aaaaaaaa-0000-4000-8000-000000000001","alt":"Synthetic diagram"}},
  {"type":"table","data":[["A","B"],["1","2"]]}]$json$), 'typed math, image and rectangular table are valid');
select ok(not nuet_private.valid_safe_blocks('[{"type":"text","data":"<script>ignored</script>"}]'), 'HTML is rejected');
select ok(not nuet_private.valid_safe_blocks($json$[{"type":"math","data":"\\href{https://example.invalid}{x}"}]$json$),
  'math cannot contain a URL command');
select ok(not nuet_private.valid_safe_blocks('[{"type":"image","data":{"assetId":"a","alt":"a","url":"https://example.invalid"}}]'),
  'arbitrary image URLs are rejected');
select ok(not nuet_private.valid_safe_blocks('[{"type":"table","data":[["A"],["B","C"]]}]'), 'ragged table is rejected');
select ok(not nuet_private.valid_question_options('[{"id":"a6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"A"}]},
  {"id":"a6000000-0000-4000-8000-000000000001","blocks":[{"type":"text","data":"B"}]}]'), 'option IDs must be distinct');
select throws_ok($$select pg_temp.make_version('a5000000-0000-4000-8000-000000000001',
  'a7000000-0000-4000-8000-000000000001', 'math', null)$$,
  '23514', 'Question classification conflicts with its owner', 'bank requires a topic');
select throws_ok($$select pg_temp.make_version('a5000000-0000-4000-8000-000000000001',
  'a7000000-0000-4000-8000-000000000001', 'ct', 'a1000000-0000-4000-8000-000000000001')$$,
  '23503', null, 'bank subject and topic must match');
select throws_ok($$select pg_temp.make_version('a5000000-0000-4000-8000-000000000003',
  'a7000000-0000-4000-8000-000000000003', 'ct', null)$$,
  '23514', 'Question classification conflicts with its owner', 'stage revision must match path subject');
select throws_ok($$select pg_temp.make_version('a5000000-0000-4000-8000-000000000004',
  'a7000000-0000-4000-8000-000000000004', 'math', null)$$,
  '23514', 'Question classification conflicts with its owner', 'mock revision must match section');

do $$begin
  perform pg_temp.make_version('a5000000-0000-4000-8000-000000000001',
    'a7000000-0000-4000-8000-000000000001', 'math', 'a1000000-0000-4000-8000-000000000001');
  perform pg_temp.make_version('a5000000-0000-4000-8000-000000000002',
    'a7000000-0000-4000-8000-000000000002', 'math', 'a1000000-0000-4000-8000-000000000001', false);
end$$;
select throws_ok($$insert into nuet_private.question_keys(revision_id, correct_option_id)
  values ('a7000000-0000-4000-8000-000000000001','a6000000-0000-4000-8000-000000000003')$$,
  '23514', 'Assessment key must select an option of the draft revision', 'cannot select a nonexistent option');
select throws_ok($$update nuet_private.question_versions set immutable_at = now()
  where id = 'a7000000-0000-4000-8000-000000000001'$$,
  '23514', 'Question publication requires approved rights, explanation, key and ready assets', 'a missing key blocks publication');
insert into nuet_private.question_keys(revision_id, correct_option_id) values
  ('a7000000-0000-4000-8000-000000000001','a6000000-0000-4000-8000-000000000001'),
  ('a7000000-0000-4000-8000-000000000002','a6000000-0000-4000-8000-000000000001');
select throws_ok($$update nuet_private.question_versions set immutable_at = now()
  where id = 'a7000000-0000-4000-8000-000000000002'$$,
  '23514', 'Question publication requires approved rights, explanation, key and ready assets', 'unconfirmed rights block publication');

update nuet_private.question_versions set immutable_at = now() where id = 'a7000000-0000-4000-8000-000000000001';
update nuet_private.questions set live_revision_id = 'a7000000-0000-4000-8000-000000000001', status = 'published'
  where id = 'a5000000-0000-4000-8000-000000000001';
select throws_ok($$update nuet_private.questions set live_revision_id = 'a7000000-0000-4000-8000-000000000001'
  where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '23514', 'Live revision must be a published snapshot of this question', 'cannot point at another question revision');
select throws_ok($$update nuet_private.question_versions set difficulty = 'medium'
  where id = 'a7000000-0000-4000-8000-000000000001'$$,
  '23514', 'Question snapshots are append-only', 'published revision cannot be edited');
select throws_ok($$update nuet_private.question_keys set correct_option_id = 'a6000000-0000-4000-8000-000000000002'
  where revision_id = 'a7000000-0000-4000-8000-000000000001'$$,
  '23514', 'Assessment keys are append-only', 'pinned assessment key cannot be edited');
select ok(not has_table_privilege('authenticated', 'nuet_private.question_keys', 'SELECT')
  and not has_table_privilege('anon', 'nuet_private.question_versions', 'SELECT')
  and not has_sequence_privilege('authenticated', 'nuet_private.bank_number_counter', 'UPDATE'),
  'untrusted API roles cannot read snapshots/keys or alter the sequence');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'nuet_private' and c.relkind = 'r' and not c.relrowsecurity),
  0::bigint, 'all private tables have RLS enabled');

select * from finish();
rollback;
