-- Synthetic TEMU-TEST-1 only. Never store binary files, biometrics or raw uploads.
create table private.p208_batches (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references private.p208_machines,
  source text not null,
  imported_by uuid not null references public.employees,
  uploaded_at timestamptz not null default clock_timestamp(),
  first_at timestamptz not null,
  last_at timestamptz not null,
  coverage tstzrange,
  clock_ok boolean not null,
  added integer not null default 0,
  duplicates integer not null,
  unique nulls not distinct(machine_id,source,coverage,clock_ok)
);
create table private.p208_logs (
  machine_id uuid not null references private.p208_machines,
  log_id text not null check(log_id ~ '^[0-9]{1,20}$'),
  batch_id uuid not null references private.p208_batches,
  mapping_id uuid not null references private.p208_mappings,
  local_id text not null,
  employee_id uuid not null references public.employees,
  placement_id uuid not null references public.placements,
  occurred_at timestamptz not null,
  verification text not null check(verification in ('FP','PIN','CARD','UNKNOWN')),
  session_id uuid references private.work_sessions,
  day_id uuid references private.schedule_days,
  primary key(machine_id,log_id)
);
create index p208_log_slot on private.p208_logs(session_id);
create table private.time_proposals (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references private.work_sessions,
  day_id uuid not null references private.schedule_days,
  author_id uuid not null references public.employees,
  proposed_at timestamptz not null default clock_timestamp(),
  happened_at timestamptz not null,
  reason text not null check(length(trim(reason)) between 1 and 500),
  reviewer_id uuid references public.employees check(reviewer_id<>author_id),
  approved boolean,
  decision text check(length(trim(decision)) between 1 and 500),
  reviewed_at timestamptz,
  check(num_nonnulls(reviewer_id,approved,decision,reviewed_at) in (0,4))
);
create unique index one_proposal on private.time_proposals(session_id) where approved is null;
create table private.attendance_locks (
  employee_id uuid not null references public.employees,
  month_start date not null,
  owner_id uuid not null references public.employees,
  locked_at timestamptz not null default clock_timestamp(),
  snapshot jsonb not null,
  primary key(employee_id,month_start)
);
alter table private.p208_batches enable row level security;
alter table private.p208_logs enable row level security;
alter table private.time_proposals enable row level security;
alter table private.attendance_locks enable row level security;

create function public.p208_context() returns jsonb language sql stable security definer set search_path='' as $$
  select public.p208_setup() || jsonb_build_object('actor',auth.uid(),'login',auth.jwt()->>'session_id')
$$;

