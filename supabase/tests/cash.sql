begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
create function pg_temp.fixture(n int,net bigint) returns void language sql as $$
 update private.payslips set current_version=false where person=pg_temp.uid(2);
 insert into private.payslips(id,business_id,person,period,version,actor,request_id,snapshot,result)
 values(pg_temp.uid(n+20),'10000000-0000-4000-8000-000000000010',pg_temp.uid(2),'2025-01-01',n,pg_temp.uid(5),
 gen_random_uuid(),'{}',jsonb_build_object('net',net));
$$;
select pg_temp.fixture(1,2500000);
update private.payslips set snapshot=jsonb_build_object('days',jsonb_build_array(
 jsonb_build_object('outletId',pg_temp.uid(1),'outlet','Melati'))) where id=pg_temp.uid(21);
update placements set ends_on='2025-01-31',ends_at='2025-01-31 00:00+07' where employee_id=pg_temp.uid(2);
insert into placements(business_id,employee_id,outlet_id,starts_on)
 select business_id,id,pg_temp.uid(7),'2025-01-31' from employees where id=pg_temp.uid(2);
set local role authenticated;
select pg_temp.act(4);
select throws_ok($$select cash_board('2025-01-01')$$,'42501',null,'Admin denied');
select pg_temp.act(2);
select throws_ok($$select cash_action(pg_temp.uid(21),'hand','2025-02-01',null,2500000)$$,'42501',null,'Employee denied');
select pg_temp.act(5);
select throws_ok($$select cash_action(pg_temp.uid(21),'hand','2025-01-31',null,2500000)$$,'22023',null,'Before due');
select throws_ok($$select cash_action(pg_temp.uid(21),'hand','2025-02-01',null,2400000)$$,'22023',null,'Cash short');
select lives_ok($$select cash_action(pg_temp.uid(21),'hand','2025-02-01',null,2500000)$$,'First including weekends');
select is(period_report('2025-01-01')#>>'{slips,0,site}',cash_board('2025-01-01')#>>'{0,site}','Same cash site after transfer');
select is(period_report('2025-01-01')#>>'{slips,0,lastSite}',pg_temp.uid(7)::text,'Monthly cost at new site');
select is(cash_board('2025-01-01')#>>'{0,site}',pg_temp.uid(1)::text,'Paid at scheduled site');
select throws_ok($$select cash_action(pg_temp.uid(21),'hand','2025-02-01',null,2500000)$$,'22023',null,'Double click');
select lives_ok($$select cash_action(pg_temp.uid(21),'signature',null,'Bukti 1')$$,'Signature');
select lives_ok($$select cash_action(pg_temp.uid(21),'confirm',null,'Dikonfirmasi')$$,'Confirmation');
select throws_ok($$select cash_action(pg_temp.uid(21),'reopen',null,' ')$$,'22023',null,'Reason mandatory');
select lives_ok($$select cash_action(pg_temp.uid(21),'reopen',null,'Koreksi')$$,'Reopen');
reset role;
update private.cash_events set recorded=now()-interval '25 hours' where kind='hand';
select pg_temp.fixture(2,2550000);
set local role authenticated;
select throws_ok($$select cash_action(pg_temp.uid(22),'objection',null,'Pesan')$$,'22023',null,'Late objection');
select throws_ok($$select cash_action(pg_temp.uid(22),'hand','2025-02-02',null,50000)$$,'22023',null,'Evidence mandatory');
select lives_ok($$select cash_action(pg_temp.uid(22),'hand','2025-02-02','Bukti 2',50000)$$,'Pay difference');
select cash_action(pg_temp.uid(22),'reopen',null,'Koreksi kedua');
reset role;
select pg_temp.fixture(3,2500000);
set local role authenticated;
select lives_ok($$select cash_action(pg_temp.uid(23),'hand','2025-02-03','Kembali',-50000)$$,'Overpayment returned');
select is(jsonb_array_length(cash_board('2025-01-01')),3,'All versions');
reset role;
select is((select sum(amount) from private.cash_events where slip in (pg_temp.uid(21),pg_temp.uid(22),pg_temp.uid(23))),2500000::numeric,'Reconciled');
select change_employment(pg_temp.uid(2),'resign',(now() at time zone 'Asia/Jakarta')::date);
select change_employment(pg_temp.uid(2),'rehire',(now() at time zone 'Asia/Jakarta')::date+1,
 pg_temp.uid(7),(now() at time zone 'Asia/Jakarta')::date+1);
select is(payroll_board('2025-01-01',pg_temp.uid(2))->>'joined','2025-01-01','Historical service retained');
select is(jsonb_array_length(work_days('2025-01-01',pg_temp.uid(2))->'missing'),31,'No silent days off');
select is(payroll_board((date_trunc('month',now())+interval '2 months')::date,pg_temp.uid(2))->>'joined',
 ((now() at time zone 'Asia/Jakarta')::date+1)::text,'New service applies after rehire');
select cash_action(pg_temp.uid(23),'reopen',null,'Uji lama');
select is(close_board('2025-01-01',pg_temp.uid(2))#>>'{source,joined}','2025-01-01','Old version can be revised');
select is(close_board('2025-02-01',pg_temp.uid(2))#>>'{source,later}','true','Open revision blocks next period');
create temp table attempt as select close_board('2025-01-01',pg_temp.uid(2))#>>'{source,sourceVersion}' as token,id from private.cash_events where slip=pg_temp.uid(23) and kind='reopen';
select pg_temp.act(4);
select throws_ok($$select cancel_revision(pg_temp.uid(23),(select id from attempt),'Batal')$$,'42501',null,'Only Owner cancels');
select pg_temp.act(5);
select lives_ok($$select cancel_revision(pg_temp.uid(23),(select id from attempt),'Batal')$$,'Return to locked version');
select is(close_board('2025-02-01',pg_temp.uid(2))#>>'{source,later}','false','Next period available again');
select is(close_board('2025-01-01',pg_temp.uid(2))#>>'{slip,version}','3','No replacement');
select cash_action(pg_temp.uid(23),'reopen',null,'Uji lama');
select isnt(close_board('2025-01-01',pg_temp.uid(2))#>>'{source,sourceVersion}',(select token from attempt),'Reopen invalidates old calculation even with identical reason');
select throws_ok($$select cancel_revision(pg_temp.uid(23),(select id from attempt),'Lama')$$,'55000',null,'Stale cancellation rejected');
select is((select sum(amount) from private.cash_events where slip in (pg_temp.uid(21),pg_temp.uid(22),pg_temp.uid(23))),2500000::numeric,'Cancel preserves payments');
select * from finish();
rollback;
