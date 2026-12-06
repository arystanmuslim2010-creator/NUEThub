begin;

grant create on schema nuet_api to nuet_staff_owner;

create function nuet_api.admin_student_summary() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare counts jsonb;
begin
  perform nuet_private.student_support_actor('Workspace student summary');
  select jsonb_build_object('total', count(*),
    'premium', count(*) filter (where (nuet_private.current_plan(a.id, statement_timestamp())).code = 'premium'))
  into counts
  from nuet_private.accounts a
  where a.status in ('active','suspended')
    and exists (select 1 from nuet_private.user_roles r where r.account_id=a.id and r.role='student' and r.revoked_at is null)
    and not exists (select 1 from nuet_private.user_roles r where r.account_id=a.id
      and r.role in ('editor','admin','owner') and r.revoked_at is null);
  return nuet_private.success(counts);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

alter function nuet_api.admin_student_summary() owner to nuet_staff_owner;
revoke create on schema nuet_api from nuet_staff_owner;
revoke all on function nuet_api.admin_student_summary() from public, anon, authenticated, service_role;
grant execute on function nuet_api.admin_student_summary() to authenticated;

commit;