-- Only the Edge service may pass parsed rows. Check the very same Auth session
-- again, after locking the outlet and mappings against publication and transfers.
create function public.p208_import(actor uuid,login uuid,machine uuid,links jsonb,items jsonb,source text,
    clock_ok boolean,first_time timestamp,last_time timestamp,duplicates int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me public.employees;
  m private.p208_machines;
  batch private.p208_batches;
  covered tstzrange;
  earliest timestamptz;
  latest timestamptz;
  inserted int;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'session_id',login)::text,true);
  me:=private.manager();
  select * into m from private.p208_machines where id=machine and business_id=me.business_id for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.outlets where id=m.outlet_id for update;
  perform from public.placements p join private.p208_mappings l on l.placement_id=p.id
    where l.machine_id=machine order by p.id for share of p;
  perform from auth.sessions where id=login and user_id=actor for share;
  if not found or (private.manager()).business_id<>m.business_id then raise insufficient_privilege; end if;
  if links is distinct from (select jsonb_agg(v order by n)
    from jsonb_array_elements(public.p208_setup()->'mappings') with ordinality t(v,n) where v->>'machineId'=machine::text)
    or jsonb_array_length(items) not between 1 and 5000 then raise invalid_parameter_value; end if;

  select min((x->>'occurredAt')::timestamptz),max((x->>'occurredAt')::timestamptz)
    into earliest,latest from jsonb_array_elements(items) x;
  if latest>clock_timestamp() or num_nonnulls(first_time,last_time)=1 then raise invalid_parameter_value; end if;
  if first_time is not null then
    covered:=tstzrange(first_time at time zone m.zone,last_time at time zone m.zone,'[)');
    if not (covered @> earliest and covered @> latest) or upper(covered)>clock_timestamp()
      or not isfinite(upper(covered)) or not isfinite(lower(covered)) then raise invalid_parameter_value; end if;
  end if;
  select * into batch from private.p208_batches b where b.machine_id=machine and b.source=p208_import.source
    and b.coverage is not distinct from covered and b.clock_ok=p208_import.clock_ok;
  if not found then
    insert into private.p208_batches(machine_id,imported_by,source,first_at,last_at,coverage,clock_ok,duplicates)
      values(machine,actor,source,earliest,latest,covered,clock_ok,duplicates) returning * into batch;

    -- A log never migrates to another schedule. Leave ambiguous times unattached for review.
    with rows as (
      select x.*,e.id mapping from jsonb_to_recordset(items)
        x("logId" text,"localId" text,"occurredAt" timestamptz,verification text,"employeeId" uuid,"placementId" uuid,"outletId" uuid)
      join private.p208_effective e on e.machine_id=machine and e.local_id=x."localId" and e.outlet_id=x."outletId"
        and e.employee_id=x."employeeId" and e.placement_id=x."placementId"
        and x."occurredAt">=e.starts_at and (e.ends_at is null or x."occurredAt"<e.ends_at)
    ), fresh as (
      insert into private.p208_logs(machine_id,log_id,batch_id,mapping_id,local_id,employee_id,placement_id,
        occurred_at,verification,session_id,day_id)
      select machine,r."logId",batch.id,r.mapping,r."localId",r."employeeId",r."placementId",
        r."occurredAt",r.verification,s.id,s.day_id
      from rows r left join lateral (
        select a.id,a.day_id,count(*) over() matches from private.active_sessions a
        where a.placement_id=r."placementId" and r."occurredAt">=a.starts_at-a.open_minutes*interval '1 minute'
          and r."occurredAt"<a.ends_at
          and not exists(select from private.work_sessions old join private.schedule_days od on od.id=old.original_day_id
            where od.placement_id=a.placement_id and old.id<>a.id and od.status='replaced'
              and r."occurredAt">=old.starts_at-a.open_minutes*interval '1 minute' and r."occurredAt"<old.ends_at)
      ) s on s.matches=1
      where not exists(select from private.p208_logs l where l.machine_id=machine and l.log_id=r."logId")
      returning 1
    )
    select count(*) into inserted from fresh;
    if (select count(*) from jsonb_array_elements(items) x join private.p208_logs l
        on l.machine_id=machine and l.log_id=x->>'logId' and l.local_id=x->>'localId'
        and l.occurred_at=(x->>'occurredAt')::timestamptz and l.verification=x->>'verification'
        and l.placement_id=(x->>'placementId')::uuid and l.employee_id=(x->>'employeeId')::uuid
        and m.outlet_id=(x->>'outletId')::uuid)<>jsonb_array_length(items)
      then raise invalid_parameter_value; end if;
    update private.p208_batches b set added=inserted,duplicates=b.duplicates+jsonb_array_length(items)-inserted
      where id=batch.id returning * into batch;
    insert into public.audit_log(business_id,actor_id,action,details)
      values(me.business_id,actor,'p208_import',jsonb_build_object('batch',batch.id,'added',inserted,'machine',machine));
  end if;
  return jsonb_build_object('batch',batch.id,'added',batch.added,'duplicates',batch.duplicates);
end $$;

create function public.p208_history(machine uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me public.employees:=private.manager();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'author',e.name,'uploadedAt',b.uploaded_at,
    'first',b.first_at,'last',b.last_at,'from',lower(b.coverage),'to',upper(b.coverage),'added',b.added,
    'duplicates',b.duplicates,'clockOk',b.clock_ok,'unlinked',coalesce((select jsonb_agg(jsonb_build_object(
      'at',l.occurred_at,'id',l.log_id,'localId',l.local_id,'verification',l.verification))
      from private.p208_logs l where l.batch_id=b.id and l.session_id is null),'[]'))
    order by b.uploaded_at desc)
    from private.p208_batches b join public.employees e on e.id=b.imported_by
    join private.p208_machines m on m.id=b.machine_id where m.business_id=me.business_id and m.id=machine),'[]');
end $$;

-- Project the original schedule and its evidence once, even when a new theme reuses a session ID.
create view private.session_evidence as
select w.id,d.business_id,d.employee_id,d.outlet_id,d.placement_id,d.work_date,d.zone,w.starts_at,w.ends_at,
  coalesce(s.theme,w.theme) theme,coalesce(s.version,d.version) version,coalesce(s.day_id,d.id) day_id,
  s.id is null retired,r.id receipt_id,case when r.id is not null then private.receipt_json(r) end receipt,
  logs.items logs,logs.latest uploaded_at,risk.observed_at,risk.reason risk,
  i.id incident_id,i.approved incident_approved,i.happened_at incident_at,i.reviewed_at incident_review,
  p.id proposal,p.reviewed_at,p.approved,p.happened_at,
  greatest(logs.latest,risk.observed_at,r.received_at,i.created_at) last_evidence,
  exists(select from private.p208_batches b join private.p208_machines m on m.id=b.machine_id
    where m.outlet_id=d.outlet_id and b.coverage @> tstzrange(w.starts_at-o.open_minutes*interval '1 minute',w.ends_at,'[)')
    and exists(select from private.p208_effective e where e.machine_id=m.id and e.placement_id=d.placement_id
      and e.starts_at<=w.starts_at and (e.ends_at is null or e.ends_at>=w.ends_at))) covered
