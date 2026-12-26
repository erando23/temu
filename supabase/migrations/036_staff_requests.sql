create table private.staff_requests(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses, outlet_id uuid not null references public.outlets,
 employee_id uuid not null references public.employees, author_id uuid not null references public.employees,
 first_day date not null,last_day date not null,day_ids uuid[] not null,
 category text not null check(category in ('leave','half','sick','early')),
 reason text not null check(length(trim(reason)) between 1 and 500),certificate bytea,departed_at timestamp,
 submitted_at timestamptz not null default clock_timestamp(),
 previous_id uuid unique references private.staff_requests,
 status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled')),
 reviewer_id uuid references public.employees, reviewed_at timestamptz,
 decision text check(length(trim(decision)) between 1 and 500)
);
alter table private.staff_requests enable row level security;
revoke all on private.staff_requests from public,anon,authenticated;
create index requests_person on private.staff_requests(employee_id,first_day,last_day) where status in ('approved','pending');
create index requests_site on private.staff_requests(business_id,outlet_id,submitted_at);

create function private.request_days(site uuid,person uuid,first_day date,last_day date)
returns uuid[] language sql stable set search_path='' as $$
 select array_agg(distinct day_id order by day_id) from private.active_sessions
 where employee_id=person and outlet_id=site and work_date between first_day and last_day
$$;

create function public.record_request(site uuid, person uuid, first_day date, last_day date, category text,
 reason text, certificate text default null, departure timestamp default null, previous uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site); days uuid[]; photo bytea; ref uuid;
begin
 perform from public.outlets where id=site for update;
 perform from private.active_staff e where e.id=person and e.outlet_id=site and e.business_id=actor.business_id
   and e.role<>'owner' and private.can_record(actor.role,e.id,site);
 if not found then raise insufficient_privilege; end if;
 if first_day is null or last_day is null or last_day-first_day not between 0 and 30
   or category is null or category not in ('leave','half','sick','early')
   or (category in ('half','early') and first_day<>last_day)
   or ((category='early')<>(departure is not null))
   or (category='sick' and last_day>first_day and certificate is null)
 then raise invalid_parameter_value; end if;
 if certificate is not null then
   if category<>'sick' or length(certificate)>2800000 or certificate not like 'data:image/jpeg;base64,%'
     then raise invalid_parameter_value; end if;
   photo:=decode(split_part(certificate,',',2),'base64');
   if length(photo) not between 100 and 2097152 or substring(photo,1,3)<>decode('ffd8ff','hex')
     or substring(photo,length(photo)-1)<>decode('ffd9','hex') then raise invalid_parameter_value; end if;
 end if;
 if previous is not null and not exists(select from private.staff_requests r where r.id=previous
   and r.employee_id=person and r.outlet_id=site and r.status in ('cancelled','rejected') and r.author_id=actor.id)
   then raise insufficient_privilege; end if;
 days:=private.request_days(site,person,first_day,last_day);
 if days is null or (category='early' and not exists(select from private.attendance_results s
     where s.day_id=any(days) and not s.retired and s.state='verified'
     and (departure at time zone s.zone)>s.valid_at and (departure at time zone s.zone)<s.ends_at
     and (departure at time zone s.zone)<=clock_timestamp())) then raise invalid_parameter_value; end if;
 if exists(select from private.staff_requests r where r.employee_id=person and r.status in ('pending','approved')
    and r.first_day<=record_request.last_day and r.last_day>=record_request.first_day) then raise unique_violation; end if;
 insert into private.staff_requests(business_id,outlet_id,employee_id,author_id,first_day,last_day,day_ids,
   category,reason,certificate,departed_at,previous_id)
 values(actor.business_id,site,person,actor.id,first_day,last_day,days,category,trim(reason),photo,departure,previous)
 returning id into ref;
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,actor.id,person,'record_request',jsonb_build_object('id',ref,'previous',previous));
 return ref;
end $$;

