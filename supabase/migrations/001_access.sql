create extension if not exists btree_gist with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  nik_prefix text not null default 'TM' check (nik_prefix ~ '^[A-Z0-9]{1,8}$'),
  next_number integer not null default 1 check (next_number > 0)
);
create table public.outlets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  name text not null check (length(trim(name)) between 1 and 80),
  time_zone text not null default 'Asia/Jakarta' check (time_zone in ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')),
  opens_at time not null default '07:00',
  closes_at time not null default '21:00',
  unique(business_id,id), unique(business_id,name)
);
create table public.employees (
  id uuid primary key references auth.users,
  business_id uuid not null references public.businesses,
  nik text not null,
  name text not null check (length(trim(name)) between 1 and 80),
  position text not null check (length(trim(position)) between 1 and 80),
  role text not null check (role in ('employee','captain','admin','owner')),
  active boolean not null default true,
  service_from date not null,
  sessions_after timestamptz,
  unique(business_id,id), unique(business_id,nik)
);

-- Dates use [start, end). Each boundary also has one UTC instant so a
-- transfer between different Indonesian time zones cannot activate two outlets.
create table public.placements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  employee_id uuid not null,
  outlet_id uuid not null,
  starts_on date not null,
  ends_on date,
  starts_at timestamptz not null,
  ends_at timestamptz,
  foreign key(business_id,employee_id) references public.employees(business_id,id),
  foreign key(business_id,outlet_id) references public.outlets(business_id,id),
  check ((ends_on is null) = (ends_at is null)),
  exclude using gist (employee_id with =, daterange(starts_on,ends_on,'[)') with &&),
  exclude using gist (employee_id with =, tstzrange(starts_at,ends_at,'[)') with &&)
);
create function private.start_placement() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.starts_at is null then
    select new.starts_on::timestamp at time zone time_zone into new.starts_at
      from public.outlets where id = new.outlet_id;
  end if;
  return new;
end $$;
create trigger placement_date before insert on public.placements for each row execute function private.start_placement();

create table public.permissions (
  business_id uuid not null,
  outlet_id uuid not null,
  employee_id uuid not null,
  custom_role text not null check(length(trim(custom_role)) between 1 and 48),
  action text not null check(action in ('team_roster','team_pay')),
  foreign key(business_id,employee_id) references public.employees(business_id,id),
  foreign key(business_id,outlet_id) references public.outlets(business_id,id),
  primary key(employee_id,outlet_id,custom_role,action)
);
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  actor_id uuid not null references public.employees,
  subject_id uuid references public.employees,
  action text not null,
  at_time timestamptz not null default now(),
  details jsonb not null
);

alter table public.businesses enable row level security;
alter table public.outlets enable row level security;
alter table public.employees enable row level security;
alter table public.placements enable row level security;
alter table public.permissions enable row level security;
alter table public.audit_log enable row level security;
revoke all on public.businesses, public.outlets, public.employees, public.placements,
  public.permissions, public.audit_log from public, anon, authenticated;
grant select(id,name,nik_prefix) on public.businesses to authenticated;
grant select on public.outlets, public.placements, public.permissions, public.audit_log to authenticated;
grant select(id,business_id,name,position,role,active) on public.employees to authenticated;

-- Private lookup, never expose a parameter for an arbitrary actor in the Data API.
create view private.active_staff as
select e.*, p.outlet_id, o.name as outlet, o.time_zone
from public.employees e
join public.placements p on p.employee_id=e.id and p.starts_at <= now() and (p.ends_at is null or now()<p.ends_at)
join public.outlets o on o.id=p.outlet_id
where e.active;

create function public.my_account()
returns table(id uuid, business_id uuid, nik text, name text, "position" text, role text, active boolean,
              outlet_id uuid, outlet text, time_zone text)
language sql stable security definer set search_path = '' as $$
  select s.id,s.business_id,s.nik,s.name,s.position,s.role,s.active,s.outlet_id,s.outlet,s.time_zone
  from private.active_staff s where s.id=auth.uid() and (s.sessions_after is null or exists (
    select 1 from auth.sessions se where se.user_id=s.id and se.id=(auth.jwt()->>'session_id')::uuid and se.created_at>s.sessions_after
  ))
