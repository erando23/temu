-- Keep the legacy admin key so current sessions, identity and history survive the rename.
alter table public.employees drop constraint employees_role_check,
  add constraint employees_role_check check(role in ('employee','purchasing','captain','admin','owner'));
alter policy permission_read on public.permissions using (exists(
  select from public.my_account() m where m.business_id=permissions.business_id
    and (m.role='owner' or (permissions.action='team_roster' and (m.role='admin' or m.id=permissions.employee_id)))));
alter table private.qr_receipts add column scanned_site uuid references public.outlets(id);

create or replace function private.outlet_rights(person uuid,site uuid) returns jsonb
language sql stable set search_path='' as $$
  select case
    when e.role in ('admin','owner') then jsonb_build_object(
      'hours',true,'approval',true,'attendance',true)
    when e.role='captain' and e.outlet_id=o.id and lower(trim(o.name))<>'dapur produksi'
      then jsonb_strip_nulls(jsonb_build_object(
        'planning',not ('planning'=any(coalesce(l.blocked,'{}'))),
        'split',case when lower(trim(e.position))<>'kitchen spv' then exists(
          select from private.split_permissions sp where sp.person_id=e.id and sp.site_id=o.id) end))
    end
  from private.active_staff e join public.outlets o on o.business_id=e.business_id and o.id=site
  left join private.outlet_limits l on l.person_id=e.id and l.site_id=o.id
  where e.id=person
$$;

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
    and (role='owner' or (role='admin' and access_role in ('employee','captain','purchasing')));
  if not found or access_role not in ('employee','captain','purchasing','admin') or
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
    and e.id<>actor.id and e.role<>'owner' and (actor.role='owner' or e.role in ('employee','captain','purchasing')) for update;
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

create or replace function public.edit_employee(person uuid,expected_name text,expected_position text,full_name text,job text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  target public.employees;
  new_name text:=trim(full_name);
  new_position text:=trim(job);
begin
  select * into target from public.employees e
    where e.id=person and e.business_id=actor.business_id and e.active
      and e.id<>actor.id and e.role<>'owner'
      and (actor.role='owner' or e.role in ('employee','captain','purchasing')) for update;
  if not found then raise insufficient_privilege; end if;
  if target.name is distinct from expected_name or target.position is distinct from expected_position then
    raise serialization_failure;
  end if;
  if new_name is null or new_position is null or length(new_name) not between 1 and 80
    or length(new_position) not between 1 and 80 or new_name ~ '[[:cntrl:]]' or new_position ~ '[[:cntrl:]]'
    then raise invalid_parameter_value; end if;
  if target.name=new_name and target.position=new_position then return; end if;
  update public.employees set name=new_name,position=new_position where id=target.id;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,target.id,'edit_employee',jsonb_build_object(
      'name_changed',target.name<>new_name,'position_changed',target.position<>new_position));
end $$;

create or replace function public.can_access(action text,outlet_id uuid,subject_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.my_account() me
    join public.outlets o on o.business_id=me.business_id and o.id=$2
    join private.active_staff person on person.business_id=me.business_id and person.id=$3 and person.outlet_id=o.id
    where case
      when $1='own_profile' then me.id=person.id
      when $1='own_slip' then me.role='owner' and me.id=person.id
      when $1='team_pay' then me.role='owner'
      when $1='manage_people' then me.id<>person.id and
        (me.role='owner' or (me.role='admin' and person.role in ('employee','captain','purchasing')))
      when $1='team_roster' then me.role in ('owner','admin') or (me.outlet_id=o.id and (
        me.role='captain' or me.role='employee' and exists (select from public.permissions g where g.employee_id=me.id and g.outlet_id=o.id and g.action=$1)))
      else false
    end
  )
$$;

create or replace function public.outlet_access() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
    'person',e.id,'site',o.id,'rights',private.outlet_rights(e.id,o.id)))
    from private.active_staff e join public.outlets o on o.business_id=e.business_id
    where e.business_id=actor.business_id and (e.role='admin' or
      (e.role='captain' and e.outlet_id=o.id and lower(trim(o.name))<>'dapur produksi'))),'[]');
end $$;

