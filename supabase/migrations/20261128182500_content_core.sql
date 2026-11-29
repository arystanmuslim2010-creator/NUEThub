begin;

create table nuet_private.exam_formats (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[a-z][a-z0-9_-]{0,39}$'),
  version integer not null check (version > 0),
  title text not null check (length(btrim(title)) between 1 and 140),
  effective_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_by uuid references nuet_private.accounts(id) on delete restrict,
  unique (code, version)
);

create table nuet_private.exam_format_sections (
  id uuid primary key default gen_random_uuid(),
  format_id uuid not null references nuet_private.exam_formats(id) on delete restrict,
  code text not null check (code in ('math', 'ctps')),
  position smallint not null check (position > 0),
  required_count integer not null check (required_count > 0),
  duration_seconds integer not null check (duration_seconds > 0),
  unique (format_id, code),
  unique (format_id, position)
);

create table nuet_private.subjects (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code in ('math', 'ct', 'ps')),
  title text not null check (length(btrim(title)) between 1 and 100),
  ordering smallint not null check (ordering > 0),
  active boolean not null default true,
  exam_section_code text not null,
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  check (exam_section_code = case code when 'math' then 'math' else 'ctps' end)
);

create table nuet_private.topics (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references nuet_private.subjects(id) on delete restrict,
  parent_id uuid,
  code text not null check (code ~ '^[a-z][a-z0-9_-]{0,79}$'),
  title text not null check (length(btrim(title)) between 1 and 140),
  ordering smallint not null default 1 check (ordering > 0),
  status text not null default 'active' check (status in ('active', 'archived')),
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (subject_id, code),
  unique (subject_id, id),
  foreign key (subject_id, parent_id) references nuet_private.topics(subject_id, id) on delete restrict
);
create index topics_catalog_idx on nuet_private.topics (subject_id, status, ordering, id);

create function nuet_private.validate_taxonomy_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'subjects' then
    if (new.id, new.code, new.exam_section_code) is distinct from (old.id, old.code, old.exam_section_code) then
      raise exception 'Subject identity and section are immutable' using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if (new.id, new.subject_id) is distinct from (old.id, old.subject_id) then
      raise exception 'Topic identity and subject are immutable' using errcode = '23514';
    end if;
    if new.parent_id is not distinct from old.parent_id then
      return new;
    end if;
  end if;
  if new.parent_id is not null then
    -- Serializes reparenting of different rows in the same tree.
    perform 1 from nuet_private.subjects where id = new.subject_id for update;
    if new.id = new.parent_id or exists (
      with recursive ancestors(id, parent_id) as (
        select id, parent_id from nuet_private.topics where id = new.parent_id
        union
        select topic.id, topic.parent_id from nuet_private.topics topic join ancestors on topic.id = ancestors.parent_id
      )
      select 1 from ancestors where id = new.id
    ) then
      raise exception 'Topic ancestry cannot contain a cycle' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger subjects_identity before update on nuet_private.subjects
  for each row execute function nuet_private.validate_taxonomy_identity();
create trigger topics_identity before insert or update on nuet_private.topics
  for each row execute function nuet_private.validate_taxonomy_identity();

create function nuet_private.protect_exam_format() returns trigger
language plpgsql set search_path = '' as $$
declare
  parent_status text;
begin
  if tg_table_name = 'exam_formats' then
    if tg_op = 'INSERT' then
      if new.status = 'draft' then return new; end if;
    elsif old.status = 'draft' then
      if tg_op = 'DELETE' then return old; end if;
      if new.id = old.id and (new.status = 'draft' or exists (
        select 1 from nuet_private.exam_format_sections where format_id = new.id
      )) then return new; end if;
    end if;
    raise exception 'Exam format requires sections and a published format is immutable' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.format_id <> old.format_id then
    raise exception 'Exam section format cannot change' using errcode = '23514';
  end if;
  select status into parent_status from nuet_private.exam_formats
    where id = case when tg_op = 'DELETE' then old.format_id else new.format_id end for update;
  if parent_status = 'published' then
    raise exception 'Published exam sections are immutable' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
create trigger exam_format_immutable before insert or update or delete on nuet_private.exam_formats
  for each row execute function nuet_private.protect_exam_format();
create trigger exam_format_section_immutable before insert or update or delete on nuet_private.exam_format_sections
  for each row execute function nuet_private.protect_exam_format();

