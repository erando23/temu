-- Array containment supports indexed lookup by session ID.
create index published_sessions on private.schedule_days using gin(session_ids) where status='published';

-- OFFSET 0 keeps these lookups correlated instead of expanding all employees.
create or replace view private.session_evidence as
select w.id,d.business_id,d.employee_id,d.outlet_id,d.placement_id,d.work_date,d.zone,w.starts_at,w.ends_at,
  coalesce(s.theme,w.theme) theme,coalesce(s.version,d.version) version,coalesce(s.day_id,d.id) day_id,
  s.id is null retired,r.id receipt_id,case when r.id is not null then private.receipt_json(r) end receipt,
  logs.items logs,logs.latest uploaded_at,risk.observed_at,risk.reason risk,
  i.id incident_id,i.approved incident_approved,i.happened_at incident_at,i.reviewed_at incident_review,
  p.id proposal,p.reviewed_at,p.approved,p.happened_at,
  greatest(logs.latest,risk.observed_at,r.received_at,i.created_at,coverage.first_at) last_evidence,
  coverage.first_at is not null covered
from private.session_windows w join private.schedule_days d on d.id=w.original_day_id
left join lateral (
  select min(b.uploaded_at) first_at
  from private.p208_batches b join private.p208_machines m on m.id=b.machine_id
  where m.outlet_id=d.outlet_id and w.in_placement and b.coverage @> w.attendance_window
    -- Consecutive local IDs can cover one window. Ignore mappings clipped away by a transfer.
    and (select range_agg(tstzrange(e.starts_at,e.ends_at)) from private.p208_effective e
      where e.machine_id=m.id and e.placement_id=d.placement_id
        and (e.ends_at is null or e.starts_at<e.ends_at)) @> w.attendance_window
) coverage on true
-- Same membership as active_sessions, reusing the session window above.
-- A new revision may keep the original ID but change the theme or version.
left join lateral (
  select w.id,x.id day_id,x.version,x.themes[array_position(x.session_ids,w.id)] theme
  from private.visible_days x
  where w.in_placement and x.status='published' and x.session_ids @> array[w.id]
  offset 0
) s on true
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

create or replace view private.forgotten_checkins as
with candidates as (
  select session_id from private.absence_appeals where forgot
  union select session_id from private.incidents where kind='forgot' and approved
  union select session_id from private.time_proposals where forgot and approved
)
select s.id,row_number() over (
  partition by s.employee_id,date_trunc('month',s.work_date::timestamp)
  order by s.work_date,s.starts_at,s.id) as forgot_number
from candidates c cross join lateral (
    select r.* from private.session_results r where r.id=c.session_id offset 0
  ) s
where not s.retired and s.state='verified' and s.receipt_id is null and s.uploaded_at is null;

create index work_sessions_day on private.work_sessions(original_day_id);
create index qr_receipts_session on private.qr_receipts(session_id);