create function public.resolve_request(ref uuid, outcome text, note text) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.employees; r private.staff_requests; site uuid;
begin
 select outlet_id into site from private.staff_requests where id=ref;
 actor:=private.schedule_manager(site);
 perform from public.outlets where id=site for update;
 select * into r from private.staff_requests where id=ref and business_id=actor.business_id and status='pending' for update;
 if not found or outcome is null or not ((outcome='cancelled' and r.author_id=actor.id)
    or (outcome in ('approved','rejected') and actor.role in ('admin','owner')
      and actor.id not in (r.author_id,r.employee_id))) then raise insufficient_privilege; end if;
 if nullif(trim(note),'') is null then raise invalid_parameter_value; end if;
 if outcome='approved' then
   if r.day_ids is distinct from private.request_days(site,r.employee_id,r.first_day,r.last_day)
    or exists(select from private.attendance_results s where s.day_id=any(r.day_ids) and not s.retired and
      (s.state='review' or (r.category in ('leave','sick') and (s.valid_at is not null or s.receipt_id is not null))))
    or (r.category='early' and not exists(select from private.attendance_results s where s.day_id=any(r.day_ids)
      and not s.retired and s.state='verified' and s.valid_at<(r.departed_at at time zone s.zone)
      and (r.departed_at at time zone s.zone)<s.ends_at))
   then raise object_not_in_prerequisite_state; end if;
 end if;
 update private.staff_requests set reviewer_id=actor.id,status=outcome,decision=trim(note),reviewed_at=clock_timestamp() where id=ref;
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,actor.id,r.employee_id,'resolve_request',jsonb_build_object('id',ref,'status',outcome));
end $$;

create function public.request_board() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor record;
begin
 select * into actor from public.my_account();
 if not found or actor.role='purchasing' then raise insufficient_privilege; end if;
 return jsonb_build_object('people',coalesce((select jsonb_agg(jsonb_build_object(
   'id',e.id,'site',o.id,'name',e.name,'outlet',o.name) order by o.name,e.name)
   from private.active_staff e join public.outlets o on o.id=e.outlet_id
   where e.business_id=actor.business_id and e.role<>'owner' and (actor.role in ('admin','owner')
   or (actor.role='captain' and e.outlet_id=actor.outlet_id and private.can_record(actor.role,e.id,e.outlet_id)))),'[]'),
   'requests',coalesce((select jsonb_agg(jsonb_build_object(
     'id',r.id,'person',e.id,'name',e.name,'outlet',o.name,'category',r.category,'reason',r.reason,
     'first',r.first_day,'last',r.last_day,'departure',r.departed_at,'status',r.status,
     'author',a.name,'reviewer',v.name,'decision',r.decision,'previous',r.previous_id,
     'created',r.submitted_at,'reviewed',r.reviewed_at,'proof',r.certificate is not null,
     'mine',actor.id=r.author_id,'canReview',actor.role in ('admin','owner') and actor.id not in (r.employee_id,r.author_id),
     'canRevise',actor.id=r.author_id and r.status in ('cancelled','rejected')
        and not exists(select from private.staff_requests next where next.previous_id=r.id))
     order by (r.status='pending') desc,r.submitted_at desc)
     from private.staff_requests r join public.employees e on e.id=r.employee_id join public.outlets o on o.id=r.outlet_id
     join public.employees a on a.id=r.author_id left join public.employees v on v.id=r.reviewer_id
     where r.business_id=actor.business_id and (actor.role in ('admin','owner') or r.employee_id=actor.id
       or (actor.role='captain' and r.author_id=actor.id and r.outlet_id=actor.outlet_id))),'[]'));
end $$;

create function public.request_proof(ref uuid) returns text language sql stable security definer set search_path='' as $$
 select replace(encode(r.certificate,'base64'),chr(10),'') from private.staff_requests r
 join public.my_account() a on a.business_id=r.business_id
 where r.id=ref and (a.role in ('admin','owner') or (a.role='captain' and a.outlet_id=r.outlet_id and a.id=r.author_id)
   or (a.role<>'purchasing' and a.id=r.employee_id))
