-- A roster grant exposes only the public columns of employees. Placement
-- history (including cancelled intervals) belongs to the person and managers.
alter policy placement_read on public.placements
  using(exists(select from public.my_account() me where me.business_id=placements.business_id and
    (me.role in ('owner','admin') or me.id=placements.employee_id)));

create or replace function public.directory()
returns table(id uuid, nik text, name text, "position" text, role text, active boolean,
  service_from date, outlet_id uuid, starts_on date, status text)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.employees := private.manager();
begin
  return query select e.id,e.nik,e.name,e.position,e.role,e.active,e.service_from,
    (p.assignment).outlet_id,(p.assignment).starts_on,
    case when not e.active then 'Resign'
         when (p.assignment).starts_at>now() then 'Terjadwal'
         when (p.assignment).ends_at>now() then 'Aktif - pindah terjadwal'
         else 'Aktif' end
    from public.employees e join lateral private.placement_at(e.id,now()) p on true where e.business_id=actor.business_id order by e.name;
end $$;

create or replace function public.change_employment(person uuid, operation text, effective date, site uuid default null,
  credited_from date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor public.employees := private.manager(operation='rehire');
  target public.employees;
  previous public.placements;
  work record;
  boundary timestamptz;
  destination_zone text;
  effective_zone text;
  placement_id uuid;
  cancelled_id uuid;
begin
  select * into target from public.employees e where e.id=person and e.business_id=actor.business_id
    and e.id<>actor.id and e.role<>'owner' and (actor.role='owner' or e.role in ('employee','captain')) for update;
  if not found then raise insufficient_privilege; end if;
  select * into strict work from private.placement_at(person, now());
  previous := work.assignment;
  if operation in ('transfer','rehire') then
    select time_zone into destination_zone from public.outlets where id=site and business_id=actor.business_id;
    if not found then raise insufficient_privilege; end if;
  end if;
  -- Transfers close the current assignment at source midnight. Rehires
  -- begin a new assignment at destination midnight, just like first hires.
  effective_zone := case when operation='rehire' then destination_zone else work.zone end;
  if effective is null or effective < (now() at time zone effective_zone)::date then
    raise exception 'Tanggal telah berlalu';
  end if;
  boundary := effective::timestamp at time zone effective_zone;
  if operation='rehire' then
    if target.active or credited_from is null or credited_from>effective or effective<previous.ends_on then
      raise exception 'Periksa masa kerja'; end if;
    update public.employees set active=true,service_from=credited_from,sessions_after=now() where id=person;
    boundary := greatest(boundary, previous.ends_at);
  elsif operation in ('transfer','resign') then
    if not target.active then raise exception 'Akun tidak aktif'; end if;
    if operation='transfer' and (site=previous.outlet_id or previous.ends_at is not null or previous.starts_at>now() or effective<=previous.starts_on)
      then raise exception 'Periksa penempatan'; end if;
    if operation='resign' then
      if effective<>work.local_day then raise exception 'Resign berlaku hari ini'; end if;
      update public.employees set active=false where id=person;
      delete from public.permissions where employee_id=person;
      boundary := now();
      -- Cancel a separate scheduled transfer without rewriting the origin.
      -- Its zero-length interval preserves the planned start in the history.
      update public.placements set ends_on=starts_on,ends_at=starts_at
        where employee_id=person and id<>previous.id and starts_at>now() and ends_at is null
        returning id into cancelled_id;
    end if;
    update public.placements set ends_on=effective, ends_at=boundary,
      starts_on=least(starts_on,effective), starts_at=least(starts_at,boundary)
      where id=previous.id;
  else raise exception 'Tindakan tidak dikenal';
  end if;
  if operation in ('transfer','rehire') then
    insert into public.placements(business_id,employee_id,outlet_id,starts_on,starts_at)
      values(actor.business_id,person,site,effective,boundary) returning id into placement_id;
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details) values(actor.business_id,actor.id,person,operation,
    jsonb_build_object('previous',previous.outlet_id,'site',site,'effective',effective,'credited_from',credited_from,
      'previous_placement_id',previous.id,'placement_id',placement_id,'cancelled_placement_id',cancelled_id));
end $$;

create or replace function private.provision_employee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hire jsonb := new.raw_app_meta_data->'temu_hire';
  actor private.active_staff;
  site uuid := (hire->>'outlet_id')::uuid;
  starts date := (hire->>'starts_on')::date;
  access_role text := hire->>'role';
  internal_id text;
  placement_id uuid;
begin
  if hire is null or (tg_op='UPDATE' and old.raw_app_meta_data ? 'temu_hire') then return new; end if;
  select * into actor from private.active_staff where id=(hire->>'invited_by')::uuid
    and (role='owner' or (role='admin' and access_role in ('employee','captain')));
  if not found or access_role not in ('employee','captain','admin') or
    not exists(select from public.outlets where id=site and business_id=actor.business_id)
    then raise insufficient_privilege; end if;
  update public.businesses set next_number=next_number+1 where id=actor.business_id
    returning nik_prefix||'-'||lpad((next_number-1)::text,greatest(4,length((next_number-1)::text)),'0') into internal_id;
  insert into public.employees(id,business_id,nik,name,position,role,service_from)
    values(new.id,actor.business_id,internal_id,trim(hire->>'name'),trim(hire->>'position'),access_role,starts);
  insert into public.placements(business_id,employee_id,outlet_id,starts_on)
    values(actor.business_id,new.id,site,starts) returning id into placement_id;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,new.id,'hire',jsonb_build_object('site',site,'starts_on',starts,'role',access_role,'placement_id',placement_id));
  return new;
end $$;