create or replace function public.set_outlet_access(site uuid,person uuid,expected jsonb,rights jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  prior jsonb;
  blocked_actions text[];
begin
  perform from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.employees e where e.id=person and e.business_id=actor.business_id
    and e.active and e.role='captain' for update;
  if not found then raise insufficient_privilege; end if;
  prior:=private.outlet_rights(person,site);
  if prior is null then raise insufficient_privilege; end if;
  if expected is distinct from prior then raise serialization_failure; end if;
  if jsonb_typeof(rights) is distinct from 'object' then raise invalid_parameter_value; end if;
  if (select count(*) from jsonb_object_keys(rights))<>(select count(*) from jsonb_object_keys(prior))
    or exists(select from jsonb_each(rights) x where not (prior ? x.key) or jsonb_typeof(x.value)<>'boolean')
    then raise invalid_parameter_value; end if;
  if rights=prior then return; end if;
  select array_agg(key order by key) into blocked_actions from jsonb_each(rights)
    where key<>'split' and value='false'::jsonb;
  if blocked_actions is null then
    delete from private.outlet_limits where person_id=person and site_id=site;
  else
    insert into private.outlet_limits values(person,site,blocked_actions)
      on conflict (person_id,site_id) do update set blocked=excluded.blocked;
  end if;
  if prior->'split' is distinct from rights->'split' then
    perform private.set_split_permission(site,person,(rights->>'split')::boolean);
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,person,'set_outlet_access',
      jsonb_build_object('site',site,'before',prior,'after',rights));
end $$;

create or replace function public.set_split_permission(site uuid,person uuid,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.manager();
  if not coalesce(private.outlet_rights(person,site) ? 'split',false) then raise insufficient_privilege; end if;
  perform private.set_split_permission(site,person,enabled);
end $$;

create or replace function public.create_outlet(label text, zone text, opening time, closing time)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  outlet_name text:=trim(label);
  site uuid;
begin
  if outlet_name is null or length(outlet_name) not between 1 and 80 or outlet_name ~ '[[:cntrl:]]'
    or zone is null or zone not in ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')
    or opening is null or closing is null or opening=time '24:00' or opening=closing
    or extract(second from opening)<>0 or extract(second from closing)<>0
    then raise exception 'Periksa nama, zona waktu dan jam operasional outlet.'; end if;
  perform from public.businesses where id=actor.business_id for update;
  if exists(select from public.outlets o where o.business_id=actor.business_id and lower(trim(o.name))=lower(outlet_name))
    then raise exception 'Nama outlet sudah digunakan.'; end if;
  insert into public.outlets(business_id,name,time_zone,opens_at,closes_at)
    values (actor.business_id,outlet_name,zone,opening,closing) returning id into site;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'create_outlet',jsonb_build_object('site',site,'label',outlet_name,
      'zone',zone,'opening',opening,'closing',closing));
  return site;
end $$;