$$;
revoke all on function private.request_days(uuid,uuid,date,date) from public,anon,authenticated;
revoke all on function public.record_request(uuid,uuid,date,date,text,text,text,timestamp,uuid),
 public.resolve_request(uuid,text,text),public.request_board(),public.request_proof(uuid) from public,anon;
grant execute on function public.record_request(uuid,uuid,date,date,text,text,text,timestamp,uuid),
 public.resolve_request(uuid,text,text),public.request_board(),public.request_proof(uuid) to authenticated;

create view private.day_exceptions as
select d.id day_id,w.id session_id,
 case when r.category='sick' and r.certificate is not null then 'Sakit dibayar'
      when r.category='half' then 'Izin 0,5' when r.category='early' then 'Pulang awal 0,5'
      else 'Izin' end label,
 (r.category in ('leave','sick') or (d.kind='split' and w.id=d.session_ids[2])) excused
from private.staff_requests r join private.schedule_days d on d.id=any(r.day_ids)
 join private.work_sessions w on w.id=any(d.session_ids)
where r.status='approved' and d.status='published';
revoke all on private.day_exceptions from public,anon,authenticated;
create or replace view private.session_results as
select se.*,case when valid_at is not null then 'verified'
  when not retired and x.excused then 'excused'
  when proposal is not null or incident_id is not null or risk is not null or uploaded_at is not null
    or (receipt_id is not null and covered) then 'review'
  when receipt_id is not null or starts_at>statement_timestamp() then 'pending'
  when not retired and statement_timestamp()>=greatest(d.attendance_close,se.ends_at)
    then 'absent' else 'missing' end state
from (
  -- The latest decision wins. Pending cases and later evidence still require review.
  select e.*,case when proposal is not null and (incident_id is null or reviewed_at>=incident_review) then
      case when approved and (last_evidence is null or reviewed_at>=last_evidence)
        then happened_at end
    when incident_approved and incident_review>=last_evidence
      and (proposal is null or incident_review>reviewed_at) then incident_at
    when receipt->>'status'='recorded' and not retired and risk is null
      and proposal is null and incident_id is null
      then (receipt->>'receivedAt')::timestamptz end valid_at
  from private.session_evidence e
) se join private.schedule_days d on d.id=se.day_id
 left join private.day_exceptions x on x.session_id=se.id and x.day_id=se.day_id;

create function private.exception_label(slot uuid) returns text language sql stable set search_path='' as $$
 select label from private.day_exceptions where session_id=slot
$$;
revoke all on function private.exception_label(uuid) from public,anon,authenticated;
create function private.protect_excused() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from private.day_exceptions x where x.day_id=old.id)
 then raise exception 'Hari dengan izin yang sudah disahkan tidak dapat diganti.'; end if;
 return new;
end $$;
create trigger protect_excused before update of status on private.schedule_days
 for each row when (old.status='published' and new.status<>'published') execute function private.protect_excused();