with format as (
  insert into nuet_private.exam_formats (code, version, title, effective_at)
    values ('nuet', 1, 'NUET v1', statement_timestamp())
    returning id
)
insert into nuet_private.exam_format_sections (format_id, code, position, required_count, duration_seconds)
select format.id, spec.code, spec.position, 30, 3600
from format cross join (values ('math', 1), ('ctps', 2)) spec(code, position);
update nuet_private.exam_formats set status = 'published' where code = 'nuet' and version = 1;

insert into nuet_private.subjects (code, title, ordering, exam_section_code) values
  ('math', 'Mathematics', 1, 'math'),
  ('ct', 'Critical Thinking', 2, 'ctps'),
  ('ps', 'Problem Solving', 3, 'ctps');

-- Version pointers on these identities are added alongside their version tables.
create table nuet_private.paths (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references nuet_private.subjects(id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 140),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  change_revision bigint not null default 1 check (change_revision > 0),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp()
);
create unique index paths_active_subject_idx on nuet_private.paths (subject_id) where status <> 'archived';

create table nuet_private.stages (
  id uuid primary key default gen_random_uuid(),
  path_id uuid not null references nuet_private.paths(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  change_revision bigint not null default 1 check (change_revision > 0),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp()
);

create table nuet_private.mock_papers (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('full', 'math', 'thinking')),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  change_revision bigint not null default 1 check (change_revision > 0),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp()
);

create function nuet_private.protect_curriculum_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['title', 'status', 'change_revision', 'updated_at', 'live_version_id', 'draft_version_id'])
    is distinct from
    (to_jsonb(old) - array['title', 'status', 'change_revision', 'updated_at', 'live_version_id', 'draft_version_id'])
  then
    raise exception 'Curriculum identity cannot change' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger paths_identity before update on nuet_private.paths
  for each row execute function nuet_private.protect_curriculum_identity();
create trigger stages_identity before update on nuet_private.stages
  for each row execute function nuet_private.protect_curriculum_identity();
create trigger mock_papers_identity before update on nuet_private.mock_papers
  for each row execute function nuet_private.protect_curriculum_identity();

create sequence nuet_private.bank_number_counter as bigint no cycle;

create table nuet_private.questions (
  id uuid primary key default gen_random_uuid(),
  owner_kind text not null check (owner_kind in ('bank', 'stage', 'mock')),
  stage_id uuid references nuet_private.stages(id) on delete restrict,
  mock_paper_id uuid references nuet_private.mock_papers(id) on delete restrict,
  mock_section_code text check (mock_section_code in ('math', 'ctps')),
  bank_number bigint check (bank_number > 0),
  origin_question_id uuid references nuet_private.questions(id) on delete restrict check (origin_question_id <> id),
  family_id uuid not null default gen_random_uuid(),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived', 'withdrawn')),
  live_revision_id uuid,
  draft_revision_id uuid,
  change_revision bigint not null default 1 check (change_revision > 0),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  check (case owner_kind
    when 'bank' then stage_id is null and mock_paper_id is null and mock_section_code is null and bank_number is not null
    when 'stage' then stage_id is not null and mock_paper_id is null and mock_section_code is null and bank_number is null
    when 'mock' then stage_id is null and mock_paper_id is not null and mock_section_code is not null and bank_number is null
  end),
  check (status <> 'published' or live_revision_id is not null)
);
create unique index questions_bank_number_idx on nuet_private.questions (bank_number) where owner_kind = 'bank';
create index questions_live_bank_idx on nuet_private.questions (bank_number) where owner_kind = 'bank' and status = 'published';
create index questions_stage_idx on nuet_private.questions (stage_id, status) where stage_id is not null;
create index questions_mock_idx on nuet_private.questions (mock_paper_id, mock_section_code, status) where mock_paper_id is not null;

create function nuet_private.valid_safe_blocks(blocks jsonb, allow_empty boolean default false) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  block jsonb;
  value jsonb;
  row_data jsonb;
  cell jsonb;
  width integer;
