-- Keep previous versions and their journals intact until the replacement is locked.
alter table private.payslips drop constraint payslips_person_period_key,
 add column current_version boolean not null default true,
 add column reopen_reason text,
 add unique(person,period,version);
create unique index payslip_current on private.payslips(person,period) where current_version;
create table private.cash_events(
 id uuid primary key default gen_random_uuid(), slip uuid not null references private.payslips,
 actor uuid not null references public.employees,
 kind text not null check(kind in ('hand','signature','confirm','objection','reopen')),
 amount bigint not null default 0, actual date not null, proof text,
 recorded timestamptz not null default clock_timestamp(), unique(slip,kind)
);
alter table private.cash_events enable row level security;
revoke all on private.cash_events from public,anon,authenticated;

-- During review, simulate the reversal for that person and month only.
create or replace function private.debts_due(biz uuid,subject uuid,month_start date)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'issued',l.issued,
   'description',l.description,'balance',s.balance,'due',case when l.kind='cash' then s.balance else
     least(s.balance,greatest(0,l.installment::numeric*((extract(year from month_start)-extract(year from l.first_due))*12+
        extract(month from month_start)-extract(month from l.first_due)+1)-s.paid)) end)
   order by l.kind,l.issued,l.id),'[]')
 from private.loans l cross join lateral (
   select sum(e.amount) balance,-coalesce(sum(e.amount) filter(where e.action in ('payment','payroll') or original.action in ('payment','payroll')),0) paid
   from private.loan_entries e left join private.loan_entries original on original.id=e.reversal
   where e.loan_id=l.id and e.period<=month_start
     and not exists(select from private.payslips p where p.id=e.slip_id and p.current_version
       and p.period=month_start and p.reopen_reason is not null)
 ) s where l.business_id=biz and l.person=subject and l.first_due<=month_start and s.balance>0
$$;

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
   jsonb_build_object('rules','T15.1','previous',saved.id,'revision',saved.reopen_reason,'employee',(select p from jsonb_array_elements(board->'people') p where p->>'id'=person_id::text),
   'unfinished',exists(select from public.placements p join public.outlets o on o.id=p.outlet_id
     where p.employee_id=person_id and p.starts_on<next_month and (p.ends_on is null or p.ends_on>month_start)
       and (statement_timestamp() at time zone o.time_zone)::date<next_month)
     or exists(select from private.attendance_results a where a.employee_id=person_id and not a.retired
       and a.work_date>=month_start and a.work_date<next_month and a.ends_at>statement_timestamp()),
   'later',((saved.id is null and exists(select from private.debt_period_locks where person=person_id and period>month_start)) or exists(select from private.payslips where person=person_id and period<month_start and current_version and reopen_reason is not null)),
   'pending',exists(select from private.staff_requests r where r.employee_id=person_id and r.status='pending'
     and r.last_day>=month_start and r.first_day<next_month)
     or exists(select from private.incidents i join private.schedule_days d on d.id=i.day_id
       where i.employee_id=person_id and i.approved is null and d.work_date>=month_start and d.work_date<next_month));
 return board||jsonb_build_object('source',src||jsonb_build_object('sourceVersion',md5(src::text)));
end $$;
revoke all on function public.close_board(date,uuid) from public,anon;
grant execute on function public.close_board(date,uuid) to authenticated;

-- Only the calculation worker may supply results. Recheck the caller's live
-- session and all sources after waiting for concurrent writes.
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


create function public.cash_board(month_start date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
begin
 if month_start is null or extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(s.result||jsonb_build_object(
   'id',s.id,'version',s.version,'person',s.person,'current',s.current_version,
   'reopened',s.reopen_reason,'employee',s.snapshot->'employee','outlet',s.snapshot#>>'{days,-1,outlet}',
   'site',s.snapshot#>>'{days,-1,outletId}','locked',s.locked_at,
   'events',coalesce((select jsonb_agg(jsonb_build_object('kind',e.kind,'actual',e.actual,
     'amount',e.amount,'proof',e.proof,'recorded',e.recorded) order by e.recorded)
     from private.cash_events e where e.slip=s.id),'[]')) order by s.snapshot#>>'{employee,name}',s.version),'[]')
   from private.payslips s where s.business_id=actor.business_id and s.period=month_start);
end $$;

create function public.cash_action(ref uuid,operation text,actual_date date default null,
 evidence text default null,expected bigint default null)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(true); s private.payslips;
 today date:=(statement_timestamp() at time zone (select time_zone from public.my_account()))::date;
 last_date date; first_payment timestamptz; paid bigint; delta bigint; note text:=nullif(btrim(evidence),'');
begin
 perform from public.businesses where id=actor.business_id for update;
 actor:=private.manager(true);
 select * into s from private.payslips where id=ref and business_id=actor.business_id for update;
 if not found then raise insufficient_privilege; end if;
 if not s.current_version or s.reopen_reason is not null or length(note)>500 then raise object_not_in_prerequisite_state; end if;
 select coalesce(sum(e.amount),0),max(e.actual),min(e.recorded) into paid,last_date,first_payment
 from private.cash_events e join private.payslips p on p.id=e.slip
 where p.person=s.person and p.period=s.period and e.kind='hand';
 delta:=(s.result->>'net')::bigint-paid;
 if operation='reopen' then
   if note is null then raise invalid_parameter_value; end if;
   update private.payslips set reopen_reason=note where id=ref;
   actual_date:=today;
 elsif operation='hand' then
   if expected is distinct from delta or delta=0 or actual_date is null or actual_date>today
     or actual_date<s.period+interval '1 month' or actual_date<last_date
     or (first_payment is not null and note is null)
   then raise invalid_parameter_value; end if;
 elsif operation in ('signature','confirm','objection') then
   if first_payment is null or (operation<>'objection' and delta<>0) or note is null
     or (operation='objection' and clock_timestamp()>first_payment+interval '24 hours')
   then raise invalid_parameter_value; end if;
   actual_date:=today;
 else raise invalid_parameter_value; end if;
 insert into private.cash_events(slip,actor,kind,amount,actual,proof)
 values(ref,actor.id,operation,case when operation='hand' then delta else 0 end,actual_date,note);
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,actor.id,s.person,'cash_'||operation,jsonb_build_object('slip',ref,'version',s.version));
end $$;
revoke all on function public.cash_board(date),public.cash_action(uuid,text,date,text,bigint) from public,anon;
grant execute on function public.cash_board(date),public.cash_action(uuid,text,date,text,bigint) to authenticated;
