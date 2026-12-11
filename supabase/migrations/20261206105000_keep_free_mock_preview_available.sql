begin;

create function nuet_private.keep_free_mock_preview_available() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.status<>'published' or old.live_version_id is null or
    (new.status,new.live_version_id) is not distinct from (old.status,old.live_version_id) or
    not exists (select 1 from nuet_private.mock_versions m where m.id=old.live_version_id and m.preview_enabled) then
    return new;
  end if;
  if new.status='published' and exists (
    select 1 from nuet_private.mock_versions m where m.id=new.live_version_id and m.preview_enabled) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nuet:free-mock-catalogue',0));
  if exists (select 1 from nuet_private.plan_versions p join nuet_private.plan_features f on f.plan_version_id=p.id
    where p.code='free' and p.active_to is null and f.feature_code='mock' and f.enabled and f.max_units>0)
    and not exists (select 1 from nuet_private.mock_papers p join nuet_private.mock_versions m on m.id=p.live_version_id
      where p.id<>old.id and p.status='published' and m.preview_enabled) then
    raise exception using errcode='NX001',message='FREE_PREVIEW_REQUIRED';
  end if;
  return new;
end
$$;

revoke all on function nuet_private.keep_free_mock_preview_available() from public,anon,authenticated,service_role;
create trigger mock_papers_keep_free_preview before update of status,live_version_id on nuet_private.mock_papers
for each row execute function nuet_private.keep_free_mock_preview_available();

commit;
