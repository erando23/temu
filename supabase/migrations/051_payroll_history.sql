-- Keep credited service independent of later resignations and rehires.
alter table public.placements add column credited_service date;
update public.placements p set credited_service=coalesce(
 (select (a.details->>'credited_from')::date from public.audit_log a
  where a.subject_id=p.employee_id and a.action='rehire' and (a.details->>'effective')::date<=p.starts_on
  order by a.at_time desc limit 1),
 (select (s.snapshot->>'joined')::date from private.payslips s
  where s.person=p.employee_id and s.current_version and s.snapshot->>'joined' is not null
    and s.period<p.ends_on and s.period+interval '1 month'>p.starts_on order by s.period limit 1),
 case when exists(select from public.audit_log a where a.subject_id=e.id and a.action='rehire')
   then (select min(q.starts_on) from public.placements q where q.employee_id=e.id)
   else e.service_from end)
from public.employees e where e.id=p.employee_id;
alter table public.placements alter column credited_service set not null;

create function private.capture_service() returns trigger language plpgsql set search_path='' as $$
begin
 select service_from into new.credited_service from public.employees where id=new.employee_id;
 return new;
end $$;
create trigger capture_service before insert on public.placements for each row execute function private.capture_service();

create function private.period_staff(biz uuid,first_day date,until_day date)
returns table(id uuid,name text,nik text,"position" text,role text,service_from date)
language sql stable set search_path='' as $$
 select e.id,e.name::text,e.nik::text,coalesce(s.snapshot#>>'{employee,job}',e.position)::text,e.role::text,
   coalesce((s.snapshot->>'joined')::date,h.joined)
 from public.employees e
 left join private.payslips s on s.person=e.id and s.period=first_day and s.current_version
 cross join lateral (
   select min(p.credited_service) joined from public.placements p join public.outlets o on o.id=p.outlet_id
   where p.employee_id=e.id and p.starts_on<until_day
     and (p.ends_at is null or (p.starts_at<p.ends_at and p.ends_at>first_day::timestamp at time zone o.time_zone))
 ) h
 where e.business_id=biz and e.role<>'owner' and (h.joined<until_day or s.id is not null)
$$;
revoke all on function private.period_staff(uuid,date,date) from public,anon,authenticated;

-- Every active date requires a published choice, including leave and days off.
-- A resignation ends scheduling on the effective date. Retain any actual work that day.
-- Owner-only simulation inputs. Read current decisions without copying proofs or payroll amounts.
create or replace function public.work_days(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
 people jsonb;
 joined date;
 next_month date:=(month_start+interval '1 month')::date;
begin
 if month_start is null or extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'nik',e.nik,'joined',e.service_from)
   order by e.name,e.id),'[]') into people
 from private.period_staff(actor.business_id,month_start,next_month) e;
 if person_id is null then return jsonb_build_object('people',people,'days','[]'::jsonb); end if;
 select (item->>'joined')::date into joined from jsonb_array_elements(people) item where item->>'id'=person_id::text;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object('people',people,'days',(
   with dates as (
     select d.*,o.name outlet_name from private.visible_days d join public.outlets o on o.id=d.outlet_id
     where d.employee_id=person_id and d.business_id=actor.business_id and d.work_date>=greatest(joined,month_start)
       and d.work_date<next_month
   ), slots as (
     select a.day_id,jsonb_agg(jsonb_build_object(
       'id',a.id,'start',a.starts_at,'verifiedAt',a.valid_at,'forgotNumber',a.forgot_number,
       'lateAfter',a.starts_at+private.grace_at(a.outlet_id,a.starts_at)*interval '1 minute',
       'status',private.display_state(a.day_id,a.state)) order by a.starts_at,a.id) items
     from private.attendance_results a where a.employee_id=person_id and a.business_id=actor.business_id
       and not a.retired and a.work_date>=month_start and a.work_date<next_month group by a.day_id
   )
   select coalesce(jsonb_agg(jsonb_build_object(
     'employeeId',person_id,'outletId',d.outlet_id,'outlet',d.outlet_name,'workDate',d.work_date,
     'kind',case when d.kind='long' and lower(trim(d.outlet_name))='dapur produksi' then 'kitchen' else d.kind end,
     'pending',exists(select from private.staff_requests p where p.employee_id=person_id
        and p.status='pending' and d.work_date between p.first_day and p.last_day),
     'exception',case when r.category='sick' and r.certificate is null then 'leave' else r.category end,
     'sessions',coalesce(s.items,'[]'::jsonb)) order by d.work_date),'[]')
   from dates d left join slots s on s.day_id=d.id
   left join private.staff_requests r on r.employee_id=person_id and r.status='approved' and d.id=any(r.day_ids)
   where d.status='published'
 ),'missing',(
   select coalesce(jsonb_agg(month_start+i order by i),'[]') from generate_series(0,next_month-month_start-1) i
   where month_start+i>=joined and exists(
     select from public.placements p where p.employee_id=person_id and p.starts_on<=month_start+i
       and (p.ends_on is null or month_start+i<p.ends_on))
   and not exists(select from private.visible_days d where d.employee_id=person_id
     and d.work_date=month_start+i and d.status='published')
 ),'mixedService',(select count(distinct p.credited_service)>1 from public.placements p
   where p.employee_id=person_id and p.starts_on<next_month and (p.ends_on is null or
     (p.ends_on>=month_start and p.starts_at<p.ends_at))),
 'drafts',exists(select from private.visible_days d where d.employee_id=person_id and d.status='draft'
   and d.work_date>=greatest(joined,month_start) and d.work_date<next_month));
