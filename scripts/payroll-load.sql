-- Local only. Run with psql -X -v ON_ERROR_STOP=1 -v workers=500 -f scripts/payroll-load.sql.
-- This times SQL only. The Edge calculation is exercised by tests/payroll.spec.ts.
\if :{?workers}
\else
\set workers 100
\endif
begin;
\ir ../supabase/tests/accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$
 select ('10000000-0000-4000-8000-00000000000'||n)::uuid
$$;
create temp table staff as select gen_random_uuid() id,n from generate_series(1,:workers) n;
insert into auth.users(id) select id from staff;
insert into employees(id,business_id,nik,name,position,role,service_from)
 select id,'10000000-0000-4000-8000-000000000010','B-'||n,'Uji '||n,'Kasir','employee','2025-01-01' from staff;
insert into placements(business_id,employee_id,outlet_id,starts_on)
 select business_id,id,pg_temp.uid(1),'2025-01-01' from employees where id in (select id from staff);
insert into private.schedule_days(business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select p.business_id,s.id,p.outlet_id,p.id,date '2025-11-01'+d,'Asia/Jakarta',
 case when d%7=6 then 'off' when d%2=0 then 'split' else 'long' end,1,'published',
 case when d%7=6 then '{}'::uuid[] when d%2=0 then array[gen_random_uuid(),gen_random_uuid()] else array[gen_random_uuid()] end,
 case when d%7=6 then '{}'::text[] when d%2=0 then array['Rimbun','Senja'] else array['Rimbun'] end,pg_temp.uid(4),now()
from staff s join placements p on p.employee_id=s.id cross join generate_series(0,29) d;
insert into private.work_sessions(id,original_day_id,starts_at,ends_at,theme)
select slot,d.id,(work_date+case i when 1 then time '08:00' else time '16:00' end) at time zone zone,
 (work_date+case when kind='long' then time '18:00' when i=1 then time '12:00' else time '20:00' end) at time zone zone,themes[i]
from private.schedule_days d cross join lateral unnest(session_ids) with ordinality u(slot,i)
where employee_id in (select id from staff);
insert into private.qr_receipts(business_id,outlet_id,placement_id,employee_id,session_id,day_id,
 version,work_date,starts_at,ends_at,zone,received_at)
select d.business_id,d.outlet_id,d.placement_id,d.employee_id,w.id,d.id,1,d.work_date,w.starts_at,w.ends_at,d.zone,w.starts_at
from private.schedule_days d join private.work_sessions w on w.original_day_id=d.id
where employee_id in (select id from staff);
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(5),'session_id',pg_temp.uid(5),'role','authenticated')::text,true) is not null;
select id as person from staff where n=:workers \gset
set local statement_timeout='8s';
\timing on
\echo save_pay_input
select save_pay_input('2025-11-01',:'person','month','{"overtime":10000}','Uji',null,'Kasir') is not null;
\echo close_board
select close_board('2025-11-01',:'person')->'source' as src \gset
\echo post_payslip
select post_payslip(pg_temp.uid(5),pg_temp.uid(5),'2025-11-01',:'person',:'src'::jsonb->>'sourceVersion',
 gen_random_uuid(),'{"net":3010000,"plan":{"rows":[]}}')->>'id' as locked \gset
\timing off
do $$
declare snap jsonb;
begin
 select snapshot into strict snap from private.payslips where person in (select id from staff);
 if jsonb_array_length(snap->'days') is distinct from 30
   or jsonb_array_length(jsonb_path_query_array(snap,'$.days[*].sessions[*] ? (@.status == "verified")')) is distinct from 39
   or snap#>>'{month,values,overtime}' is distinct from '10000'
 then raise exception 'Incorrect payroll source'; end if;
end $$;
rollback;