create or replace function public.save_pay_input(month_start date,person_id uuid,category text,amounts jsonb,reason text,expected uuid,job_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
  biz uuid:=actor.business_id; board jsonb; subject_key text; start_date date; item record;
  latest private.pay_inputs; ref uuid;
  fixed_keys text[]:=array['salary','transport','position','fuel','meal','sop','discipline','performance'];
  variable_keys text[]:=array['thr','overtime','extra','fine'];
begin
  if category is null or category not in ('job','person','month','access') or
    (actor.role<>'owner' and category<>'month') or person_id is null then raise insufficient_privilege; end if;
  if nullif(trim(reason),'') is null or length(trim(reason))>500 or jsonb_typeof(amounts) is distinct from 'object'
  then raise invalid_parameter_value; end if;
  perform from public.businesses where id=biz for update;
  perform from public.employees e where e.business_id=biz and e.id=person_id and
    (e.position=job_name or (actor.role='owner' and exists(select from private.payslips s where s.person=e.id
      and s.current_version and s.period=month_start and s.snapshot#>>'{employee,job}'=job_name)))
    and (category<>'access' or (e.role='admin' and e.active)) for share;
  if not found then raise insufficient_privilege; end if;
  -- Validate period, membership and Manager permissions without computing a payslip.
  board:=public.payroll_board(month_start);
  if not exists(select from jsonb_array_elements(board->'people') p where p->>'id'=person_id::text)
    then raise insufficient_privilege; end if;
  subject_key:=case when category='job' then job_name else person_id::text end;
  start_date:=case when category='access' then date '2000-01-01' else month_start end;
  latest:=private.pay_version(biz,category,subject_key,start_date);
  if latest.id is distinct from expected then raise sqlstate '55000'; end if;
  for item in select * from jsonb_each(amounts) loop
    if category='access' then
      if not item.key=any(variable_keys) or item.value<>'true'::jsonb then raise invalid_parameter_value; end if;
      continue;
    end if;
    if category='month' then
      if actor.role<>'owner' and not ((board->'allowed') ? item.key) then raise insufficient_privilege; end if;
      if not item.key=any(variable_keys) and item.key<>'adjustment' then raise invalid_parameter_value; end if;
    elsif not item.key=any(fixed_keys) and not (category='person' and item.key in ('health','bpjs','employer'))
      then raise invalid_parameter_value;
    end if;
    if item.value='null'::jsonb and item.key<>'salary' then continue; end if;
    if jsonb_typeof(item.value)<>'number' or item.value::text !~ '^-?[0-9]{1,13}$'
      or abs(item.value::text::numeric)>1000000000000 or (item.key<>'adjustment' and item.value::text::numeric<0)
      or (item.key='meal' and item.value::text::numeric<>15000) then raise invalid_parameter_value; end if;
  end loop;
  if actor.role<>'owner' then
    if amounts='{}' then raise invalid_parameter_value; end if;
    amounts:=coalesce(latest.amounts,'{}')||amounts;
  end if;
  insert into private.pay_inputs(business_id,scope,subject,effective,amounts,author,approved,reason)
    values(biz,category,subject_key,start_date,amounts,actor.id,actor.role='owner',trim(reason)) returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(biz,actor.id,person_id,'pay_input',jsonb_build_object('version',ref,'scope',category,'effective',start_date));
  return ref;
end $$;

-- Checking whether a shift is over only needs the published session times.
create or replace function public.close_board(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
 board jsonb:=public.payroll_board(month_start);
 saved private.payslips;
 src jsonb;
 next_month date:=(month_start+interval '1 month')::date;
begin
 board:=board||jsonb_build_object('actor',actor.id,'login',auth.jwt()->>'session_id',
   'locked',coalesce((select jsonb_agg(person) from private.payslips
    where business_id=actor.business_id and period=month_start and current_version and reopen_reason is null),'[]'));
 if person_id is null then return board; end if;
 select * into saved from private.payslips where person=person_id and period=month_start and business_id=actor.business_id and current_version;
 if found and saved.reopen_reason is null then
   return board||jsonb_build_object('slip',saved.result||jsonb_build_object('id',saved.id,'employeeId',saved.person,
     'period',saved.period,'version',saved.version,'lockedAt',saved.locked_at,'actor',saved.actor,
     'snapshot',saved.snapshot,'key',saved.request_id));
 end if;
 src:=(public.payroll_board(month_start,person_id)-'people'-'allowed'-'access')||
   jsonb_build_object('rules','T15.2',
   'revisionAttempt',(select e.id from private.cash_events e where e.slip=saved.id and e.kind='reopen'
     order by e.recorded desc limit 1),
   'previous',saved.id,'revision',saved.reopen_reason,'employee',(select p from jsonb_array_elements(board->'people') p where p->>'id'=person_id::text),
   'unfinished',exists(select from public.placements p join public.outlets o on o.id=p.outlet_id
     where p.employee_id=person_id and p.starts_on<next_month and (p.ends_on is null or p.ends_on>month_start)
       and (statement_timestamp() at time zone o.time_zone)::date<next_month)
     or exists(select from private.active_sessions a where a.employee_id=person_id
       and a.work_date>=month_start and a.work_date<next_month and a.ends_at>statement_timestamp()),
   'later',((saved.id is null and exists(select from private.debt_period_locks where person=person_id and period>month_start)) or exists(select from private.payslips where person=person_id and period<month_start and current_version and reopen_reason is not null)),
   'pending',exists(select from private.staff_requests r where r.employee_id=person_id and r.status='pending'
     and r.last_day>=month_start and r.first_day<next_month)
     or exists(select from private.incidents i join private.schedule_days d on d.id=i.day_id
       where i.employee_id=person_id and i.approved is null and d.work_date>=month_start and d.work_date<next_month));
 return board||jsonb_build_object('source',src||jsonb_build_object('sourceVersion',md5(src::text)));
end $$;
