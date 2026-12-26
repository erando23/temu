-- Append-only input versions. No cash, payment, debt, or slip writes.
create table private.pay_inputs(
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  scope text not null check(scope in ('job','person','month','access')),
  subject text not null,
  effective date not null check(extract(day from effective)=1),
  amounts jsonb not null check(jsonb_typeof(amounts)='object'),
  author uuid not null references public.employees,
  approved boolean not null,
  reason text not null check(length(trim(reason)) between 1 and 500),
  created timestamptz not null default clock_timestamp()
);
create index pay_latest on private.pay_inputs(business_id,scope,subject,effective desc,created desc);
alter table private.pay_inputs enable row level security;
revoke all on private.pay_inputs from public,anon,authenticated;

create function private.pay_version(biz uuid,category text,target text,period date)
returns private.pay_inputs language sql stable set search_path='' as $$
  select p from private.pay_inputs p where business_id=biz and scope=category and subject=target
    and effective<=period and (scope<>'month' or effective=period)
  order by effective desc,created desc limit 1
$$;
revoke all on function private.pay_version(uuid,text,text,date) from public,anon,authenticated;

create function public.can_input_pay() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.my_account() a where a.role='admin'
   and (private.pay_version(a.business_id,'access',a.id::text,'infinity')).amounts<>'{}')
$$;
revoke all on function public.can_input_pay() from public,anon;
grant execute on function public.can_input_pay() to authenticated;

create function public.payroll_board(month_start date,person_id uuid default null)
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
  from public.employees e where e.business_id=biz and e.role<>'owner' and (owner_mode or e.role<>'admin')
    and e.service_from<next_month and exists(select from public.placements p join public.outlets o on o.id=p.outlet_id
      where p.employee_id=e.id and p.starts_on<next_month and (p.ends_at is null or
        (p.starts_at<p.ends_at and p.ends_at>month_start::timestamp at time zone o.time_zone)));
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
    'evaluation',evaluation,'days',attendance->'days','drafts',attendance->'drafts');
  return payload||jsonb_build_object('sourceVersion',md5(jsonb_build_array('T12.1',month_start,person_id,target.position,payload-'people')::text));
end $$;

create function public.save_pay_input(month_start date,person_id uuid,category text,amounts jsonb,reason text,expected uuid,job_name text)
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
  perform from public.employees e where e.business_id=biz and e.id=person_id and e.position=job_name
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
revoke all on function public.payroll_board(date,uuid),public.save_pay_input(date,uuid,text,jsonb,text,uuid,text) from public,anon;
grant execute on function public.payroll_board(date,uuid),public.save_pay_input(date,uuid,text,jsonb,text,uuid,text) to authenticated;
