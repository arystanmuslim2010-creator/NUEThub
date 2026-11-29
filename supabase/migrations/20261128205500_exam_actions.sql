begin;

grant create on schema nuet_api to nuet_rpc_owner;

create function nuet_private.save_exam_item(attempt_id uuid,section_id uuid,item_id uuid,item_revision bigint,
  request_id uuid,operation text,option_id uuid,flag_value boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor uuid;
  attempt nuet_private.mock_attempts%rowtype;
  section nuet_private.exam_section_attempts%rowtype;
  pinned nuet_private.exam_items%rowtype;
  answer nuet_private.exam_answers%rowtype;
  payload jsonb:=jsonb_build_array(attempt_id,section_id,item_id,item_revision,option_id,flag_value);
  scope text:='exam_'||operation;
  reply jsonb;
  observed timestamptz;
begin
  actor:=nuet_private.active_actor();
  if attempt_id is null or section_id is null or item_id is null or item_revision is null or item_revision<1
    or (operation='flag' and flag_value is null)
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  reply:=nuet_private.request_replay(actor,scope,request_id,payload);
  if reply is not null then return nuet_private.success(reply,request_id); end if;
  attempt:=nuet_private.lock_mock(attempt_id,actor);
  if attempt.id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  select * into section from nuet_private.exam_section_attempts s
    where s.mock_attempt_id=attempt.id and s.id=section_id and s.account_id=actor;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  observed:=clock_timestamp();
  if attempt.status<>'active' or section.status<>'active' or section.position<>attempt.current_section_position
    or section.deadline_at<=observed
  then return nuet_private.failure('SECTION_CLOSED',request_id); end if;
  select * into pinned from nuet_private.exam_items i where i.id=item_id and i.section_attempt_id=section.id;
  if not found then return nuet_private.failure('NOT_FOUND',request_id); end if;
  select * into strict answer from nuet_private.exam_answers a where a.item_id=pinned.id for update;
  observed:=clock_timestamp();
  if section.deadline_at<=observed then return nuet_private.failure('SECTION_CLOSED',request_id); end if;
  if answer.revision<>item_revision then
    return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object(
      'itemRevision',answer.revision,'chosenOptionId',answer.selected_option_id,'flagged',answer.flagged));
  end if;
  if operation='answer' and option_id is not null and not (option_id=any(pinned.option_order)) then
    return nuet_private.failure('VALIDATION_ERROR',request_id);
  end if;
  update nuet_private.exam_answers set
    selected_option_id=case when operation='answer' then option_id else selected_option_id end,
    flagged=case when operation='flag' then flag_value else flagged end,
    revision=revision+1,saved_at=observed where id=answer.id returning * into answer;
  reply:=jsonb_build_object('itemId',pinned.id,'chosenOptionId',answer.selected_option_id,'flagged',answer.flagged,
    'itemRevision',answer.revision,'savedAt',answer.saved_at);
  perform nuet_private.save_request(actor,scope,request_id,payload,reply);
  return nuet_private.success(reply,request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.save_exam_answer(attempt_id uuid,section_id uuid,item_id uuid,option_id uuid,
  expected_item_revision bigint,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.save_exam_item(attempt_id,section_id,item_id,expected_item_revision,request_id,'answer',option_id,null);

create function nuet_api.set_exam_flag(attempt_id uuid,section_id uuid,item_id uuid,flagged boolean,
  expected_item_revision bigint,request_id uuid) returns jsonb
language sql security definer set search_path=''
return nuet_private.save_exam_item(attempt_id,section_id,item_id,expected_item_revision,request_id,'flag',null,flagged);

create function nuet_private.change_exam(attempt_id uuid,section_id uuid,revision bigint,request_id uuid,operation text,
  next_position integer default null,confirm_unanswered boolean default false) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor uuid;
  attempt nuet_private.mock_attempts%rowtype;
  section nuet_private.exam_section_attempts%rowtype;
  prior jsonb;
  payload jsonb:=jsonb_build_array(attempt_id,section_id,revision,next_position,confirm_unanswered);
  scope text:='exam_'||operation;
  observed timestamptz;
  next_section nuet_private.exam_section_attempts%rowtype;
  unanswered integer;
begin
  actor:=nuet_private.active_actor();
  if attempt_id is null or (operation<>'finalize' and (revision is null or revision<1))
    or (operation in ('position','submit') and section_id is null) or confirm_unanswered is null
  then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
  prior:=nuet_private.request_replay(actor,scope,request_id,payload);
  attempt:=nuet_private.lock_mock(attempt_id,actor);
  if attempt.id is null then return nuet_private.failure('NOT_FOUND',request_id); end if;
  if prior is not null then return nuet_private.success(nuet_private.exam_snapshot(attempt),request_id); end if;
  if attempt.status not in ('active','between') then return nuet_private.failure('SESSION_CLOSED',request_id); end if;
  select * into strict section from nuet_private.exam_section_attempts s where s.mock_attempt_id=attempt.id
    and s.position=attempt.current_section_position for update;
  observed:=clock_timestamp();
  if operation in ('position','submit') then
    if section.id<>section_id or attempt.status<>'active' or section.status<>'active' or section.deadline_at<=observed then
      return nuet_private.failure('SECTION_CLOSED',request_id);
    end if;
    if section.revision<>revision then return nuet_private.failure('REVISION_CONFLICT',request_id,
      jsonb_build_object('revision',section.revision,'position',section.current_position)); end if;
  elsif operation<>'finalize' and attempt.revision<>revision then
    return nuet_private.failure('REVISION_CONFLICT',request_id,jsonb_build_object('revision',attempt.revision));
  end if;

  case operation
    when 'position' then
      if next_position is null or not exists(select 1 from nuet_private.exam_items i where i.section_attempt_id=section.id
        and i.position=next_position) then return nuet_private.failure('VALIDATION_ERROR',request_id); end if;
      update nuet_private.exam_section_attempts s set current_position=next_position,revision=s.revision+1 where id=section.id;
    when 'submit' then
      perform nuet_private.grade_exam_section(section,observed,'submitted');
      attempt:=nuet_private.advance_closed_section(attempt,observed);
    when 'next' then
      if attempt.status<>'between' or section.status<>'pending' then return nuet_private.failure('REVISION_CONFLICT',request_id); end if;
      perform nuet_private.open_exam_section(section.id,least(observed,attempt.next_start_at));
      update nuet_private.mock_attempts m set status='active',next_start_at=null,revision=m.revision+1
        where id=attempt.id returning * into attempt;
    when 'finalize' then
      select count(*) into unanswered from nuet_private.exam_items i
      join nuet_private.exam_answers a on a.item_id=i.id
      join nuet_private.exam_section_attempts s on s.id=i.section_attempt_id
      where i.mock_attempt_id=attempt.id and s.status in ('pending','active') and a.selected_option_id is null;
      if unanswered>0 and not confirm_unanswered then
        return nuet_private.failure('CONFIRM_UNANSWERED',request_id,jsonb_build_object('unanswered',unanswered));
      end if;
      for next_section in select * from nuet_private.exam_section_attempts s where s.mock_attempt_id=attempt.id
        and s.status in ('pending','active') order by s.position for update
      loop
        perform nuet_private.grade_exam_section(next_section,least(observed,coalesce(next_section.deadline_at,observed)),
          case when next_section.deadline_at<=observed then 'expired' else 'submitted' end);
      end loop;
      attempt:=nuet_private.complete_mock(attempt.id,observed);
    when 'abandon' then
      update nuet_private.mock_attempts m set status='abandoned',next_start_at=null,finished_at=observed,revision=m.revision+1
        where id=attempt.id returning * into attempt;
    else
      return nuet_private.failure('VALIDATION_ERROR',request_id);
  end case;
  perform nuet_private.save_request(actor,scope,request_id,payload,jsonb_build_object('attemptId',attempt.id));
  return nuet_private.success(nuet_private.exam_snapshot(attempt),request_id);
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm,request_id);
end
$$;

create function nuet_api.set_exam_position(attempt_id uuid,section_id uuid,"position" integer,expected_section_revision bigint,request_id uuid)
returns jsonb language sql security definer set search_path=''
return nuet_private.change_exam(attempt_id,section_id,expected_section_revision,request_id,'position',"position");

create function nuet_api.submit_exam_section(attempt_id uuid,section_id uuid,expected_section_revision bigint,request_id uuid)
returns jsonb language sql security definer set search_path=''
return nuet_private.change_exam(attempt_id,section_id,expected_section_revision,request_id,'submit');

create function nuet_api.start_next_section(attempt_id uuid,expected_revision bigint,request_id uuid)
returns jsonb language sql security definer set search_path=''
return nuet_private.change_exam(attempt_id,null,expected_revision,request_id,'next');

create function nuet_api.finalize_mock(attempt_id uuid,confirm_unanswered boolean,request_id uuid)
returns jsonb language sql security definer set search_path=''
return nuet_private.change_exam(attempt_id,null,null,request_id,'finalize',null,confirm_unanswered);

create function nuet_api.abandon_mock(attempt_id uuid,expected_revision bigint,request_id uuid)
returns jsonb language sql security definer set search_path=''
return nuet_private.change_exam(attempt_id,null,expected_revision,request_id,'abandon');

create function nuet_api.get_mock_result(attempt_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare attempt nuet_private.mock_attempts%rowtype;
begin
  if attempt_id is null then return nuet_private.failure('VALIDATION_ERROR'); end if;
  attempt:=nuet_private.lock_mock(attempt_id,nuet_private.active_actor());
  if attempt.id is null or attempt.status<>'completed' then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success((
    select jsonb_build_object('attemptId',r.mock_attempt_id,'kind',attempt.kind,'retake',attempt.retake,
      'correct',r.correct_count,'answered',r.answered_count,'total',r.total_count,'skipped',r.total_count-r.answered_count,
      'completedAt',r.completed_at,'resultRevision',r.score_revision,'sections',
      (select jsonb_agg(jsonb_build_object('title',s.title,'correct',p.correct_count,'answered',p.answered_count,
        'total',p.total_count,'skipped',p.total_count-p.answered_count) order by s.position)
       from nuet_private.exam_section_results p join nuet_private.exam_section_attempts s on s.id=p.section_attempt_id
       where p.mock_attempt_id=attempt.id))
    from nuet_private.exam_results r where r.mock_attempt_id=attempt.id
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.get_mock_review(attempt_id uuid,after_index integer default null,page_size integer default 24,
  filter text default 'all') returns jsonb
language plpgsql security definer set search_path='' as $$
declare attempt nuet_private.mock_attempts%rowtype;
begin
  if attempt_id is null or page_size is null or page_size not between 1 and 60
    or filter is null or filter not in ('all','wrong','flagged','skipped')
    or (after_index is not null and after_index not between 0 and 119)
  then return nuet_private.failure('VALIDATION_ERROR'); end if;
  attempt:=nuet_private.lock_mock(attempt_id,nuet_private.active_actor());
  if attempt.id is null or attempt.status<>'completed' then return nuet_private.failure('NOT_FOUND'); end if;
  return nuet_private.success((
    with graded as (
      select i.id,i.question_id,i.question_revision_id,i.option_order,s.position*60+i.position as item_index,
        s.title as section_title,a.selected_option_id,a.flagged,g.original_correct,
        nuet_private.exam_effective_correct(a.id,g.original_correct) as correct
      from nuet_private.exam_items i join nuet_private.exam_section_attempts s on s.id=i.section_attempt_id
      join nuet_private.exam_answers a on a.item_id=i.id join nuet_private.exam_answer_grades g on g.answer_id=a.id
      where i.mock_attempt_id=attempt.id and (after_index is null or s.position*60+i.position>after_index)
    ), matching as materialized (
      select * from graded where (filter='all' or (filter='wrong' and selected_option_id is not null and not correct)
        or (filter='flagged' and flagged) or (filter='skipped' and selected_option_id is null))
      order by item_index limit page_size+1
    ), visible as (
      select * from matching order by item_index limit page_size
    )
    select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('itemId',r.id,'sectionTitle',r.section_title,
      'question',nuet_private.public_question(r.question_revision_id,r.option_order),
      'selectedOptionId',r.selected_option_id,'flagged',r.flagged,'correct',r.correct,
      'correctOptionId',case when q.status<>'withdrawn' then nuet_private.assessment_key(r.question_revision_id) end,
      'explanation',case when q.status<>'withdrawn' then v.explanation_blocks else '[]'::jsonb end,
      'correctionNotice',case when r.correct<>r.original_correct then 'The published answer key was corrected.' end
    ) order by r.item_index),'[]'),'next_cursor',case when (select count(*) from matching)>page_size then max(r.item_index) end)
    from visible r join nuet_private.questions q on q.id=r.question_id join nuet_private.question_versions v on v.id=r.question_revision_id
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

create function nuet_api.mock_history(kind text default null,before_time timestamptz default null,
  before_id uuid default null,page_size integer default 20) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  actor:=nuet_private.active_actor();
  if page_size is null or page_size not between 1 and 100 or (before_time is null)<>(before_id is null)
    or (kind is not null and kind not in ('full','math','thinking','custom')) then return nuet_private.failure('VALIDATION_ERROR'); end if;
  return nuet_private.success((
    with matching as (
      select a.id,a.kind,a.retake,a.preview,a.finished_at,v.title,r.correct_count,r.total_count,r.answered_count,r.score_revision
      from nuet_private.mock_attempts a join nuet_private.exam_results r on r.mock_attempt_id=a.id
      left join nuet_private.mock_versions v on v.id=a.mock_version_id
      where a.account_id=actor and a.status='completed' and (mock_history.kind is null or a.kind=mock_history.kind)
        and (before_id is null or (a.finished_at,a.id)<(before_time,before_id))
      order by a.finished_at desc,a.id desc limit page_size+1
    ), visible as (select * from matching order by finished_at desc,id desc limit page_size)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(v) order by finished_at desc,id desc) from visible v),'[]'),
      'next_cursor',case when (select count(*) from matching)>page_size then (
        select jsonb_build_object('finished_at',finished_at,'id',id) from visible order by finished_at,id limit 1) end)
  ));