create or replace function public.report_incident(site uuid,slot uuid,kind text,local_time timestamp,reason text,evidence text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  s private.active_sessions;
  happened timestamptz;
  ref uuid;
begin

  perform from public.outlets where id=site for update;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=actor.business_id;
  if not found or exists(select from private.day_exceptions where session_id=slot and excused) or not private.can_record(actor.role,s.employee_id,site) then raise insufficient_privilege; end if;
  happened:=local_time at time zone s.zone;
  if happened is null or not (s.attendance_window @> happened) or happened>clock_timestamp()
    then raise invalid_parameter_value; end if;
  if exists(select from private.time_proposals where session_id=slot and approved is null)
    then raise object_not_in_prerequisite_state; end if;
  insert into private.incidents(business_id,outlet_id,employee_id,session_id,day_id,kind,happened_at,reason,evidence,author_id)
    values(s.business_id,site,s.employee_id,slot,s.day_id,kind,happened,trim(reason),trim(evidence),actor.id)
    returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(s.business_id,actor.id,s.employee_id,'report_incident',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;

create or replace function public.propose_time(site uuid,slot uuid,local_time timestamp,reason text,forgot boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.schedule_manager(site); s private.active_sessions; happened timestamptz; ref uuid;
begin

  perform from public.outlets where id=site for update;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=me.business_id;
  if not found or exists(select from private.day_exceptions where session_id=slot and excused) or not private.can_record(me.role,s.employee_id,site) then raise insufficient_privilege; end if;
  happened:=local_time at time zone s.zone;
  if happened is null or not (s.attendance_window @> happened)
     or s.ends_at>clock_timestamp() or exists(select from private.incidents where session_id=slot and approved is null)
     then raise invalid_parameter_value; end if;
  insert into private.time_proposals(session_id,day_id,author_id,happened_at,reason,forgot)
    values(slot,s.day_id,me.id,happened,trim(reason),forgot) returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,s.employee_id,'propose_time',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;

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
  if not found or s.id is distinct from slot or exists(select from private.day_exceptions where session_id=slot and excused) then return '{"error":"session"}'; end if;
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

create or replace function public.attendance_month(month_start date,site uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me public.employees;
begin
  if site is null then
    select e.* into me from public.my_account() a join public.employees e on e.id=a.id;
    if not found then raise insufficient_privilege; end if;
  else me:=private.schedule_manager(site);
  end if;
  if extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
  return jsonb_build_object('now',statement_timestamp(),'sessions',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'name',e.name,'employeeId',e.id,'workDate',s.work_date,
      'start',s.starts_at,'end',s.ends_at,
      'lateAfter',s.starts_at+private.grace_at(s.outlet_id,s.starts_at)*interval '1 minute','zone',s.zone,'version',s.version,'theme',s.theme,'outletId',s.outlet_id,
      'retired',s.retired,'receipt',s.receipt,'logs',coalesce(s.logs,'[]'),'covered',s.covered,
      'appeal',case when site is null or private.can_record(me.role,s.employee_id,s.outlet_id) then appeal.reason end,
      'canReport',site is not null and private.can_record(me.role,s.employee_id,s.outlet_id),
      'appealTo',private.appeal_to(e.role,s.outlet_id),
      'forgotAppeal',coalesce(appeal.forgot,false),'forgotNumber',s.forgot_number,'late',s.late,
      'exception',private.exception_label(s.id),'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain','admin') and site is not null then s.risk end,
      'incident',case when i.id is not null then jsonb_build_object('approved',i.approved,'at',i.happened_at,'kind',i.kind) end,
      'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'at',p.happened_at,'author',a.name,'canReview',me.role in ('admin','owner') and me.id not in (p.author_id,s.employee_id),'reason',p.reason,'forgot',p.forgot,
        'approved',p.approved,'decision',p.decision,'reviewer',o.name,'reviewedAt',p.reviewed_at) order by p.proposed_at)
        from private.time_proposals p join public.employees a on a.id=p.author_id
        left join public.employees o on o.id=p.reviewer_id where p.session_id=s.id),'[]'))
      order by s.starts_at,s.id)
    from private.attendance_results s join public.employees e on e.id=s.employee_id
    left join private.absence_appeals appeal on appeal.session_id=s.id
    left join private.incidents i on i.id=s.incident_id
    where s.business_id=me.business_id and ((site is null and s.employee_id=me.id) or s.outlet_id=site)
      and s.work_date>=month_start and s.work_date<month_start+interval '1 month'),'[]'),
    'locks',coalesce((select jsonb_agg(jsonb_build_object('employeeId',l.employee_id,'name',e.name,'at',l.locked_at,
      'changed',l.snapshot is distinct from private.attendance_snapshot(l.employee_id,attendance_month.month_start)))
      from private.attendance_locks l join public.employees e on e.id=l.employee_id
      where l.month_start=attendance_month.month_start and e.business_id=me.business_id and me.role='owner'
        and site is not null and exists(select from private.schedule_days d where d.employee_id=l.employee_id
          and d.outlet_id=site and d.work_date>=attendance_month.month_start
          and d.work_date<attendance_month.month_start+interval '1 month')),'[]'));
end $$;