from private.work_sessions w join private.schedule_days d on d.id=w.original_day_id
join public.outlets o on o.id=d.outlet_id
left join private.active_sessions s on s.id=w.id
left join private.qr_receipts r on r.session_id=w.id
left join private.incidents i on i.session_id=w.id
left join lateral (
  select * from private.time_proposals where session_id=w.id order by proposed_at desc limit 1
) p on true
left join lateral (
  select reason,observed_at from private.qr_issues where session_id=w.id
    and reason in ('selfie_required','location_rejected') order by observed_at desc limit 1
) risk on true
left join lateral (
  select max(b.uploaded_at) latest,jsonb_agg(jsonb_build_object('machine',m.name,'logId',l.log_id,
    'occurredAt',l.occurred_at,'verification',l.verification,'clockOk',b.clock_ok,'uploadedAt',b.uploaded_at,
    'version',v.version) order by l.occurred_at,l.log_id) items
  from private.p208_logs l join private.p208_batches b on b.id=l.batch_id
    join private.p208_machines m on m.id=l.machine_id join private.schedule_days v on v.id=l.day_id
  where l.session_id=w.id
) logs on true
where d.status in ('published','replaced') and (s.id is not null or r.id is not null or logs.latest is not null
  or risk.reason is not null or i.id is not null or p.id is not null);

-- No automatic verification until an actual device tolerance is approved.
create view private.session_results as
select se.*,case when valid_at is not null then 'verified'
  when proposal is not null or incident_id is not null or risk is not null or uploaded_at is not null
    or (receipt_id is not null and covered) then 'review'
  when receipt_id is not null or starts_at>statement_timestamp() then 'pending' else 'missing' end state
from (
  select e.*,case when proposal is not null then
      case when approved and reviewed_at>=last_evidence and (incident_id is null or incident_review<=reviewed_at)
        then happened_at end
    when incident_approved and incident_review>=last_evidence then incident_at end valid_at
  from private.session_evidence e
) se;

create or replace view private.team_outcomes as
  select id session_id,state,valid_at verified_at from private.session_results;

create function public.propose_time(site uuid,slot uuid,local_time timestamp,reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.schedule_manager(site); s private.active_sessions; happened timestamptz; ref uuid;
begin
  if me.role<>'captain' then raise insufficient_privilege; end if;
  perform from public.outlets where id=site for update;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=me.business_id;
  if not found then raise insufficient_privilege; end if;
  happened:=local_time at time zone s.zone;
  if happened is null or happened<s.starts_at-s.open_minutes*interval '1 minute' or happened>=s.ends_at
     or s.ends_at>clock_timestamp() or exists(select from private.incidents where session_id=slot and approved is null)
     then raise invalid_parameter_value; end if;
  insert into private.time_proposals(session_id,day_id,author_id,happened_at,reason)
    values(slot,s.day_id,me.id,happened,trim(reason)) returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,s.employee_id,'propose_time',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;

create function public.decide_time(ref uuid,accept boolean,note text)
returns void language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.manager(true); person uuid; site uuid; slot uuid;
begin
  select d.employee_id,d.outlet_id,p.session_id into person,site,slot
    from private.time_proposals p join private.schedule_days d on d.id=p.day_id
    where p.id=ref and d.business_id=me.business_id and me.id not in (p.author_id,d.employee_id);
  if not found then raise insufficient_privilege; end if;
  perform from public.outlets where id=site for update;
  update private.time_proposals p set reviewer_id=me.id,approved=accept,reviewed_at=clock_timestamp(),decision=trim(note)
    where p.id=ref and p.approved is null and (not accept or exists(
      select from private.session_evidence e where e.id=slot and not e.retired and e.day_id=p.day_id
        and (e.last_evidence is null or e.last_evidence<=p.proposed_at)
        and (e.incident_id is null or e.incident_review<=p.proposed_at)));
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,person,'decide_time',jsonb_build_object('id',ref,'slot',slot,'accepted',accept));
end $$;

create function private.attendance_snapshot(person uuid,month_start date)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_agg(jsonb_build_object('sessionId',id,'workDate',work_date,'dayId',day_id,'status',state,
    'verifiedAt',valid_at,'proposal',proposal,'incident',incident_id,'covered',covered,'evidenceAt',last_evidence,
    'retired',retired,'end',ends_at) order by starts_at,id)
  from private.session_results where employee_id=person and work_date>=month_start and work_date<month_start+interval '1 month'