end $$;

create or replace function private.payroll_board(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
  biz uuid:=actor.business_id; owner_mode boolean:=actor.role='owner';
  next_month date:=(month_start+interval '1 month')::date;
  staff jsonb; target public.employees; permissions private.pay_inputs; standard private.pay_inputs;
  individual private.pay_inputs; entries private.pay_inputs; attendance jsonb; evaluation jsonb;
  payload jsonb; visible jsonb; active_full boolean;
begin
  if month_start is null or month_start not between '2000-01-01' and '2099-12-01' or extract(day from month_start)<>1
  then raise invalid_parameter_value; end if;
  if not owner_mode then
    permissions:=private.pay_version(biz,'access',actor.id::text,'infinity');
    if coalesce(permissions.amounts,'{}')='{}' then raise insufficient_privilege; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'nik',e.nik,'job',e.position,'role',e.role)
    order by e.name,e.id),'[]') into staff
  from private.period_staff(biz,month_start,next_month) e where owner_mode or e.role<>'admin';
  payload:=jsonb_build_object('people',staff,'allowed',coalesce(permissions.amounts,'{}'));
  if person_id is null then return payload; end if;
  if not exists(select from jsonb_array_elements(staff) s where s->>'id'=person_id::text)
    then raise insufficient_privilege; end if;
  select * into strict target from public.employees where id=person_id and business_id=biz;
  entries:=private.pay_version(biz,'month',person_id::text,month_start);
  if not owner_mode then
    select coalesce(jsonb_object_agg(key,value),'{}') into visible from jsonb_each(entries.amounts)
      where permissions.amounts ? key;
    return payload||jsonb_build_object('month',jsonb_build_object('id',entries.id,'values',visible));
  end if;
  select e.service_from,e.position into strict target.service_from,target.position
    from private.period_staff(biz,month_start,next_month) e where e.id=person_id;
  standard:=private.pay_version(biz,'job',target.position,month_start);
  individual:=private.pay_version(biz,'person',person_id::text,month_start);
  if target.role='admin' then permissions:=private.pay_version(biz,'access',person_id::text,'infinity'); end if;
  attendance:=public.work_days(month_start,person_id);
  select not exists(
    select from generate_series(0,next_month-month_start-1) i where not exists(
      select from public.placements p join public.outlets o on o.id=p.outlet_id
      where p.employee_id=person_id and p.starts_on<=month_start+i
        and (p.ends_at is null or (p.starts_at<p.ends_at and p.ends_at>(month_start+i)::timestamp at time zone o.time_zone))))
    into active_full;
  with history as (
    select * from private.reviews r where r.person=person_id and r.business_id=biz
      and r.joined=target.service_from and r.period<=month_start
  ), tenure as (select * from history where kind='status' order by effective desc,recorded desc limit 1),
  grade as (select * from history where period=month_start and kind='score' and approved)
  select jsonb_build_object('stage',(select stage from tenure),
    'passed',(select effective from tenure where stage='passed'),
    'points',greatest(0,100-coalesce((select sum(points) from history where period=month_start),0)),
    'minimum',(select minimum from private.review_rules where business_id=biz and job=target.position
      and effective<=month_start order by effective desc limit 1),
    'performance',(select percent from grade),'scoreId',(select id from grade),
    'ruleId',(select rule_id from grade)) into evaluation;
  payload:=payload||jsonb_build_object('joined',target.service_from,'partial',not active_full,
    'job',jsonb_build_object('id',standard.id,'since',standard.effective,'values',coalesce(standard.amounts,'{}')),
    'person',jsonb_build_object('id',individual.id,'since',individual.effective,'values',coalesce(individual.amounts,'{}')),
    'month',jsonb_build_object('id',entries.id,'values',coalesce(entries.amounts,'{}'),'reason',entries.reason,'approved',entries.approved),
    'access',jsonb_build_object('id',permissions.id,'values',coalesce(permissions.amounts,'{}')),
    'evaluation',evaluation,'missing',attendance->'missing','mixedService',attendance->'mixedService',
    'days',attendance->'days','drafts',attendance->'drafts');
  return payload||jsonb_build_object('sourceVersion',md5(jsonb_build_array('T12.1',month_start,person_id,target.position,payload-'people')::text));
