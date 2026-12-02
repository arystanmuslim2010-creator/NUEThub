-- Read-only release inventory. No account, question, payment or object IDs.
select jsonb_build_object(
  'migrations', (select jsonb_agg(version order by version) from supabase_migrations.schema_migrations),
  'applicationTablesMissingRls', (select count(*) from pg_tables where schemaname = 'nuet_private' and not rowsecurity),
  'apiSchemaClientCreate', has_schema_privilege('anon','nuet_api','CREATE')
    or has_schema_privilege('authenticated','nuet_api','CREATE'),
  'privateSchemaClientUsage', has_schema_privilege('anon','nuet_private','USAGE')
    or has_schema_privilege('authenticated','nuet_private','USAGE'),
  'unsafeClientTableGrants', (select count(*) from pg_class relation
    join pg_namespace namespace on namespace.oid = relation.relnamespace
    where namespace.nspname in ('nuet_private','nuet_api') and relation.relkind in ('r','p','v','m','f')
    and (has_table_privilege('anon',relation.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('authenticated',relation.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))),
  'anonApiRpcs', (select coalesce(jsonb_agg(proname order by proname), '[]') from pg_proc
    where pronamespace = 'nuet_api'::regnamespace and has_function_privilege('anon',oid,'EXECUTE')),
  'unfixedDefinerSearchPaths', (select count(*) from pg_proc
    where pronamespace in ('nuet_api'::regnamespace,'nuet_private'::regnamespace) and prosecdef
    and not coalesce(proconfig @> array['search_path=""'],false)),
  'storage', (select jsonb_build_object('buckets',count(*),'publicBuckets',count(*) filter (where public),
    'objectReferences',(select count(*) from storage.objects)) from storage.buckets),
  'content', (select coalesce(jsonb_agg(row_to_json(inventory) order by owner_kind, rights_confirmed,
    access_tier, launch_fixture), '[]') from (
      select q.owner_kind,v.rights_confirmed,v.access_tier,
        concat_ws(' ',v.source,v.license) ~* '(uat|synthetic|fixture|synthet|demo)' as launch_fixture,
        count(*) as published
      from nuet_private.questions q join nuet_private.question_versions v on v.id=q.live_revision_id
      where q.status='published' group by 1,2,3,4
    ) inventory)
) as inventory;