create or replace function public.set_permission(person uuid,site uuid,label text,capability text,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if capability is distinct from 'team_roster' and (select role from public.my_account()) is distinct from 'owner' then raise insufficient_privilege; end if;
  perform private.manager();
  if enabled is null or (enabled and (capability is distinct from 'team_roster' or not exists(
    select from private.active_staff where id=person and outlet_id=site and role='employee')))
    then raise insufficient_privilege; end if;
  perform private.set_permission(person,site,label,capability,enabled);
end $$;

create or replace function private.set_permission(person uuid,site uuid,label text,capability text,enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare actor public.employees := private.manager();
begin
  if capability is distinct from 'team_roster' and (select role from public.my_account()) is distinct from 'owner' then raise insufficient_privilege; end if;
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

create or replace function public.view_selfie(slot uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  photo text;
  subject uuid;
begin
  select replace(encode(f.jpeg,'base64'),chr(10),''),r.employee_id into photo,subject
    from private.selfies f join private.qr_receipts r on r.id=f.receipt_id
    where f.session_id=slot and r.business_id=actor.business_id and r.employee_id<>actor.id;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,subject,'view_selfie',jsonb_build_object('slot',slot));
  return photo;
end $$;

create or replace function private.receipt_json(r private.qr_receipts) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',r.id,'sessionId',r.session_id,'receivedAt',r.received_at,'status',r.status,
    'outlet',(select o.name from public.outlets o where o.id=coalesce(r.scanned_site,r.outlet_id)))
$$;

create or replace function public.check_in(slot uuid,token text,device uuid,lat float8,lng float8,accuracy float8,selfie text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me record;
  login_at timestamptz;
  s private.active_sessions;
  q private.qr_settings;
  r private.qr_receipts;
  received timestamptz;
  issued timestamptz;
  problem text;
  distance_m float8;
  precision_m constant integer:=20;
  jumps integer;
  risk text;
  snapshot bytea;
begin
  -- Same lock order as publish_schedule. Readers at one outlet run in
  -- parallel, while duplicate scans for one employee serialize.
  perform from public.outlets where id=(select outlet_id from public.my_account()) for share;
  perform from public.employees where id=auth.uid() for update;
  perform from private.registration where employee_id=auth.uid() for share;
  select created_at into login_at from auth.sessions where user_id=auth.uid()
    and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>clock_timestamp()) for share;
  select * into me from public.my_account();
  if login_at is null or not found then return '{"error":"login"}'; end if;
  if not public.can_attend(device) then return '{"error":"device"}'; end if;
  select * into r from private.qr_receipts where employee_id=me.id and session_id=slot;
  if found then return private.receipt_json(r); end if;

  received:=clock_timestamp();
  select a.* into s from private.active_sessions a join public.placements p on p.id=a.placement_id
    where a.employee_id=me.id and a.business_id=me.business_id and a.outlet_id=me.outlet_id
    and p.starts_at<=received and (p.ends_at is null or p.ends_at>received)
    and a.starts_at-a.open_minutes*interval '1 minute'<=received and received<a.ends_at
    order by a.starts_at limit 1;
  if not found or s.id is distinct from slot then return '{"error":"session"}'; end if;
  if token is null or length(token)<>118 or token !~ '^[0-9a-f-]{36}\.[0-9]{16}\.[0-9a-f]{64}$'
    then return '{"error":"invalid_qr"}'; end if;
  select * into q from private.qr_settings where outlet_id::text=split_part(token,'.',1);
  issued:=to_timestamp(split_part(token,'.',2)::float8/1000000);
  if not found or token<>private.sign_qr(q,issued) or issued>received then return '{"error":"invalid_qr"}'; end if;
  if received>=issued+q.ttl_seconds*interval '1 second' then return '{"error":"expired_qr"}'; end if;
  if issued<login_at then return '{"error":"fresh_qr"}'; end if;

  if q.outlet_id<>s.outlet_id and (me.role not in ('admin','purchasing') or not exists(
    select from public.outlets where id=q.outlet_id and business_id=me.business_id)) then problem:='wrong_outlet';
  elsif lat is null or lng is null or accuracy is null or lat not between -90 and 90 or lng not between -180 and 180
     or accuracy<=0 or accuracy>='Infinity'::float8 then problem:='invalid_location';
  elsif accuracy>q.radius_m then problem:='weak_location';
  else
    distance_m:=12742000*asin(sqrt(least(1,
      sin(radians(lat-q.latitude)/2)^2+cos(radians(lat))*cos(radians(q.latitude))*sin(radians(lng-q.longitude)/2)^2)));
    if distance_m>q.radius_m then problem:='outside_radius'; end if;
  end if;
  if problem is not null then
    insert into private.qr_issues(business_id,outlet_id,employee_id,session_id,observed_at,reason,distant_qr_at)
      values(s.business_id,s.outlet_id,s.employee_id,slot,received,problem,
        case when problem='outside_radius' and accuracy<=precision_m and distance_m>q.radius_m+5000 then issued end);
    return jsonb_build_object('error',problem);
  end if;

  select count(distinct distant_qr_at) filter(where observed_at>=received-interval '60 seconds'),
    case when bool_or(reason='location_rejected') then 'location_rejected'
         when bool_or(reason='selfie_required') then 'selfie_required' end
    into jumps,risk from private.qr_issues where session_id=slot and employee_id=me.id;
  if accuracy<=precision_m and jumps>0 and risk is distinct from 'location_rejected'
     and (risk is null or jumps>=2) then
    risk:=case when jumps>=2 then 'location_rejected' else 'selfie_required' end;
    insert into private.qr_issues(business_id,outlet_id,employee_id,session_id,observed_at,reason)
      values(s.business_id,s.outlet_id,s.employee_id,slot,received,risk);
    return jsonb_build_object('error',risk);
  end if;
  if risk='location_rejected' or (risk='selfie_required' and selfie is null) then
    return jsonb_build_object('error',risk);
  end if;
  if risk='selfie_required' then
    if length(selfie)>220000 or selfie!~ '^[A-Za-z0-9+/]+={0,2}$' or length(selfie)%4<>0 then
      return '{"error":"invalid_selfie"}';
    end if;
    begin
      snapshot:=decode(selfie,'base64');
    exception when data_exception then return '{"error":"invalid_selfie"}';
    end;
    if octet_length(snapshot) not between 256 and 163840 or
       substring(snapshot for 3)<>decode('ffd8ff','hex') or
       position(decode('ffda','hex') in snapshot)=0 or
       substring(snapshot from octet_length(snapshot)-1)<>decode('ffd9','hex') then
      return '{"error":"invalid_selfie"}';
    end if;
  end if;

  insert into private.qr_receipts(business_id,outlet_id,placement_id,employee_id,session_id,day_id,
    version,work_date,starts_at,ends_at,zone,received_at,scanned_site)
    values(s.business_id,s.outlet_id,s.placement_id,me.id,slot,s.day_id,
      s.version,s.work_date,s.starts_at,s.ends_at,s.zone,received,q.outlet_id) returning * into r;
  if snapshot is not null then
    insert into private.selfies(session_id,receipt_id,jpeg) values(slot,r.id,snapshot);
  end if;
  return private.receipt_json(r);
end $$;