$$;

create function public.can_access(action text, outlet_id uuid, subject_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.my_account() me
    join public.outlets o on o.business_id=me.business_id and o.id=$2
    join private.active_staff person on person.business_id=me.business_id and person.id=$3 and person.outlet_id=o.id
    where case
      when $1 in ('own_profile','own_slip') then me.id=person.id
      when $1='manage_people' then me.id<>person.id and
        (me.role='owner' or (me.role='admin' and person.role in ('employee','captain')))
      when $1='team_pay' then me.role='owner' or (me.role='admin' and exists (
        select from public.permissions g where g.employee_id=me.id and g.outlet_id=o.id and g.action=$1))
      when $1='team_roster' then me.role in ('owner','admin') or (me.outlet_id=o.id and (
        me.role='captain' or exists (select from public.permissions g where g.employee_id=me.id and g.outlet_id=o.id and g.action=$1)))
      else false
    end
  )
$$;

create policy business_read on public.businesses for select to authenticated
  using(id in (select me.business_id from public.my_account() me));
create policy outlet_read on public.outlets for select to authenticated
  using(exists(select from public.my_account() me where me.business_id=outlets.business_id and (me.role in ('owner','admin') or me.outlet_id=outlets.id)));
create policy employee_read on public.employees for select to authenticated
  using(exists(select from public.my_account() me where me.business_id=employees.business_id and
    (me.role in ('owner','admin') or me.id=employees.id or public.can_access('team_roster',me.outlet_id,employees.id))));
create policy placement_read on public.placements for select to authenticated
  using(exists(select from public.my_account() me where me.business_id=placements.business_id and
    (me.role in ('owner','admin') or me.id=placements.employee_id or public.can_access('team_roster',placements.outlet_id,placements.employee_id))));
create policy permission_read on public.permissions for select to authenticated
  using(exists(select from public.my_account() me where me.business_id=permissions.business_id and (me.role='owner' or me.id=permissions.employee_id)));
create policy audit_read on public.audit_log for select to authenticated
  using(exists(select from public.my_account() me where me.business_id=audit_log.business_id and me.role='owner'));

create function private.manager(owner_only boolean default false)
returns public.employees language plpgsql stable security definer set search_path = '' as $$
declare actor public.employees;
begin
  select e.* into actor from public.employees e join public.my_account() me on me.id=e.id
    where me.role='owner' or (not owner_only and me.role='admin');
  if not found then raise insufficient_privilege; end if;
  return actor;
end $$;

-- Prefer the assignment in effect at this instant. A future hire or a
-- resigned employee without a current row still needs a directory entry.
create function private.placement_at(person uuid, instant timestamptz)
returns table(assignment public.placements, local_day date, zone text)
language sql stable set search_path = '' as $$
  select p, (instant at time zone o.time_zone)::date, o.time_zone
  from public.placements p join public.outlets o on o.id=p.outlet_id
  where p.employee_id=person
  order by case
    when p.starts_at<=instant and (p.ends_at is null or p.ends_at>instant) then 0
    when p.ends_at is null then 1
    when p.starts_at<p.ends_at then 2
    else 3
  end, p.starts_at desc limit 1
$$;

create function public.directory()
returns table(id uuid, nik text, name text, "position" text, role text, active boolean,
  service_from date, outlet_id uuid, starts_on date, status text)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.employees := private.manager();
begin
  return query select e.id,e.nik,e.name,e.position,e.role,e.active,e.service_from,
    (p.assignment).outlet_id,(p.assignment).starts_on,
    case when not e.active then 'Resign' when (p.assignment).starts_at>now() then 'Terjadwal' else 'Aktif' end
    from public.employees e join lateral private.placement_at(e.id,now()) p on true where e.business_id=actor.business_id order by e.name;
end $$;

create function public.configure_outlet(site uuid, label text, zone text, opening time, closing time,
  business_name text, prefix text) returns void