$$;

create function public.lock_attendance(person uuid,month_start date)
returns void language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.manager(true); items jsonb;
begin
  if person=me.id or not exists(select from public.employees where id=person and business_id=me.business_id)
    then raise insufficient_privilege; end if;
  perform from public.outlets where business_id=me.business_id order by id for update;
  perform from public.employees where id=person for update;
  items:=private.attendance_snapshot(person,month_start);
  if extract(day from month_start)<>1 or month_start+interval '1 month'>clock_timestamp() at time zone 'Asia/Jakarta'
    or not exists(select from jsonb_array_elements(items) x where x->>'retired'='false')
    or exists(select from jsonb_array_elements(items) x where x->>'retired'='false'
      and (x->>'status'<>'verified' or x->>'covered'<>'true' or (x->>'end')::timestamptz>clock_timestamp()))
    then raise invalid_parameter_value; end if;
  insert into private.attendance_locks(employee_id,month_start,owner_id,snapshot) values(person,month_start,me.id,items);
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,person,'lock_attendance',jsonb_build_object('month',month_start));
end $$;

create function public.attendance_month(month_start date,site uuid default null)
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
      'start',s.starts_at,'end',s.ends_at,'zone',s.zone,'version',s.version,'theme',s.theme,'outletId',s.outlet_id,
      'retired',s.retired,'receipt',s.receipt,'logs',coalesce(s.logs,'[]'),'covered',s.covered,
      'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain') and site is not null then s.risk end,
      'incident',case when i.id is not null then jsonb_build_object('approved',i.approved,'at',i.happened_at,'kind',i.kind) end,
      'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'at',p.happened_at,'author',a.name,'reason',p.reason,
        'approved',p.approved,'decision',p.decision,'reviewer',o.name,'reviewedAt',p.reviewed_at) order by p.proposed_at)
        from private.time_proposals p join public.employees a on a.id=p.author_id
        left join public.employees o on o.id=p.reviewer_id where p.session_id=s.id),'[]'))
      order by s.starts_at,s.id)
    from private.session_results s join public.employees e on e.id=s.employee_id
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

revoke all on function public.p208_import(uuid,uuid,uuid,jsonb,jsonb,text,boolean,timestamp,timestamp,int)
  from public,anon,authenticated;
grant execute on function public.p208_import(uuid,uuid,uuid,jsonb,jsonb,text,boolean,timestamp,timestamp,int) to service_role;
revoke all on function private.attendance_snapshot(uuid,date),public.p208_context(),public.p208_history(uuid),
  public.propose_time(uuid,uuid,timestamp,text),public.decide_time(uuid,boolean,text),
  public.lock_attendance(uuid,date),public.attendance_month(date,uuid) from public,anon,authenticated;
grant execute on function public.p208_context(),public.p208_history(uuid),public.propose_time(uuid,uuid,timestamp,text),
  public.decide_time(uuid,boolean,text),public.lock_attendance(uuid,date),public.attendance_month(date,uuid) to authenticated;

create or replace function public.my_schedule(first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.my_schedule(first_day) || jsonb_build_object('receipts',coalesce((
    select jsonb_agg(private.receipt_json(r) order by r.received_at) from private.qr_receipts r
      where r.employee_id=auth.uid() and r.work_date between first_day-1 and first_day+7
  ),'[]'::jsonb),'outcomes',coalesce((
    select jsonb_agg(jsonb_build_object('sessionId',id,'state',state,'at',valid_at))
    from private.session_results where employee_id=auth.uid() and work_date between first_day-1 and first_day+7
  ),'[]'::jsonb)) where exists(select from public.my_account())
$$;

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
        'id',s.id,'employeeId',s.employee_id,'name',e.name,'outletId',site,'workDate',s.work_date,
        'start',s.starts_at,'end',s.ends_at,'zone',s.zone,'theme',s.theme,'version',s.version,
        'receipt',case when r.id is not null then private.receipt_json(r) end,
        'state',coalesce(v.state,case when issue.reason is not null then 'review'
          when r.id is not null then 'pending' else 'missing' end),
        'verifiedAt',v.verified_at,'hasLog',exists(select from private.p208_logs where session_id=s.id),
        'risk',case when actor.role in ('captain','owner') then issue.reason end,
        'observedAt',issue.observed_at,
        'hasSelfie',actor.role='owner' and f.session_id is not null,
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
      'rows',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where not retired),'[]'::jsonb),
      'history',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where retired),'[]'::jsonb))
    from cards
  );
end $$;