end $$;

create or replace function public.save_pay_input(month_start date,person_id uuid,category text,amounts jsonb,reason text,expected uuid,job_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
  biz uuid:=actor.business_id; board jsonb; subject_key text; start_date date; item record;
  latest private.pay_inputs; ref uuid;
  fixed_keys text[]:=array['salary','transport','position','fuel','meal','sop','discipline','performance'];
  variable_keys text[]:=array['tax','bpjs','employer','thr','overtime','extra','fine'];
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
  board:=public.payroll_board(month_start,person_id);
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
    elsif not item.key=any(fixed_keys) and not (category='person' and item.key='health')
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
create or replace function public.post_payslip(caller uuid,login uuid,month_start date,person_id uuid,
 expected text,request_id uuid,computed jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.employees; board jsonb; src jsonb; ref uuid; item jsonb; cut bigint; loan uuid; old_slip private.payslips;
begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',caller,'session_id',login,'role','authenticated')::text,true);
 actor:=private.manager(true);
 perform from public.businesses where id=actor.business_id for update;
 perform from public.employees where business_id=actor.business_id and id in (caller,person_id) order by id for update;
 perform from public.outlets where business_id=actor.business_id order by id for share;
 board:=public.close_board(month_start,person_id);
 if board?'slip' then
   if board#>>'{slip,key}'=request_id::text and board#>>'{slip,snapshot,sourceVersion}'=expected and board#>'{slip,capacity}'=computed->'capacity'
     then return board->'slip'; end if;
   raise object_not_in_prerequisite_state;
 end if;
 src:=board->'source';
 if expected is null or src->>'sourceVersion' is distinct from expected or src->>'unfinished'<>'false'
    or src->'missing' is distinct from '[]'::jsonb or src->>'mixedService' is distinct from 'false'
    or src->>'later'<>'false' or src->>'pending'<>'false' or src->>'drafts'<>'false'
    or (src#>>'{month,approved}') is distinct from 'true' or jsonb_array_length(src->'days')=0
    or computed->>'net' is null or (computed->>'net')::numeric<0 or (computed->>'net')::numeric%1000<>0
 then raise object_not_in_prerequisite_state; end if;
 update private.payslips set current_version=false where id=(src->>'previous')::uuid
   and current_version and reopen_reason is not null returning * into old_slip;
 if found then
   insert into private.loan_entries(id,loan_id,action,amount,occurred,period,note,actor,reversal)
   select gen_random_uuid(),loan_id,'undo',-amount,occurred,period,'Revisi slip v'||old_slip.version,caller,id
   from private.loan_entries where slip_id=old_slip.id;
   update private.loans set version=version+1 where id in
     (select loan_id from private.loan_entries where slip_id=old_slip.id);
 end if;
 insert into private.payslips(business_id,person,period,actor,request_id,snapshot,result,version)
 values(actor.business_id,person_id,month_start,actor.id,request_id,src,computed,coalesce(old_slip.version,0)+1) returning id into ref;
 insert into private.debt_period_locks values(person_id,month_start) on conflict do nothing;
 for item in select * from jsonb_array_elements(computed#>'{plan,rows}') loop
   cut:=(item->>'cut')::bigint;
   if cut=0 then continue; end if;
   loan:=(item->>'id')::uuid;
   if cut<0 or cut>(item->>'due')::bigint or not exists(select from private.loans
     where id=loan and person=person_id and business_id=actor.business_id and state='active')
     or (exists(select from private.loan_entries where loan_id=loan and period>month_start)
         and cut>coalesce((select -amount from private.loan_entries where loan_id=loan and slip_id=old_slip.id),0))
   then raise object_not_in_prerequisite_state; end if;
   insert into private.loan_entries(id,loan_id,action,amount,occurred,period,note,actor,slip_id)
   values(gen_random_uuid(),loan,'payroll',-cut,(month_start+interval '1 month - 1 day')::date,
     month_start,'Potongan slip '||to_char(month_start,'YYYY-MM'),caller,ref);
   update private.loans set version=version+1 where id=loan;
 end loop;
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,caller,person_id,'lock_payslip',jsonb_build_object('slip',ref,'period',month_start));
 return public.close_board(month_start,person_id)->'slip';
end $$;
revoke all on function public.post_payslip(uuid,uuid,date,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.post_payslip(uuid,uuid,date,uuid,text,uuid,jsonb) to service_role;


create or replace function public.cash_board(month_start date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
begin
 if month_start is null or extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(s.result||jsonb_build_object(
   'id',s.id,'version',s.version,'person',s.person,'current',s.current_version,
   'reopened',s.reopen_reason,'employee',s.snapshot->'employee','outlet',s.snapshot#>>'{days,-1,outlet}',
   'site',s.snapshot#>>'{days,-1,outletId}','locked',s.locked_at,
   'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'actual',e.actual,
     'amount',e.amount,'proof',e.proof,'recorded',e.recorded) order by e.recorded)
     from private.cash_events e where e.slip=s.id),'[]')) order by s.snapshot#>>'{employee,name}',s.version),'[]')
   from private.payslips s where s.business_id=actor.business_id and s.period=month_start);
end $$;


-- Keep each review attempt in history, still enforce one payment per slip version.
alter table private.cash_events drop constraint cash_events_slip_kind_key,
 drop constraint cash_events_kind_check,
 add constraint cash_events_kind_check check(kind in ('hand','signature','confirm','objection','reopen','cancel'));
create unique index cash_once on private.cash_events(slip,kind) where kind not in ('reopen','cancel');

create function public.cancel_revision(ref uuid,attempt uuid,reason text)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(true); s private.payslips;
begin
 perform from public.businesses where id=actor.business_id for update;
 actor:=private.manager(true);
 select * into s from private.payslips where id=ref and business_id=actor.business_id for update;
 if not found then raise insufficient_privilege; end if;
 if nullif(trim(reason),'') is null or length(reason)>500 then raise invalid_parameter_value; end if;
 if not s.current_version or s.reopen_reason is null or attempt is null or attempt is distinct from
   (select id from private.cash_events where slip=ref and kind='reopen' order by recorded desc limit 1)
 then raise object_not_in_prerequisite_state; end if;
 update private.payslips set reopen_reason=null where id=ref;
 insert into private.cash_events(slip,actor,kind,actual,proof)
 values(ref,actor.id,'cancel',(statement_timestamp() at time zone (select time_zone from public.my_account()))::date,trim(reason));
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,actor.id,s.person,'cash_cancel',jsonb_build_object('slip',ref,'attempt',attempt));
end $$;
revoke all on function public.cancel_revision(uuid,uuid,text) from public,anon;
grant execute on function public.cancel_revision(uuid,uuid,text) to authenticated;
