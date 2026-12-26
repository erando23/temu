-- A period is closed when every eligible person has a locked slip.
create table private.payslips(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses,
 person uuid not null references public.employees,
 period date not null check(extract(day from period)=1),
 version int not null default 1,
 actor uuid not null references public.employees,
 request_id uuid not null unique,
 locked_at timestamptz not null default clock_timestamp(),
 snapshot jsonb not null, result jsonb not null,
 unique(person,period)
);
alter table private.payslips enable row level security;
revoke all on private.payslips from public,anon,authenticated;
alter table private.loan_entries drop constraint loan_entries_action_check,
 add column slip_id uuid references private.payslips,
 add unique(slip_id,loan_id),
 add check(action in ('issue','opening','payment','correction','undo','payroll')),
 add check((action='payroll')=(slip_id is not null));

create or replace function private.debts_due(biz uuid,subject uuid,month_start date)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'issued',l.issued,
   'description',l.description,'balance',s.balance,'due',case when l.kind='cash' then s.balance else
     least(s.balance,greatest(0,l.installment::numeric*((extract(year from month_start)-extract(year from l.first_due))*12+
        extract(month from month_start)-extract(month from l.first_due)+1)-s.paid)) end)
   order by l.kind,l.issued,l.id),'[]')
 from private.loans l cross join lateral (
   select sum(e.amount) balance,-coalesce(sum(e.amount) filter(where e.action in ('payment','payroll') or original.action='payment'),0) paid
   from private.loan_entries e left join private.loan_entries original on original.id=e.reversal
   where e.loan_id=l.id and e.period<=month_start
 ) s where l.business_id=biz and l.person=subject and l.first_due<=month_start and s.balance>0
$$;

create function public.close_board(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
 board jsonb:=public.payroll_board(month_start);
 saved private.payslips;
 src jsonb;
 next_month date:=(month_start+interval '1 month')::date;
begin
 board:=board||jsonb_build_object('actor',actor.id,'login',auth.jwt()->>'session_id',
   'locked',coalesce((select jsonb_agg(person) from private.payslips
    where business_id=actor.business_id and period=month_start),'[]'));
 if person_id is null then return board; end if;
 select * into saved from private.payslips where person=person_id and period=month_start and business_id=actor.business_id;
 if found then
   return board||jsonb_build_object('slip',saved.result||jsonb_build_object('id',saved.id,'employeeId',saved.person,
     'period',saved.period,'version',saved.version,'lockedAt',saved.locked_at,'actor',saved.actor,
     'snapshot',saved.snapshot,'key',saved.request_id));
 end if;
 src:=(public.payroll_board(month_start,person_id)-'people'-'allowed'-'access')||
   jsonb_build_object('rules','T14.1','employee',(select p from jsonb_array_elements(board->'people') p where p->>'id'=person_id::text),
   'unfinished',exists(select from public.placements p join public.outlets o on o.id=p.outlet_id
     where p.employee_id=person_id and p.starts_on<next_month and (p.ends_on is null or p.ends_on>month_start)
       and (statement_timestamp() at time zone o.time_zone)::date<next_month)
     or exists(select from private.attendance_results a where a.employee_id=person_id and not a.retired
       and a.work_date>=month_start and a.work_date<next_month and a.ends_at>statement_timestamp()),
   'later',exists(select from private.debt_period_locks where person=person_id and period>month_start),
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
create function public.post_payslip(caller uuid,login uuid,month_start date,person_id uuid,
 expected text,request_id uuid,computed jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.employees; board jsonb; src jsonb; ref uuid; item jsonb; cut bigint; loan uuid;
begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',caller,'session_id',login,'role','authenticated')::text,true);
 actor:=private.manager(true);
 perform from public.businesses where id=actor.business_id for update;
 perform from public.employees where business_id=actor.business_id and id in (caller,person_id) order by id for update;
 perform from public.outlets where business_id=actor.business_id order by id for share;
 board:=public.close_board(month_start,person_id);
 if board?'slip' then
   if board#>>'{slip,key}'=request_id::text and board#>>'{slip,snapshot,sourceVersion}'=expected
     then return board->'slip'; end if;
   raise object_not_in_prerequisite_state;
 end if;
 src:=board->'source';
 if expected is null or src->>'sourceVersion' is distinct from expected or src->>'unfinished'<>'false'
    or src->>'later'<>'false' or src->>'pending'<>'false' or src->>'drafts'<>'false'
    or (src#>>'{month,approved}') is distinct from 'true' or jsonb_array_length(src->'days')=0
    or computed->>'net' is null or (computed->>'net')::numeric<0 or (computed->>'net')::numeric%1000<>0
 then raise object_not_in_prerequisite_state; end if;
 insert into private.payslips(business_id,person,period,actor,request_id,snapshot,result)
 values(actor.business_id,person_id,month_start,actor.id,request_id,src,computed) returning id into ref;
 insert into private.debt_period_locks values(person_id,month_start);
 for item in select * from jsonb_array_elements(computed#>'{plan,rows}') loop
   cut:=(item->>'cut')::bigint;
   if cut=0 then continue; end if;
   loan:=(item->>'id')::uuid;
   if cut<0 or cut>(item->>'due')::bigint or not exists(select from private.loans
     where id=loan and person=person_id and business_id=actor.business_id and state='active')
     or exists(select from private.loan_entries where loan_id=loan and period>month_start)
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
