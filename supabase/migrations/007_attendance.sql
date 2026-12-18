-- The screen receives a revocable random credential once. Only the server
-- knows the HMAC key. Screen rotation also invalidates outstanding QR codes.
create table private.qr_settings (
  outlet_id uuid primary key references public.outlets,
  latitude float8 not null check(latitude between -90 and 90),
  longitude float8 not null check(longitude between -180 and 180),
  radius_m integer not null check(radius_m between 10 and 1000),
  ttl_seconds integer not null check(ttl_seconds between 10 and 120),
  screen_hash bytea unique not null,
  signing_key bytea not null default extensions.gen_random_bytes(32)
);

create table private.qr_receipts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  outlet_id uuid not null references public.outlets,
  placement_id uuid not null references public.placements,
  employee_id uuid not null references public.employees,
  session_id uuid not null references private.work_sessions,
  day_id uuid not null references private.schedule_days,
  version integer not null,
  work_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  zone text not null,
  received_at timestamptz not null,
  status text not null default 'pending' check(status='pending'),
  unique(employee_id,session_id)
);
create index qr_by_outlet on private.qr_receipts(outlet_id,work_date);

-- No coordinates, raw device IDs, QR strings or images in attendance records.
create table private.qr_issues (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  outlet_id uuid not null references public.outlets,
  employee_id uuid not null references public.employees,
  session_id uuid not null references private.work_sessions,
  observed_at timestamptz not null,
  reason text not null check(reason in ('invalid_location','weak_location','outside_radius','wrong_outlet'))
);
create index qr_incidents on private.qr_issues(outlet_id,observed_at);
alter table private.qr_settings enable row level security;
alter table private.qr_receipts enable row level security;
alter table private.qr_issues enable row level security;

create function public.qr_outlets() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'lat',q.latitude,'lng',q.longitude,
    'radius',q.radius_m,'seconds',q.ttl_seconds,'minutes',o.open_minutes) order by o.name)
  from public.outlets o left join private.qr_settings q on o.id=q.outlet_id
    where o.business_id=(private.manager()).business_id
$$;

create function public.configure_qr(site uuid,lat float8,lng float8,radius integer,seconds integer,rotate boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  credential text;
begin
  perform from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  if rotate then
    credential:=encode(extensions.gen_random_bytes(16),'hex');
    insert into private.qr_settings(outlet_id,latitude,longitude,radius_m,ttl_seconds,screen_hash)
      values(site,lat,lng,radius,seconds,extensions.digest(credential,'sha256'))
      on conflict(outlet_id) do update set latitude=lat,longitude=lng,radius_m=radius,ttl_seconds=seconds,
        screen_hash=excluded.screen_hash,signing_key=excluded.signing_key;
  else
    update private.qr_settings set latitude=lat,longitude=lng,radius_m=radius,ttl_seconds=seconds,
      signing_key=extensions.gen_random_bytes(32) where outlet_id=site;
    if not found then raise exception 'Buat kode layar terlebih dahulu.'; end if;
  end if;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'configure_qr',
      jsonb_build_object('site',site,'radius',radius,'seconds',seconds,'rotate',rotate));
  return credential;
end $$;

create function private.sign_qr(q private.qr_settings, issued timestamptz) returns text
language sql immutable strict set search_path='' as $$
  select payload||'.'||encode(extensions.hmac(convert_to(payload,'UTF8'),q.signing_key,'sha256'),'hex')
    from (select q.outlet_id::text||'.'||(extract(epoch from issued)*1000000)::bigint::text payload) p
$$;

create function public.issue_qr(credential text) returns jsonb
language sql security definer set search_path='' as $$
  select jsonb_build_object('qr',private.sign_qr(q,statement_timestamp()),'outlet',o.name,
    'serverTime',statement_timestamp(),'zone',o.time_zone,'seconds',q.ttl_seconds)
  from private.qr_settings q join public.outlets o on o.id=q.outlet_id
  where q.screen_hash=extensions.digest(credential,'sha256')
$$;

create function private.receipt_json(r private.qr_receipts) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('id',r.id,'sessionId',r.session_id,'receivedAt',r.received_at,'status',r.status)
$$;

-- Include receipts atomically with the week so a reload never briefly offers
-- a second scan while waiting for another API call.
alter function public.my_schedule(date) set schema private;
create function public.my_schedule(first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.my_schedule(first_day) || jsonb_build_object('receipts',coalesce((
    select jsonb_agg(private.receipt_json(r) order by r.received_at) from private.qr_receipts r
      where r.employee_id=auth.uid() and r.work_date between first_day-1 and first_day+7
  ),'[]'::jsonb))
$$;

create function public.check_in(slot uuid,token text,device uuid,lat float8,lng float8,accuracy float8)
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

  if q.outlet_id<>s.outlet_id then problem:='wrong_outlet';
  elsif lat is null or lng is null or accuracy is null or lat not between -90 and 90 or lng not between -180 and 180
     or accuracy<=0 or accuracy>='Infinity'::float8 then problem:='invalid_location';
  elsif accuracy>q.radius_m then problem:='weak_location';
  else
    distance_m:=12742000*asin(sqrt(least(1,
      sin(radians(lat-q.latitude)/2)^2+cos(radians(lat))*cos(radians(q.latitude))*sin(radians(lng-q.longitude)/2)^2)));
    if distance_m>q.radius_m then problem:='outside_radius'; end if;
  end if;
  if problem is not null then
    insert into private.qr_issues(business_id,outlet_id,employee_id,session_id,observed_at,reason)
      values(s.business_id,s.outlet_id,s.employee_id,slot,received,problem);
    return jsonb_build_object('error',problem);
  end if;

  insert into private.qr_receipts(business_id,outlet_id,placement_id,employee_id,session_id,day_id,
    version,work_date,starts_at,ends_at,zone,received_at)
    values(s.business_id,s.outlet_id,s.placement_id,me.id,slot,s.day_id,
      s.version,s.work_date,s.starts_at,s.ends_at,s.zone,received) returning * into r;
  return private.receipt_json(r);
end $$;

revoke all on all functions in schema private from public,anon,authenticated;
revoke all on function public.issue_qr(text),public.qr_outlets(),public.configure_qr(uuid,float8,float8,integer,integer,boolean),
  public.my_schedule(date),public.check_in(uuid,text,uuid,float8,float8,float8) from public,anon,authenticated;
grant execute on function public.issue_qr(text) to service_role;
grant execute on function public.qr_outlets(),public.configure_qr(uuid,float8,float8,integer,integer,boolean),
  public.my_schedule(date),public.check_in(uuid,text,uuid,float8,float8,float8) to authenticated;
