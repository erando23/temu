-- Keep GiST exclusion for concurrent mappings. An audited cancellation leaves
-- an empty [start,start) interval rather than deleting the original assignment.
alter table private.p208_mappings drop constraint p208_mappings_check,
  add constraint p208_mappings_check check(isfinite(ends_at) and ends_at>=starts_at);

create or replace function public.p208_map(machine uuid,placement uuid,local_code text,first_day date,exclusive_end date default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); m private.p208_machines; p public.placements;
  created uuid; first_at timestamptz; last_at timestamptz;
begin
  select * into m from private.p208_machines where id=machine and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  select * into p from public.placements where id=placement and outlet_id=m.outlet_id and business_id=actor.business_id for share;
  -- Source midnight can fall inside the first day at the destination.
  first_at:=first_day::timestamp at time zone m.zone;
  if first_day=(p.starts_at at time zone m.zone)::date then first_at:=p.starts_at; end if;
  last_at:=exclusive_end::timestamp at time zone m.zone;
  if p.id is null or first_at<p.starts_at or first_at>=p.ends_at or last_at>p.ends_at then
    raise invalid_parameter_value;
  end if;
  last_at:=least(last_at,p.ends_at);
  if first_at>=last_at then raise check_violation; end if;

  -- T02 may have shortened or cancelled a placement since the ID was assigned.
  -- Project its new end into the exclusion range before attempting reuse.
  with shortened as (
    update private.p208_mappings l set ends_at=greatest(l.starts_at,a.ends_at)
    from public.placements a where a.id=l.placement_id and l.machine_id=machine and l.local_id=local_code
      and a.ends_at is not null and (l.ends_at is null or l.ends_at>greatest(l.starts_at,a.ends_at))
    returning l.id,l.ends_at,a.employee_id,a.id as placement_id
  )
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    select actor.business_id,actor.id,employee_id,'p208_end',
      jsonb_build_object('mapping',id,'end',ends_at,'placement',placement_id,'reason','placement_ended') from shortened;
  insert into private.p208_mappings(machine_id,placement_id,local_id,starts_at,ends_at)
    values(machine,placement,local_code,first_at,last_at) returning id into created;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,p.employee_id,'p208_map',jsonb_build_object('mapping',created,'machine',machine,
      'placement',placement,'start',first_at,'end',last_at));
  return created;
end $$;

create or replace function public.p208_end(link uuid,exclusive_end date) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); m private.p208_machines; last_at timestamptz;
begin
  select x.* into m from private.p208_mappings l join private.p208_machines x on x.id=l.machine_id
    where l.id=link and x.business_id=actor.business_id for update of x;
  if not found then raise insufficient_privilege; end if;
  last_at:=exclusive_end::timestamp at time zone m.zone;
  update private.p208_mappings set ends_at=greatest(starts_at,last_at)
    where id=link and exclusive_end>=(starts_at at time zone m.zone)::date
      and (ends_at is null or greatest(starts_at,last_at)<ends_at)
    returning ends_at into last_at;
  if not found then raise invalid_parameter_value; end if;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'p208_end',jsonb_build_object('mapping',link,'end',last_at));
end $$;