begin
  if jsonb_typeof(blocks) is distinct from 'array' or octet_length(blocks::text) > 32000 then return false; end if;
  if jsonb_array_length(blocks) not between (case when allow_empty then 0 else 1 end) and 24 then return false; end if;
  for block in select item from jsonb_array_elements(blocks) as items(item) loop
    if jsonb_typeof(block) <> 'object' or not (block ?& array['type', 'data'])
      or block - array['type', 'data'] <> '{}'::jsonb then return false; end if;
    value := block->'data';
    case block->>'type'
      when 'text', 'math' then
        if jsonb_typeof(value) <> 'string' or length(btrim(value #>> '{}')) not between 1 and 5000
          or (value #>> '{}') ~* '<(?:[!?]|/?[a-z][a-z0-9:-]*(?:[[:space:]][^<>]*)?/?>)' then return false; end if;
        if block->>'type' = 'math' and (value #>> '{}') ~* '\\(href|url|includegraphics|html[a-z]+|def|gdef|edef|xdef|newcommand|renewcommand|write|input|require)([^a-z]|$)'
          then return false;
        end if;
      when 'image' then
        if jsonb_typeof(value) <> 'object' or not (value ?& array['assetId', 'alt'])
          or value - array['assetId', 'alt'] <> '{}'::jsonb
          or jsonb_typeof(value->'assetId') <> 'string'
          or value->>'assetId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or jsonb_typeof(value->'alt') <> 'string' or length(btrim(value->>'alt')) not between 1 and 240
          or (value->>'alt') ~* '<(?:[!?]|/?[a-z][a-z0-9:-]*(?:[[:space:]][^<>]*)?/?>)' then return false; end if;
      when 'table' then
        if jsonb_typeof(value) <> 'array' then return false; end if;
        if jsonb_array_length(value) not between 1 and 24 then return false; end if;
        width := null;
        for row_data in select item from jsonb_array_elements(value) as items(item) loop
          if jsonb_typeof(row_data) <> 'array' then return false; end if;
          width := coalesce(width, jsonb_array_length(row_data));
          if width not between 1 and 10 or jsonb_array_length(row_data) <> width then return false; end if;
          for cell in select item from jsonb_array_elements(row_data) as items(item) loop
            if jsonb_typeof(cell) <> 'string' or length(cell #>> '{}') > 500
              or (cell #>> '{}') ~* '<(?:[!?]|/?[a-z][a-z0-9:-]*(?:[[:space:]][^<>]*)?/?>)' then return false; end if;
          end loop;
        end loop;
      else return false;
    end case;
  end loop;
  return true;
end
$$;

create function nuet_private.valid_question_options(options jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  choice jsonb;
  ids text[] := '{}';
begin
  if jsonb_typeof(options) is distinct from 'array' or octet_length(options::text) > 64000 then return false; end if;
  if jsonb_array_length(options) not between 2 and 6 then return false; end if;
  for choice in select item from jsonb_array_elements(options) as items(item) loop
    if jsonb_typeof(choice) <> 'object' or not (choice ?& array['id', 'blocks'])
      or choice - array['id', 'blocks'] <> '{}'::jsonb
      or jsonb_typeof(choice->'id') <> 'string'
      or choice->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or choice->>'id' = any(ids) or not nuet_private.valid_safe_blocks(choice->'blocks') then return false; end if;
    ids := array_append(ids, choice->>'id');
  end loop;
  return true;
end
$$;

create table nuet_private.question_versions (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references nuet_private.questions(id) on delete restrict,
  version_no integer not null check (version_no > 0),
  semantic_epoch integer not null check (semantic_epoch between 1 and version_no),
  subject_id uuid not null references nuet_private.subjects(id) on delete restrict,
  topic_id uuid,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  format text not null default 'single_choice' check (format = 'single_choice'),
  prompt_blocks jsonb not null check (nuet_private.valid_safe_blocks(prompt_blocks)),
  option_blocks jsonb not null check (nuet_private.valid_question_options(option_blocks)),
  explanation_blocks jsonb not null check (nuet_private.valid_safe_blocks(explanation_blocks, true)),
  source text not null check (length(btrim(source)) between 1 and 500),
  license text not null check (length(btrim(license)) between 1 and 200),
  rights_confirmed boolean not null,
  access_tier text not null check (access_tier in ('free', 'premium')),
  content_digest bytea not null check (octet_length(content_digest) = 32),
  created_by uuid not null references nuet_private.accounts(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  immutable_at timestamptz,
  unique (question_id, version_no),
  unique (question_id, id),
  foreign key (subject_id, topic_id) references nuet_private.topics(subject_id, id) on delete restrict
);
create index question_versions_catalog_idx on nuet_private.question_versions (subject_id, topic_id, difficulty, access_tier)
  where immutable_at is not null;

alter table nuet_private.questions
  add foreign key (id, live_revision_id) references nuet_private.question_versions(question_id, id) on delete restrict,
  add foreign key (id, draft_revision_id) references nuet_private.question_versions(question_id, id) on delete restrict;

create table nuet_private.question_keys (
  revision_id uuid primary key references nuet_private.question_versions(id) on delete restrict,
  correct_option_id uuid not null,
  assessment_digest bytea not null check (octet_length(assessment_digest) = 32)
);

create table nuet_private.assets (
  id uuid primary key default gen_random_uuid(),
  bucket text not null default 'nuet-question-assets' check (bucket = 'nuet-question-assets'),
  storage_key text not null unique check (storage_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  content_sha256 bytea not null check (octet_length(content_sha256) = 32),
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 5242880),
  w integer not null check (w between 1 and 6000),
  h integer not null check (h between 1 and 6000),
  state text not null default 'pending' check (state in ('pending', 'ready', 'blocked')),
  uploader_id uuid not null references nuet_private.accounts(id) on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (uploader_id, content_sha256),
  check (storage_key = uploader_id::text || '/' || id::text),
  check (w * h <= 20000000)
);

create table nuet_private.question_assets (
  revision_id uuid not null references nuet_private.question_versions(id) on delete restrict,
  asset_id uuid not null references nuet_private.assets(id) on delete restrict,
  purpose text not null check (purpose in ('prompt', 'option', 'explanation')),
  primary key (revision_id, asset_id, purpose)
);
create index question_assets_asset_idx on nuet_private.question_assets (asset_id);

alter table nuet_private.user_settings add foreign key (preferred_subject_id)
  references nuet_private.subjects(id) on delete restrict;
alter table nuet_private.profiles add foreign key (avatar_asset_id)
  references nuet_private.assets(id) on delete restrict;

create function nuet_private.validate_question_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Question identities must be archived' using errcode = '23514';
  elsif tg_op = 'INSERT' then
    if new.bank_number is not null then
      raise exception 'Bank number is allocated by the server' using errcode = '23514';
    end if;
    if new.owner_kind = 'bank' then new.bank_number := nextval('nuet_private.bank_number_counter'); end if;
    if new.owner_kind = 'mock' and not exists (
      select 1 from nuet_private.mock_papers paper where paper.id = new.mock_paper_id and
        (paper.kind = 'full' or (paper.kind = 'math' and new.mock_section_code = 'math')
          or (paper.kind = 'thinking' and new.mock_section_code = 'ctps'))
    ) then
      raise exception 'Question section is incompatible with mock paper' using errcode = '23514';
    end if;
    if new.origin_question_id is not null and not exists (
      select 1 from nuet_private.questions source where source.id = new.origin_question_id
        and source.status <> 'withdrawn' and source.family_id = new.family_id
    ) then
      raise exception 'Invalid source question' using errcode = '23514';
    end if;
  elsif (new.id, new.owner_kind, new.stage_id, new.mock_paper_id, new.mock_section_code, new.bank_number,
         new.origin_question_id, new.family_id, new.created_at) is distinct from
        (old.id, old.owner_kind, old.stage_id, old.mock_paper_id, old.mock_section_code, old.bank_number,
         old.origin_question_id, old.family_id, old.created_at) then
    raise exception 'Question identity, owner and number are immutable' using errcode = '23514';
  end if;
  if new.live_revision_id is not null and not exists (
    select 1 from nuet_private.question_versions version
      where version.question_id = new.id and version.id = new.live_revision_id and version.immutable_at is not null
  ) then
    raise exception 'Live revision must be a published snapshot of this question' using errcode = '23514';
  end if;
  if new.draft_revision_id is not null and not exists (
    select 1 from nuet_private.question_versions version
      where version.question_id = new.id and version.id = new.draft_revision_id and version.immutable_at is null
  ) then
    raise exception 'Draft revision must belong to this question and remain unpublished' using errcode = '23514';
  end if;
  return new;
end
$$;

create function nuet_private.question_block_assets(prompt jsonb, options jsonb, explanation jsonb)
returns table (asset_id uuid, purpose text)
language sql immutable set search_path = '' as $$
  select distinct (block->'data'->>'assetId')::uuid, kind
  from (
    select 'prompt'::text as kind, jsonb_array_elements(prompt) as block
    union all
    select 'option', jsonb_array_elements(choice->'blocks') from jsonb_array_elements(options) as choices(choice)
    union all
    select 'explanation', jsonb_array_elements(explanation)
  ) as blocks
  where block->>'type' = 'image'
$$;

create function nuet_private.validate_question_version() returns trigger
language plpgsql set search_path = '' as $$
declare
  owner nuet_private.questions%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'Question snapshots are append-only' using errcode = '23514';
  elsif tg_op = 'UPDATE' then
    if old.immutable_at is not null or new.immutable_at is null
      or to_jsonb(new) - 'immutable_at' is distinct from to_jsonb(old) - 'immutable_at' then
      raise exception 'Question snapshots are append-only' using errcode = '23514';
    end if;
    if not new.rights_confirmed or not nuet_private.valid_safe_blocks(new.explanation_blocks)
      or not exists (select 1 from nuet_private.question_keys where revision_id = new.id)
      or exists (
        select 1 from nuet_private.question_block_assets(new.prompt_blocks, new.option_blocks, new.explanation_blocks) ref
        left join nuet_private.question_assets linked on linked.revision_id = new.id
          and linked.asset_id = ref.asset_id and linked.purpose = ref.purpose
        left join nuet_private.assets asset on asset.id = linked.asset_id
        where asset.state is distinct from 'ready'
      ) then
      raise exception 'Question publication requires approved rights, explanation, key and ready assets' using errcode = '23514';
    end if;
    new.immutable_at := clock_timestamp();
    return new;
  end if;
  if new.immutable_at is not null then
    raise exception 'New question snapshots must start as drafts' using errcode = '23514';
  end if;
  select * into owner from nuet_private.questions where id = new.question_id;
  if owner.owner_kind = 'bank' and new.topic_id is null
    or owner.owner_kind = 'stage' and not exists (
      select 1 from nuet_private.stages stage join nuet_private.paths path on path.id = stage.path_id
        where stage.id = owner.stage_id and path.subject_id = new.subject_id
    )
    or owner.owner_kind = 'mock' and not exists (
      select 1 from nuet_private.subjects subject where subject.id = new.subject_id
        and subject.exam_section_code = owner.mock_section_code
    )
  then
    raise exception 'Question classification conflicts with its owner' using errcode = '23514';
  end if;
  new.content_digest := sha256(convert_to(jsonb_build_array(new.subject_id, new.topic_id, new.difficulty,
    new.prompt_blocks, new.option_blocks, new.explanation_blocks, new.source, new.license,
    new.rights_confirmed, new.access_tier)::text, 'UTF8'));
  return new;
end
$$;

create function nuet_private.validate_question_key() returns trigger
language plpgsql set search_path = '' as $$
declare
  version nuet_private.question_versions%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Assessment keys are append-only' using errcode = '23514';
  end if;
  select * into version from nuet_private.question_versions where id = new.revision_id for update;
  if not found or version.immutable_at is not null or not version.option_blocks @>
    jsonb_build_array(jsonb_build_object('id', new.correct_option_id))
  then
    raise exception 'Assessment key must select an option of the draft revision' using errcode = '23514';
  end if;
  new.assessment_digest := sha256(convert_to(jsonb_build_array(version.subject_id, version.topic_id,
    version.prompt_blocks, version.option_blocks, new.correct_option_id)::text, 'UTF8'));
  return new;
end
$$;

create function nuet_private.validate_question_asset() returns trigger
language plpgsql set search_path = '' as $$
declare
  version nuet_private.question_versions%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Question snapshot media links are append-only' using errcode = '23514';
  end if;
  select * into version from nuet_private.question_versions where id = new.revision_id for update;
  if not found or version.immutable_at is not null or not exists (
    select 1 from nuet_private.question_block_assets(version.prompt_blocks, version.option_blocks, version.explanation_blocks) ref
      where ref.asset_id = new.asset_id and ref.purpose = new.purpose
  ) then
    raise exception 'Media link must match its purpose in the draft revision' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger questions_identity before insert or update or delete on nuet_private.questions
  for each row execute function nuet_private.validate_question_identity();
create trigger question_versions_snapshot before insert or update or delete on nuet_private.question_versions
  for each row execute function nuet_private.validate_question_version();
create trigger question_keys_snapshot before insert or update or delete on nuet_private.question_keys
  for each row execute function nuet_private.validate_question_key();
create trigger question_assets_snapshot before insert or update or delete on nuet_private.question_assets
  for each row execute function nuet_private.validate_question_asset();

alter table nuet_private.exam_formats enable row level security;
alter table nuet_private.exam_format_sections enable row level security;
alter table nuet_private.subjects enable row level security;
alter table nuet_private.topics enable row level security;
alter table nuet_private.paths enable row level security;
alter table nuet_private.stages enable row level security;
alter table nuet_private.mock_papers enable row level security;
alter table nuet_private.questions enable row level security;
alter table nuet_private.question_versions enable row level security;
alter table nuet_private.question_keys enable row level security;
alter table nuet_private.assets enable row level security;
alter table nuet_private.question_assets enable row level security;

commit;