create or replace function public.team_status(site uuid,work_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  today date;
begin
  select (statement_timestamp() at time zone time_zone)::date into today from public.outlets where id=site;
  return (
    with current_slots as (
      select s.* from private.active_sessions s
      where s.outlet_id=site and s.business_id=actor.business_id and (s.work_date=work_day
        or (work_day=today and s.work_date between today-1 and today+1
          and statement_timestamp()>=s.starts_at-s.open_minutes*interval '1 minute' and statement_timestamp()<s.ends_at))
    ), slots as (
      select id,employee_id,work_date,starts_at,ends_at,zone,theme,version,false retired from current_slots
      union all
      -- A theme-only edit can reuse one slot over many schedule versions.
      -- Start from its unique original day and exclude IDs still active.
      select w.id,d.employee_id,d.work_date,w.starts_at,w.ends_at,d.zone,w.theme,d.version,true
      from private.schedule_days d join private.work_sessions w on w.original_day_id=d.id
      where d.business_id=actor.business_id and d.outlet_id=site and d.work_date=work_day
        and d.status in ('published','replaced') and not exists(select from current_slots c where c.id=w.id)
    ), cards as (
      select s.retired,s.starts_at,e.name,s.id,jsonb_build_object(
        'id',s.id,'employeeId',s.employee_id,'name',e.name,'position',e.position,'outletId',site,'workDate',s.work_date,
        'start',s.starts_at,'end',s.ends_at,
      'lateAfter',s.starts_at+private.grace_at(site,s.starts_at)*interval '1 minute','zone',s.zone,'theme',s.theme,'version',s.version,
        'receipt',case when r.id is not null then private.receipt_json(r) end,
        'exception',private.exception_label(s.id),'state',coalesce(v.state,case when issue.reason is not null then 'review'
          when r.id is not null then 'pending' else 'missing' end),
        'forgotNumber',v.forgot_number,'late',v.late,'verifiedAt',v.verified_at,'hasLog',exists(select from private.p208_logs where session_id=s.id),
        'risk',issue.reason,'canReport',private.can_record(actor.role,s.employee_id,site),
        'canReview',actor.role in ('admin','owner') and actor.id not in (s.employee_id,i.author_id),
        'observedAt',issue.observed_at,
        'hasSelfie',actor.role in ('admin','owner') and actor.id<>s.employee_id and f.session_id is not null,
        'incident',case when i.id is not null then jsonb_build_object('id',i.id,'kind',i.kind,
          'happenedAt',i.happened_at,'reason',i.reason,'evidence',i.evidence,'author',a.name,
          'approved',i.approved,'decision',i.decision,'reviewer',o.name) end
      ) card
      from slots s join public.employees e on e.id=s.employee_id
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
      where not s.retired or i.id is not null or r.id is not null or issue.reason is not null or v.session_id is not null
    )
    select jsonb_build_object('serverTime',statement_timestamp(),
      'daysOff',coalesce((
        select jsonb_agg(jsonb_build_object('employeeId',e.id,'name',e.name,'position',e.position) order by e.name,e.id)
        from private.visible_days d join public.employees e on e.id=d.employee_id and e.business_id=d.business_id
        where d.business_id=actor.business_id and d.outlet_id=site and d.work_date=work_day
          and d.status='published' and d.kind='off'
      ),'[]'::jsonb),
      'rows',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where not retired),'[]'::jsonb),
      'history',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where retired),'[]'::jsonb))
    from cards
  );
end $$;

create or replace function public.my_schedule(first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.my_schedule(first_day) || jsonb_build_object('receipts',coalesce((
    select jsonb_agg(private.receipt_json(r) order by r.received_at) from private.qr_receipts r
      where r.employee_id=auth.uid() and r.work_date between first_day-1 and first_day+7
  ),'[]'::jsonb),'outcomes',coalesce((
    select jsonb_agg(jsonb_build_object('sessionId',id,'exception',private.exception_label(id),'state',state,'at',valid_at,'forgotNumber',forgot_number,'late',late) order by starts_at)
    from private.attendance_results where employee_id=auth.uid() and work_date between first_day-1 and first_day+7
  ),'[]'::jsonb)) where exists(select from public.my_account())
$$;