language plpgsql security definer set search_path = '' as $$
declare actor public.employees := private.manager();
begin
  update public.outlets set name=trim(label),time_zone=zone,opens_at=opening,closes_at=closing
    where id=site and business_id=actor.business_id;
  if not found then raise insufficient_privilege; end if;
  update public.businesses set name=trim(business_name),nik_prefix=upper(trim(prefix)) where id=actor.business_id;
  insert into public.audit_log(business_id,actor_id,action,details) values(actor.business_id,actor.id,'configure_outlet',
    jsonb_build_object('site',site,'zone',zone,'label',label,'opening',opening,'closing',closing,'business_name',business_name,'prefix',prefix));
end $$;

create function public.set_permission(person uuid,site uuid,label text,capability text,enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare actor public.employees := private.manager(true);
begin
  perform from public.employees where id=person and business_id=actor.business_id and active and role<>'owner' for update;
  if not found or not exists(select from public.outlets where id=site and business_id=actor.business_id) then
    raise insufficient_privilege;
  end if;
  if enabled then
    insert into public.permissions values(actor.business_id,site,person,trim(label),capability);
  else
    delete from public.permissions where employee_id=person and outlet_id=site and custom_role=trim(label) and action=capability;
    if not found then raise no_data_found; end if;
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details) values(actor.business_id,actor.id,person,
    'permission',jsonb_build_object('site',site,'label',label,'action',capability,'enabled',enabled));
end $$;

create function public.change_employment(person uuid, operation text, effective date, site uuid default null,
  credited_from date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor public.employees := private.manager(operation='rehire');
  target public.employees;
  previous public.placements;
  work record;
  boundary timestamptz;
begin
  select * into target from public.employees e where e.id=person and e.business_id=actor.business_id
    and e.id<>actor.id and e.role<>'owner' and (actor.role='owner' or e.role in ('employee','captain')) for update;
  if not found then raise insufficient_privilege; end if;
  select * into strict work from private.placement_at(person, now());
  previous := work.assignment;
  if operation in ('transfer','rehire') and not exists(select from public.outlets where id=site and business_id=actor.business_id)
    then raise insufficient_privilege; end if;
  if effective is null or effective < work.local_day then raise exception 'Tanggal telah berlalu'; end if;
  boundary := effective::timestamp at time zone work.zone;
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
        where employee_id=person and id<>previous.id and starts_at>now() and ends_at is null;
    end if;
    update public.placements set ends_on=effective, ends_at=boundary,
      starts_on=least(starts_on,effective), starts_at=least(starts_at,boundary)
      where id=previous.id;
  else raise exception 'Tindakan tidak dikenal';
  end if;
  if operation in ('transfer','rehire') then
    insert into public.placements(business_id,employee_id,outlet_id,starts_on,starts_at)
      values(actor.business_id,person,site,effective,boundary);
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details) values(actor.business_id,actor.id,person,operation,
    jsonb_build_object('previous',previous.outlet_id,'site',site,'effective',effective,'credited_from',credited_from));
end $$;

-- Only the Auth admin API can populate raw_app_meta_data. Never accept
-- provisioning fields from user_metadata. A failed placement rolls back Auth.
create function private.provision_employee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hire jsonb := new.raw_app_meta_data->'temu_hire';
  actor private.active_staff;
  site uuid := (hire->>'outlet_id')::uuid;
  starts date := (hire->>'starts_on')::date;
  access_role text := hire->>'role';
  internal_id text;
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
    values(actor.business_id,new.id,site,starts);
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,new.id,'hire',jsonb_build_object('site',site,'starts_on',starts,'role',access_role));
  return new;
end $$;
-- GoTrue may attach app_metadata in an UPDATE within the same transaction.
create trigger temu_hire after insert or update of raw_app_meta_data on auth.users for each row execute function private.provision_employee();

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.my_account(), public.directory(), public.can_access(text,uuid,uuid),
 public.configure_outlet(uuid,text,text,time,time,text,text), public.set_permission(uuid,uuid,text,text,boolean),
 public.change_employment(uuid,text,date,uuid,date) from public, anon, authenticated;
grant execute on function public.my_account(), public.directory(), public.can_access(text,uuid,uuid),
 public.configure_outlet(uuid,text,text,time,time,text,text), public.set_permission(uuid,uuid,text,text,boolean),
 public.change_employment(uuid,text,date,uuid,date) to authenticated;
