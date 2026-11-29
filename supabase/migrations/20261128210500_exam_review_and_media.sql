begin;

grant create on schema nuet_api to nuet_rpc_owner;

create policy learner_linked_exam_assets on nuet_private.question_assets for select to nuet_rpc_owner
using (exists (select 1 from nuet_private.exam_items i where i.question_revision_id=revision_id
  and i.account_id=(select auth.uid())));

create function nuet_api.exam_asset_location(asset_id uuid,attempt_id uuid,item_id uuid,purpose text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  attempt nuet_private.mock_attempts%rowtype;
  location text;
begin
  actor:=nuet_private.active_actor();
  if purpose is null or purpose not in ('prompt','option','explanation') or attempt_id is null or item_id is null or asset_id is null
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  attempt:=nuet_private.lock_mock(attempt_id,actor);
  if attempt.id is null or attempt.status not in ('active','completed') then return nuet_private.failure('NOT_FOUND'); end if;
  select stored.storage_key into location from nuet_private.exam_items i
  join nuet_private.exam_section_attempts s on s.id=i.section_attempt_id
  join nuet_private.question_assets link on link.asset_id=$1 and link.revision_id=i.question_revision_id and link.purpose=$4
  join nuet_private.assets stored on stored.id=link.asset_id and stored.state='ready'
  join nuet_private.questions q on q.id=i.question_id and q.status<>'withdrawn'
  where i.id=$3 and i.mock_attempt_id=attempt.id and i.account_id=actor
    and (attempt.status='completed' or ($4<>'explanation' and s.position=attempt.current_section_position and s.status='active'
      and s.deadline_at>clock_timestamp()));
  if not found then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success(jsonb_build_object('storage_key',location));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create policy content_exam_correction_items on nuet_private.exam_items for select to nuet_content_owner
  using ((select nuet_private.has_content_role(true)));
create policy content_exam_correction_answers on nuet_private.exam_answers for select to nuet_content_owner
  using ((select nuet_private.has_content_role(true)));
create policy content_exam_correction_grades on nuet_private.exam_answer_grades for select to nuet_content_owner
  using ((select nuet_private.has_content_role(true)));
create policy content_exam_correction_sections on nuet_private.exam_section_results to nuet_content_owner
  using ((select nuet_private.has_content_role(true))) with check ((select nuet_private.has_content_role(true)));
create policy content_exam_correction_totals on nuet_private.exam_results to nuet_content_owner
  using ((select nuet_private.has_content_role(true))) with check ((select nuet_private.has_content_role(true)));

grant select(id,section_attempt_id,question_revision_id,mock_attempt_id) on nuet_private.exam_items to nuet_content_owner;
grant select(id,item_id,selected_option_id) on nuet_private.exam_answers to nuet_content_owner;
grant select(answer_id,original_correct) on nuet_private.exam_answer_grades to nuet_content_owner;
grant select(section_attempt_id,mock_attempt_id,correct_count,score_revision) on nuet_private.exam_section_results to nuet_content_owner;
grant select(mock_attempt_id,correct_count,score_revision) on nuet_private.exam_results to nuet_content_owner;
grant update(correct_count,score_revision) on nuet_private.exam_section_results,nuet_private.exam_results to nuet_content_owner;
grant execute on function nuet_private.exam_effective_correct(uuid,boolean) to nuet_content_owner;

alter function nuet_private.correction_impact(uuid,uuid) rename to practice_correction_impact;
create function nuet_private.correction_impact(pinned_revision uuid,new_key uuid) returns jsonb
language sql set search_path='' as $$
  with affected as (
    select a.id,nuet_private.exam_effective_correct(a.id,g.original_correct) as prior,
      coalesce(a.selected_option_id=new_key,false) as proposed
    from nuet_private.exam_items i join nuet_private.exam_answers a on a.item_id=i.id
    join nuet_private.exam_answer_grades g on g.answer_id=a.id where i.question_revision_id=pinned_revision
  )
  select nuet_private.practice_correction_impact(pinned_revision,new_key)||jsonb_build_object(
    'exam_events',count(*),'exam_changes',count(*) filter(where prior<>proposed),
    'exam_change_to_correct',count(*) filter(where proposed and not prior),
    'exam_change_to_incorrect',count(*) filter(where prior and not proposed),
    'exam_digest',encode(sha256(convert_to(coalesce(string_agg(id::text||':'||prior::text||':'||proposed::text,',' order by id),''),'UTF8')),'hex')
  ) from affected
$$;
grant execute on function nuet_private.correction_impact(uuid,uuid) to nuet_content_owner;

create function nuet_private.apply_exam_correction() returns trigger language plpgsql set search_path='' as $$
declare
  affected record;
  delta integer;
begin
  insert into nuet_private.grade_adjustments(correction_id,exam_answer_id,prior_correct,effective_correct)
  select new.id,changed.id,changed.prior,changed.proposed
  from (
    select a.id,nuet_private.exam_effective_correct(a.id,g.original_correct) as prior,
      coalesce(a.selected_option_id=new.corrected_key,false) as proposed
    from nuet_private.exam_items i join nuet_private.exam_answers a on a.item_id=i.id
    join nuet_private.exam_answer_grades g on g.answer_id=a.id where i.question_revision_id=new.revision_id
  ) changed where changed.prior<>changed.proposed;
  for affected in select i.mock_attempt_id,i.section_attempt_id,
    sum(case when change.effective_correct then 1 else -1 end)::integer as delta
    from nuet_private.grade_adjustments change join nuet_private.exam_answers a on a.id=change.exam_answer_id
    join nuet_private.exam_items i on i.id=a.item_id where change.correction_id=new.id
    group by i.mock_attempt_id,i.section_attempt_id order by i.mock_attempt_id,i.section_attempt_id
  loop
    delta:=affected.delta;
    update nuet_private.exam_section_results r set correct_count=r.correct_count+delta,score_revision=r.score_revision+1
      where r.section_attempt_id=affected.section_attempt_id;
    update nuet_private.exam_results r set correct_count=r.correct_count+delta,score_revision=r.score_revision+1
      where r.mock_attempt_id=affected.mock_attempt_id;
  end loop;
  return new;
end
$$;
create trigger exam_correction_projection after insert on nuet_private.question_corrections
  for each row execute function nuet_private.apply_exam_correction();

alter function nuet_api.exam_asset_location(uuid,uuid,uuid,text) owner to nuet_rpc_owner;
revoke all on function nuet_api.exam_asset_location(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function nuet_api.exam_asset_location(uuid,uuid,uuid,text) to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
