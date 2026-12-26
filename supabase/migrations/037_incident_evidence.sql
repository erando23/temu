-- Compare the report timestamp with later evidence under the same outlet lock as QR and publication.
alter table private.incidents alter column created_at set default clock_timestamp();
create or replace function public.decide_incident(ref uuid,accept boolean,note text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  item private.incidents;
begin
  perform from public.outlets where business_id=actor.business_id and id=(
    select outlet_id from private.incidents where id=ref and business_id=actor.business_id) for update;
  update private.incidents set reviewer_id=actor.id,approved=accept,reviewed_at=clock_timestamp(),decision=trim(note)
    where id=ref and business_id=actor.business_id and actor.id not in (author_id,employee_id)
      and reviewer_id is null and (not accept or exists(
        select from private.session_evidence s where s.id=incidents.session_id and not s.retired
          and s.day_id=incidents.day_id and s.employee_id=incidents.employee_id
          and (s.last_evidence is null or s.last_evidence<=incidents.created_at)))
      returning * into item;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(item.business_id,actor.id,item.employee_id,'decide_incident',
      jsonb_build_object('id',ref,'slot',item.session_id,'approved',accept));
end $$;
