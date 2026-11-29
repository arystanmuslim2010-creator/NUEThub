create or replace function nuet_private.publication_actor(write_action boolean, sensitive boolean) returns uuid
language plpgsql set search_path='' as $$
declare actor uuid;
begin
  if sensitive then return nuet_private.content_actor(write_action,true); end if;
  actor:=nuet_private.content_actor(write_action,false);
  if not nuet_private.has_content_role(true) then
    raise exception using errcode='NX001',message='PERMISSION_DENIED';
  end if;
  if nuet_private.current_session_mfa(actor) is distinct from true then
    raise exception using errcode='NX001',message='SESSION_MFA_REQUIRED';
  end if;
  return actor;
end
$$;
