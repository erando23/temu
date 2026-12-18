-- Manual evidence stays independent of original QR and machine records.
create table private.incidents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  outlet_id uuid not null references public.outlets,
  employee_id uuid not null references public.employees,
  session_id uuid not null unique references private.work_sessions,
  day_id uuid not null references private.schedule_days,
  kind text not null check(kind in ('camera','internet','p208','qr','gps')),
  happened_at timestamptz not null,
  reason text not null check(length(trim(reason)) between 1 and 500),
  evidence text not null check(length(evidence)<=500),
  author_id uuid not null references public.employees,
  created_at timestamptz not null default now(),
  approved boolean,
  reviewer_id uuid references public.employees check(reviewer_id not in (author_id,employee_id)),
  reviewed_at timestamptz,
  decision text check(length(trim(decision)) between 1 and 500),
  check(num_nonnulls(approved,reviewer_id,reviewed_at,decision) in (0,4))
);
alter table private.incidents enable row level security;

create function public.report_incident(site uuid,slot uuid,kind text,local_time timestamp,reason text,evidence text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  s private.active_sessions;
  happened timestamptz;
  ref uuid;
begin
  if actor.role<>'captain' then raise insufficient_privilege; end if;
  perform from public.outlets where id=site for share;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=actor.business_id;
  if not found then raise insufficient_privilege; end if;
  happened:=local_time at time zone s.zone;
  if happened is null or happened<s.starts_at-s.open_minutes*interval '1 minute' or
     happened>=s.ends_at or happened>clock_timestamp() then raise invalid_parameter_value; end if;
  insert into private.incidents(business_id,outlet_id,employee_id,session_id,day_id,kind,happened_at,reason,evidence,author_id)
    values(s.business_id,site,s.employee_id,slot,s.day_id,kind,happened,trim(reason),trim(evidence),actor.id)
    returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(s.business_id,actor.id,s.employee_id,'report_incident',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;

create function public.decide_incident(ref uuid,accept boolean,note text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager(true);
  item private.incidents;
begin
  update private.incidents set reviewer_id=actor.id,approved=accept,reviewed_at=clock_timestamp(),decision=trim(note)
    where id=ref and business_id=actor.business_id and actor.id not in (author_id,employee_id)
      and reviewer_id is null returning * into item;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(item.business_id,actor.id,item.employee_id,'decide_incident',
      jsonb_build_object('id',ref,'slot',item.session_id,'approved',accept));
end $$;

-- Retain only the trial signal, never raw coordinates or device identifiers.
alter table private.qr_issues add column distant_qr_at timestamptz;
alter table private.qr_issues drop constraint qr_issues_reason_check;
alter table private.qr_issues add check(reason in ('invalid_location','weak_location','outside_radius','wrong_outlet',
  'selfie_required','location_rejected'));
create index qr_issue_slot on private.qr_issues(session_id,observed_at desc);

-- One compact camera snapshot per challenged receipt. No object URL or
-- separate upload that could be orphaned if registration expires mid-scan.
create table private.selfies (
  session_id uuid primary key references private.work_sessions,
  receipt_id uuid unique not null references private.qr_receipts on delete cascade,
  jpeg bytea not null check(octet_length(jpeg) between 256 and 163840)
);
alter table private.selfies enable row level security;

create function public.view_selfie(slot uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager(true);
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

-- Replace the six-argument entry point so direct RPC calls cannot skip
-- the challenge. Reuse 007 checks and locks before evaluating a jump.
drop function public.check_in(uuid,text,uuid,float8,float8,float8);
create function public.check_in(slot uuid,token text,device uuid,lat float8,lng float8,accuracy float8,selfie text default null)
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
    version,work_date,starts_at,ends_at,zone,received_at)
    values(s.business_id,s.outlet_id,s.placement_id,me.id,slot,s.day_id,
      s.version,s.work_date,s.starts_at,s.ends_at,s.zone,received) returning * into r;
  if snapshot is not null then
    insert into private.selfies(session_id,receipt_id,jpeg) values(slot,r.id,snapshot);
  end if;
  return private.receipt_json(r);
end $$;

-- T08 can replace this projection with the one active decision per slot,
-- preserving original receipts, manual evidence and their timestamps.
create view private.team_outcomes as
  select session_id,case when approved then 'verified' else 'review' end state,
    case when approved then happened_at end verified_at
  from private.incidents;

create function public.team_status(site uuid,work_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  today date;
begin
  select (statement_timestamp() at time zone time_zone)::date into today from public.outlets where id=site;
  return jsonb_build_object('serverTime',statement_timestamp(),'rows',coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',s.id,'employeeId',s.employee_id,'name',e.name,'outletId',site,'workDate',s.work_date,
      'start',s.starts_at,'end',s.ends_at,'zone',s.zone,'theme',s.theme,'version',s.version,
      'receipt',case when r.id is not null then private.receipt_json(r) end,
      'state',coalesce(v.state,case when issue.reason is not null then 'review'
        when r.id is not null then 'pending' else 'missing' end),
      'verifiedAt',v.verified_at,
      'risk',case when actor.role in ('captain','owner') then issue.reason end,
      'observedAt',issue.observed_at,
      'hasSelfie',actor.role='owner' and f.session_id is not null,
      'incident',case when i.id is not null then jsonb_build_object('id',i.id,'kind',i.kind,
        'happenedAt',i.happened_at,'reason',i.reason,'evidence',i.evidence,'author',a.name,
        'approved',i.approved,'decision',i.decision,'reviewer',o.name) end
    ) order by s.starts_at,e.name,s.id)
    from private.active_sessions s join public.employees e on e.id=s.employee_id
    left join private.qr_receipts r on r.session_id=s.id and r.employee_id=s.employee_id and r.outlet_id=site
    left join private.selfies f on f.receipt_id=r.id
    left join private.incidents i on i.session_id=s.id
    left join public.employees a on a.id=i.author_id
    left join public.employees o on o.id=i.reviewer_id
    left join private.team_outcomes v on v.session_id=s.id
    left join lateral (
      select reason,observed_at from private.qr_issues
      where session_id=s.id and reason in ('selfie_required','location_rejected') order by observed_at desc limit 1
    ) issue on true
    where s.outlet_id=site and s.business_id=actor.business_id and (s.work_date=work_day
      or (work_day=today and s.work_date between today-1 and today+1
        and statement_timestamp()>=s.starts_at-s.open_minutes*interval '1 minute' and statement_timestamp()<s.ends_at))
  ),'[]'::jsonb));
end $$;

revoke all on function public.check_in(uuid,text,uuid,float8,float8,float8,text),
  public.report_incident(uuid,uuid,text,timestamp,text,text),public.decide_incident(uuid,boolean,text),
  public.view_selfie(uuid),public.team_status(uuid,date) from public,anon,authenticated;
grant execute on function public.check_in(uuid,text,uuid,float8,float8,float8,text),
  public.report_incident(uuid,uuid,text,timestamp,text,text),public.decide_incident(uuid,boolean,text),
  public.view_selfie(uuid),public.team_status(uuid,date) to authenticated;
