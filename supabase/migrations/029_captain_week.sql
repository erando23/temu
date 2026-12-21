create or replace function private.publish_schedule(site uuid,first_day date,drafts uuid[],approve boolean default true) returns integer
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  d private.schedule_days;
  n integer:=0;
  review boolean;
  target_role text;
  started boolean;
begin
  perform from public.outlets where id=site for update;
  if extract(isodow from first_day)<>1 or coalesce(cardinality(drafts),0)=0 or approve is null
    then raise exception 'Pilih draf dalam satu pekan mulai Senin.'; end if;
  for d in select * from private.schedule_days where outlet_id=site and status='draft'
    and work_date between first_day and first_day+6 and id=any(drafts) order by employee_id,work_date for update loop
    select e.role into target_role from public.employees e where e.id=d.employee_id and e.active for update;
    if not found or not exists(select from private.visible_days where id=d.id)
      then raise exception 'Penempatan sudah berubah. Muat ulang jadwal.'; end if;
    started:=d.requires_approval_at<=clock_timestamp() or private.schedule_has_proof(d.previous_id);
    review:=started or target_role='captain' or d.employee_id=d.author_id;
    if approve then
      perform private.check_shift(d,actor);
      if started and d.kind<>'off' and d.reason is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
      -- A Captain may also approve their own shift until the
      -- earlier of the old/new start times, provided there is no proof.
      if ((actor.id=d.employee_id or (review and actor.role not in ('admin','owner')))
          and not (actor.role='captain' and actor.id=d.employee_id and not started))
        or (started and (actor.id=d.author_id or (actor.role<>'owner' and target_role in ('admin','captain'))))
        then raise insufficient_privilege; end if;
      perform private.check_slots(d,false);
      update private.schedule_days set status='replaced' where id=d.previous_id;
      update private.schedule_days set status='published',published_at=clock_timestamp(),published_by=actor.id where id=d.id;
    else
      if actor.id<>d.author_id and (actor.role='captain' or review)
        then raise insufficient_privilege; end if;
      update private.schedule_days set status='discarded' where id=d.id;
    end if;
    insert into public.audit_log(business_id,actor_id,subject_id,action,details)
      values(d.business_id,actor.id,d.employee_id,case when approve then 'publish_schedule' else 'discard_schedule' end,
        jsonb_build_object('site',site,'day',d.work_date,'id',d.id,'version',d.version,'prior',d.previous_id,
          'author',d.author_id,'review',review,'reason',d.reason,'sessions',d.session_ids));
    n:=n+1;
  end loop;
  if n<>cardinality(drafts) then raise exception 'Draf sudah berubah. Muat ulang jadwal.'; end if;
  return n;
end $$;

-- Use the same effective dates as save_day. Never include a person outside
-- the authorized weekly roster, including when a transfer splits a week.
create or replace function public.team_schedule(site uuid,first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  with roster as materialized (select private.team_schedule(site,first_day) as info)
  select info || jsonb_build_object('rights',private.outlet_rights(auth.uid(),site),
    'required',array(
      select (member->>'id') || '|' || to_char(first_day+i,'YYYY-MM-DD')
      from jsonb_array_elements(info->'staff') member cross join generate_series(0,6) i
      where exists(select from public.placements p where p.outlet_id=site
        and p.employee_id=(member->>'id')::uuid and p.starts_on<=first_day+i
        and (p.ends_on is null or p.ends_on>first_day+i))
    )) from roster
$$;
