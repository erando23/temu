-- T14 will insert a row here in the same transaction as each locked slip.
create table private.debt_period_locks(
 person uuid references public.employees, period date check(extract(day from period)=1),
 primary key(person,period)
);
create table private.loans(
 id uuid primary key,
 business_id uuid not null references public.businesses,
 person uuid not null references public.employees,
 kind text not null check(kind in ('cash','goods')),
 description text not null check(length(trim(description)) between 1 and 300),
 principal bigint not null check(principal between 1 and 9007199254740991),
 installment bigint,
 requested date not null, author uuid not null references public.employees,
 state text not null check(state in ('pending','approved','rejected','active')),
 decision text, decided_by uuid references public.employees, decided_at timestamptz,
 issued date, first_due date, version integer not null default 1,
 created timestamptz not null default clock_timestamp(),
 check((kind='cash' and installment is null) or (kind='goods' and installment is not null and installment between 1 and principal))
);
create index loans_person on private.loans(business_id,person,first_due);
create table private.loan_entries(
 id uuid primary key, loan_id uuid not null references private.loans,
 action text not null check(action in ('issue','opening','payment','correction','undo')),
 amount bigint not null check(amount<>0 and amount between -9007199254740991 and 9007199254740991),
 occurred date not null, period date not null, note text not null check(length(trim(note)) between 1 and 500),
 actor uuid not null references public.employees, created timestamptz not null default clock_timestamp(),
 reversal uuid unique references private.loan_entries
);
create index loan_transactions on private.loan_entries(loan_id,period);
create unique index loan_handover on private.loan_entries(loan_id) where action in ('opening','issue');
alter table private.loans enable row level security;
alter table private.loan_entries enable row level security;
alter table private.debt_period_locks enable row level security;
revoke all on private.loans,private.loan_entries,private.debt_period_locks from public,anon,authenticated;

create function private.open_debt_period(subject uuid,day_key date)
returns date language plpgsql stable set search_path='' as $$
declare p date:=date_trunc('month',day_key)::date;
begin
 while exists(select from private.debt_period_locks where person=subject and period=p) loop
   p:=(p+interval '1 month')::date;
 end loop;
 return p;
end $$;

create function public.create_loan(person_id uuid,ref uuid,kind text,principal bigint,installment bigint,
 description text,actual_date date,opening boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(true); due date;
begin
 perform from public.employees where id=person_id and business_id=actor.business_id and role<>'owner'
    and (active or opening) for update;
 if not found then raise insufficient_privilege; end if;
 if opening is null or actual_date is null or actual_date<date '1900-01-01'
    or actual_date>(statement_timestamp() at time zone (select time_zone from public.my_account()))::date
 then raise invalid_parameter_value; end if;
 if opening then due:=private.open_debt_period(person_id,actual_date); end if;
 insert into private.loans(id,business_id,person,kind,description,principal,installment,requested,author,state,issued,first_due)
 values(ref,actor.business_id,person_id,kind,trim(description),principal,installment,actual_date,actor.id,
   case when opening then 'active' else 'pending' end,case when opening then actual_date end,due);
 if opening then
   insert into private.loan_entries(id,loan_id,action,amount,occurred,period,note,actor)
   values(gen_random_uuid(),ref,'opening',principal,actual_date,due,trim(description),actor.id);
 end if;
 return ref;
end $$;

create function public.loan_action(ref uuid,expected integer,action text,note text,
 actual_date date default null,amount bigint default null,undo_id uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(true); l private.loans; delta bigint; due date; balance numeric;
begin
 perform from public.employees e join private.loans x on x.person=e.id
 where x.id=ref and x.business_id=actor.business_id and e.business_id=actor.business_id for update of e;
 if not found then raise insufficient_privilege; end if;
 select * into strict l from private.loans where id=ref for update;
 if l.version is distinct from expected then raise sqlstate '55000'; end if;
 if nullif(trim(note),'') is null or length(trim(note))>500 then raise invalid_parameter_value; end if;
 if l.state='pending' and action in ('approve','reject') then
   update private.loans set state=case when action='approve' then 'approved' else 'rejected' end,
     decision=trim(note),decided_by=actor.id,decided_at=clock_timestamp(),version=version+1 where id=ref;
   return;
 end if;
 if actual_date is null or actual_date<l.requested
    or actual_date>(statement_timestamp() at time zone (select time_zone from public.my_account()))::date
    or exists(select from private.loan_entries where loan_id=ref and occurred>actual_date)
 then raise invalid_parameter_value; end if;
 due:=private.open_debt_period(l.person,actual_date);
 if exists(select from private.loan_entries where loan_id=ref and period>due) then raise invalid_parameter_value; end if;
 if action='issue' and l.state='approved' and exists(select from public.employees where id=l.person and active) then
   delta:=l.principal;
   update private.loans set issued=actual_date,first_due=due,state='active' where id=ref;
 elsif l.state='active' and action='payment' and amount>0 then delta:=-amount;
 elsif l.state='active' and action='correction' and amount<>0 then delta:=amount;
 elsif l.state='active' and action='undo' then
   select -e.amount into delta from private.loan_entries e where e.loan_id=ref and e.id=undo_id and e.action in ('payment','correction');
   if not found then raise invalid_parameter_value; end if;
 else raise invalid_parameter_value; end if;
 select coalesce(sum(e.amount),0) into balance from private.loan_entries e where e.loan_id=ref;
 if balance+delta not between 0 and 9007199254740991 then raise invalid_parameter_value; end if;
 insert into private.loan_entries(id,loan_id,action,amount,occurred,period,note,actor,reversal)
 values(gen_random_uuid(),ref,action,delta,actual_date,due,trim(note),actor.id,case when action='undo' then undo_id end);
 update private.loans set version=version+1 where id=ref;
end $$;

-- Cumulative due less actual payments carries unpaid installments forward.
create function private.debts_due(biz uuid,subject uuid,month_start date)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'issued',l.issued,
   'description',l.description,'balance',s.balance,'due',case when l.kind='cash' then s.balance else
     least(s.balance,greatest(0,l.installment::numeric*((extract(year from month_start)-extract(year from l.first_due))*12+
        extract(month from month_start)-extract(month from l.first_due)+1)-s.paid)) end)
   order by l.kind,l.issued,l.id),'[]')
 from private.loans l cross join lateral (
   select sum(e.amount) balance,-coalesce(sum(e.amount) filter(where e.action='payment' or original.action='payment'),0) paid
   from private.loan_entries e left join private.loan_entries original on original.id=e.reversal
   where e.loan_id=l.id and e.period<=month_start
 ) s where l.business_id=biz and l.person=subject and l.first_due<=month_start and s.balance>0
