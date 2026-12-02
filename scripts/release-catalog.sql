-- Run read-only against the release candidate. Marker scan supplements a signed content manifest.
with entries(kind, search_metadata, verified_rights) as (
  select 'questions_' || q.owner_kind, concat_ws(' ', v.source, v.license), v.rights_confirmed
  from nuet_private.questions q join nuet_private.question_versions v on v.id = q.live_revision_id
  where q.status = 'published'
  union all
  select 'vocabulary', concat_ws(' ', v.source, v.license), v.rights_confirmed
  from nuet_private.words w join nuet_private.word_versions v on v.id = w.live_version_id
  where w.status = 'published'
  union all
  select 'paths', v.title, true
  from nuet_private.paths p join nuet_private.path_versions v on v.id = p.live_version_id
  where p.status = 'published'
  union all
  select 'stages', concat_ws(' ', v.title, v.description), true
  from nuet_private.stages s join nuet_private.stage_versions v on v.id = s.live_version_id
  where s.status = 'published'
  union all
  select 'mocks', concat_ws(' ', v.title, v.description), true
  from nuet_private.mock_papers p join nuet_private.mock_versions v on v.id = p.live_version_id
  where p.status = 'published'
), counts as (
  select kind, count(*) as published,
    count(*) filter (where search_metadata ~* '\m(uat|demo|synthetic|synthet|fixtures?|qa)\M') as marked_fixtures,
    count(*) filter (where not verified_rights) as unconfirmed_rights
  from entries group by kind
)
select coalesce(jsonb_agg(counts order by kind), '[]') as published_inventory,
  coalesce(sum(marked_fixtures + unconfirmed_rights), 0) = 0 as metadata_scan_clean,
  count(*) = 7 and coalesce(sum(marked_fixtures + unconfirmed_rights), 0) = 0 as release_metadata_gate
from counts;
