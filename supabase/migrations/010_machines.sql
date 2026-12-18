create table private.p208_machines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  name text not null check(length(trim(name)) between 1 and 60),
  zone text not null,
  unique(business_id,name),
  foreign key(business_id,outlet_id) references public.outlets(business_id,id)
);
create table private.p208_mappings (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references private.p208_machines,
  placement_id uuid not null references public.placements,
  local_id text not null check(local_id ~ '^[0-9]{1,16}$'),
  starts_at timestamptz not null check(isfinite(starts_at)),
  ends_at timestamptz check(isfinite(ends_at) and ends_at>starts_at),
  exclude using gist (machine_id with =, local_id with =, tstzrange(starts_at,ends_at,'[)') with &&)
);

-- A later transfer, resignation or cancellation must also affect old mappings.
-- Keep the machine's original zone for historical transactions.
create view private.p208_effective as
select m.business_id, l.id, l.machine_id, m.outlet_id, m.zone, l.local_id, l.placement_id, p.employee_id,
  greatest(l.starts_at,p.starts_at) starts_at, least(l.ends_at,p.ends_at) ends_at,
  l.ends_at is null as open_ended
from private.p208_mappings l join private.p208_machines m on m.id=l.machine_id
join public.placements p on p.id=l.placement_id and p.outlet_id=m.outlet_id and p.business_id=m.business_id;

create function public.p208_setup() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return jsonb_build_object(
    'machines',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'zone',zone,'outletId',outlet_id) order by name)
      from private.p208_machines where business_id=actor.business_id),'[]'),
    'placements',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'outletId',p.outlet_id,'name',e.name,
      'nik',e.nik,'startsOn',p.starts_on,'endsOn',p.ends_on) order by e.name,p.starts_at)
      from public.placements p join public.employees e on e.id=p.employee_id
      where p.business_id=actor.business_id and (p.ends_at is null or p.ends_at>p.starts_at)),'[]'),
    'mappings',coalesce((select jsonb_agg(jsonb_build_object('id',id,'machineId',machine_id,'localId',local_id,
      'placementId',placement_id,'employeeId',employee_id,'outletId',outlet_id,'zone',zone,
      'startsAt',starts_at,'endsAt',ends_at,'openEnded',open_ended) order by starts_at,id)
      from private.p208_effective where business_id=actor.business_id),'[]'));
end $$;

create function public.p208_machine(site uuid,label text) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); created uuid;
begin
  insert into private.p208_machines(business_id,outlet_id,name,zone)
    select business_id,id,trim(label),time_zone from public.outlets where id=site and business_id=actor.business_id
    returning id into created;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'p208_machine',jsonb_build_object('machine',created,'site',site));
  return created;
end $$;

create function public.p208_map(machine uuid,placement uuid,local_code text,first_day date,exclusive_end date default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); m private.p208_machines; p public.placements;
  created uuid; first_at timestamptz; last_at timestamptz;
begin
  select * into m from private.p208_machines where id=machine and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  select * into p from public.placements where id=placement and outlet_id=m.outlet_id and business_id=actor.business_id for share;
  first_at:=first_day::timestamp at time zone m.zone;
  last_at:=exclusive_end::timestamp at time zone m.zone;
  if p.id is null or first_at<p.starts_at or first_at>=p.ends_at or last_at>p.ends_at then
    raise invalid_parameter_value;
  end if;
  insert into private.p208_mappings(machine_id,placement_id,local_id,starts_at,ends_at)
    values(machine,placement,local_code,first_at,last_at) returning id into created;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,p.employee_id,'p208_map',jsonb_build_object('mapping',created,'machine',machine,
      'placement',placement,'start',first_at,'end',last_at));
  return created;
end $$;

create function public.p208_end(link uuid,exclusive_end date) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); m private.p208_machines; last_at timestamptz;
begin
  select x.* into m from private.p208_mappings l join private.p208_machines x on x.id=l.machine_id
    where l.id=link and x.business_id=actor.business_id for update of x;
  if not found then raise insufficient_privilege; end if;
  last_at:=exclusive_end::timestamp at time zone m.zone;
  update private.p208_mappings set ends_at=last_at where id=link and ends_at is null and last_at is not null;
  if not found then raise invalid_parameter_value; end if;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'p208_end',jsonb_build_object('mapping',link,'end',last_at));
end $$;

revoke all on function public.p208_setup(),public.p208_machine(uuid,text),public.p208_map(uuid,uuid,text,date,date),
  public.p208_end(uuid,date) from public,anon,authenticated;
grant execute on function public.p208_setup(),public.p208_machine(uuid,text),public.p208_map(uuid,uuid,text,date,date),
  public.p208_end(uuid,date) to authenticated;
