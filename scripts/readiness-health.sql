-- Operator-only fixed queries. The result contains aggregates and booleans.
select jsonb_build_object(
  'sampledAt', statement_timestamp(),
  'database', jsonb_build_object(
    'sizeBytes', pg_database_size(current_database()),
    'connections', (select numbackends from pg_stat_database where datname = current_database()),
    'connectionLimit', current_setting('max_connections')::integer,
    'deadlocksSinceStatsReset', (select deadlocks from pg_stat_database where datname = current_database()),
    'latestMigration', (select max(version) from supabase_migrations.schema_migrations)
  ),
  'webhook', (select jsonb_build_object(
    'pending', count(*) filter (where processing_state = 'received'),
    'pendingOver15Min', count(*) filter (where processing_state = 'received'
      and received_at < statement_timestamp() - interval '15 minutes'),
    'quarantinedLastHour', count(*) filter (where processing_state = 'quarantined'
      and received_at >= statement_timestamp() - interval '1 hour'),
    'payloadConflictsLastHour', count(*) filter (where payload_mismatch_at >= statement_timestamp() - interval '1 hour')
  ) from nuet_private.billing_events where provider = 'dodo_test'),
  'payment', (select jsonb_build_object(
    'confirmedLast24h', count(*) filter (where state = 'captured'),
    'declinedLast24h', count(*) filter (where state = 'failed'),
    'mismatchedLast24h', count(*) filter (where state = 'mismatch')
  ) from nuet_private.payment_records where provider = 'dodo_test'
    and paid_at >= statement_timestamp() - interval '24 hours'),
  'privacyJobsPending', (select count(*) from nuet_private.retention_jobs where status in ('pending','approved'))
) as health;