$$;
revoke all on function private.open_debt_period(uuid,date),private.debts_due(uuid,uuid,date) from public,anon,authenticated;

create function public.loan_board(person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
begin
 if person_id is not null and not exists(select from public.employees where business_id=actor.business_id and id=person_id and role<>'owner')
 then raise insufficient_privilege; end if;
 return jsonb_build_object('people',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'nik',e.nik,'active',e.active,
   'balance',coalesce((select sum(t.amount) from private.loans l join private.loan_entries t on t.loan_id=l.id
     where l.person=e.id and l.business_id=actor.business_id),0)) order by e.name,e.id)
   from public.employees e where e.business_id=actor.business_id and e.role<>'owner'),'[]'),
 'loans',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'description',l.description,
   'principal',l.principal,'installment',l.installment,'requested',l.requested,'state',l.state,'decision',l.decision,
   'issued',l.issued,'firstDue',l.first_due,'version',l.version,'entries',coalesce((
     select jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'amount',e.amount,'date',e.occurred,'period',e.period,
       'note',e.note,'reversal',e.reversal) order by e.created,e.id)
     from private.loan_entries e where e.loan_id=l.id),'[]')) order by l.created desc)
   from private.loans l where l.business_id=actor.business_id and l.person=person_id),'[]'));
end $$;

-- Keep the Manager response and access checks unchanged.
alter function public.payroll_board(date,uuid) set schema private;
revoke all on function private.payroll_board(date,uuid) from public,anon,authenticated;
create function public.payroll_board(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
 payload jsonb:=private.payroll_board(month_start,person_id);
 debts jsonb; final_month boolean;
begin
 if actor.role<>'owner' or person_id is null then return payload; end if;
 debts:=private.debts_due(actor.business_id,person_id,month_start);
 select not exists(select from public.placements p where p.employee_id=person_id and p.business_id=actor.business_id
   and p.starts_on<=month_start+interval '1 month' and (p.ends_on is null or p.ends_on>month_start+interval '1 month'))
   into final_month;
 return payload||jsonb_build_object('debts',debts,'finalMonth',final_month,
   'sourceVersion',md5(jsonb_build_array(payload->>'sourceVersion',debts,final_month)::text));
end $$;
revoke all on function public.payroll_board(date,uuid),public.loan_board(uuid),
 public.create_loan(uuid,uuid,text,bigint,bigint,text,date,boolean),public.loan_action(uuid,integer,text,text,date,bigint,uuid) from public,anon;
grant execute on function public.payroll_board(date,uuid),public.loan_board(uuid),
 public.create_loan(uuid,uuid,text,bigint,bigint,text,date,boolean),public.loan_action(uuid,integer,text,text,date,bigint,uuid) to authenticated;
