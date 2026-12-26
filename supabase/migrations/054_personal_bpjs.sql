-- Keep historical input rows and locked snapshots intact. Retire monthly
-- deductions and their Manager permissions when reading live versions.
create or replace function private.pay_version(biz uuid,category text,target text,period date)
returns private.pay_inputs language plpgsql stable set search_path='' as $$
declare result private.pay_inputs;
begin
  select * into result from private.pay_inputs where business_id=biz and scope=category and subject=target
    and effective<=period and (scope<>'month' or effective=period)
  order by effective desc,created desc limit 1;
  if not found then return null; end if;
  if category in ('month','access') then
    result.amounts:=result.amounts-array['tax','bpjs','employer'];
  end if;
  return result;
end $$;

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