exception when sqlstate 'NX001' then return nuet_private.failure(sqlerrm);
end
$$;

grant execute on function nuet_private.save_exam_item(uuid,uuid,uuid,bigint,uuid,text,uuid,boolean),
  nuet_private.change_exam(uuid,uuid,bigint,uuid,text,integer,boolean) to nuet_rpc_owner;
alter function nuet_api.save_exam_answer(uuid,uuid,uuid,uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.set_exam_flag(uuid,uuid,uuid,boolean,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.set_exam_position(uuid,uuid,integer,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.submit_exam_section(uuid,uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.start_next_section(uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.finalize_mock(uuid,boolean,uuid) owner to nuet_rpc_owner;
alter function nuet_api.abandon_mock(uuid,bigint,uuid) owner to nuet_rpc_owner;
alter function nuet_api.get_mock_result(uuid) owner to nuet_rpc_owner;
alter function nuet_api.get_mock_review(uuid,integer,integer,text) owner to nuet_rpc_owner;
alter function nuet_api.mock_history(text,timestamptz,uuid,integer) owner to nuet_rpc_owner;
revoke all on function nuet_api.save_exam_answer(uuid,uuid,uuid,uuid,bigint,uuid),nuet_api.set_exam_flag(uuid,uuid,uuid,boolean,bigint,uuid),
  nuet_api.set_exam_position(uuid,uuid,integer,bigint,uuid),nuet_api.submit_exam_section(uuid,uuid,bigint,uuid),
  nuet_api.start_next_section(uuid,bigint,uuid),nuet_api.finalize_mock(uuid,boolean,uuid),nuet_api.abandon_mock(uuid,bigint,uuid),
  nuet_api.get_mock_result(uuid),nuet_api.get_mock_review(uuid,integer,integer,text),nuet_api.mock_history(text,timestamptz,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function nuet_api.save_exam_answer(uuid,uuid,uuid,uuid,bigint,uuid),nuet_api.set_exam_flag(uuid,uuid,uuid,boolean,bigint,uuid),
  nuet_api.set_exam_position(uuid,uuid,integer,bigint,uuid),nuet_api.submit_exam_section(uuid,uuid,bigint,uuid),
  nuet_api.start_next_section(uuid,bigint,uuid),nuet_api.finalize_mock(uuid,boolean,uuid),nuet_api.abandon_mock(uuid,bigint,uuid),
  nuet_api.get_mock_result(uuid),nuet_api.get_mock_review(uuid,integer,integer,text),nuet_api.mock_history(text,timestamptz,uuid,integer)
  to authenticated;
revoke create on schema nuet_api from nuet_rpc_owner;

commit;
