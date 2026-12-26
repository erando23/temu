begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
create function pg_temp.cash(n int) returns uuid language sql as $$
 select create_loan(pg_temp.uid(2),pg_temp.uid(n),'cash',250000,null,'Tunai','2025-01-05')
$$;
create function pg_temp.balance() returns bigint language sql as $$
 select (x->>'balance')::bigint from jsonb_array_elements(loan_board()->'people') x where x->>'id'=pg_temp.uid(2)::text
$$;
insert into private.debt_period_locks values(pg_temp.uid(2),'2025-01-01');
set local role authenticated;
select pg_temp.act(2);
select throws_ok('select pg_temp.balance()','42501',null,'No personal balance');
select pg_temp.act(3);
select throws_ok('select pg_temp.cash(1)','42501',null,'Captain denied');
select pg_temp.act(4);
select throws_ok('select loan_board()','42501',null,'Manager denied');
select pg_temp.act(5);
select throws_ok('select loan_board(gen_random_uuid())','42501',null,'Other business denied');
select throws_ok($$select create_loan(pg_temp.uid(5),gen_random_uuid(),'cash',20,null,'Self','2025-01-01')$$,'42501',null,'Owner cannot borrow');
select throws_ok($$select create_loan(pg_temp.uid(2),gen_random_uuid(),'goods',20,21,'Barang','2025-01-01')$$,'23514',null,'Invalid installment');
select pg_temp.cash(1);
select pg_temp.cash(2);
select throws_ok('select pg_temp.cash(1)','23505',null,'Duplicate reference');
select is(pg_temp.balance(),0::bigint,'Repeated requests during probation not debt');
select throws_ok($$select loan_action(pg_temp.uid(1),1,'issue','Transfer','2025-01-06')$$,'22023',null,'No handover before approval');
select loan_action(pg_temp.uid(1),1,'approve','OK');
select loan_action(pg_temp.uid(2),1,'reject','No');
select is(pg_temp.balance(),0::bigint,'Approval not debt');
select loan_action(pg_temp.uid(1),2,'issue','Ref 123','2025-01-06');
select is(pg_temp.balance(),250000::bigint,'Issued cash only');
select throws_ok($$select loan_action(pg_temp.uid(1),2,'issue','Again','2025-01-06')$$,'55000',null,'No double issue');
select is(payroll_board('2025-01-01',pg_temp.uid(2))->'debts','[]'::jsonb,'Locked period skipped');
select is(payroll_board('2025-02-01',pg_temp.uid(2))#>>'{debts,0,issued}','2025-01-06','Original date preserved');
select create_loan(pg_temp.uid(2),pg_temp.uid(3),'goods',430000,200000,'Phone','2025-02-01',true);
select is(pg_temp.balance(),680000::bigint,'Opening added');
select is(payroll_board('2025-02-01',pg_temp.uid(2))#>>'{debts,1,due}','200000','Fixed installment');
select loan_action(pg_temp.uid(3),1,'payment','Receipt','2025-02-02',100000);
select is(payroll_board('2025-03-01',pg_temp.uid(2))#>>'{debts,1,due}','300000','Carry shortfall');
select loan_action(pg_temp.uid(3),2,'payment','Receipt 2','2025-03-03',300000);
select is(payroll_board('2025-04-01',pg_temp.uid(2))#>>'{debts,1,due}','30000','Last installment capped');
select throws_ok($$select loan_action(pg_temp.uid(3),3,'payment','Too much','2025-04-04',30001)$$,'22023',null,'Cannot overpay');
select loan_action(pg_temp.uid(3),3,'correction','Wrong price','2025-04-04',-5000);
select is(pg_temp.balance(),275000::bigint,'Signed correction');
create temp table corrected as select (e->>'id')::uuid id from jsonb_array_elements(loan_board(pg_temp.uid(2))->'loans') l,
 lateral jsonb_array_elements(l->'entries') e where e->>'action'='correction';
select loan_action(pg_temp.uid(3),4,'undo','Reverse','2025-04-04',null,id) from corrected;
select throws_ok($$select loan_action(pg_temp.uid(3),5,'undo','Reverse','2025-04-04',null,id) from corrected$$,'23505',null,'Only one reversal');
select is(pg_temp.balance(),280000::bigint,'Reversal restores balance');
select is(payroll_board('2025-04-01',pg_temp.uid(2)),payroll_board('2025-04-01',pg_temp.uid(2)),'Repeat preview');
select is(pg_temp.balance(),280000::bigint,'No posting from preview');
select save_pay_input('2025-04-01',pg_temp.uid(4),'access','{"overtime":true}','Test',null,'Kasir');
select pg_temp.act(4);
select throws_ok($$select loan_action(pg_temp.uid(3),5,'payment','No','2025-04-04',1)$$,'42501',null,'Manager cannot post');
select ok(not (payroll_board('2025-04-01',pg_temp.uid(2)) ? 'debts'),'Manager payroll hides debt');
reset role;
update placements set ends_on='2025-04-15',ends_at='2025-04-15 00:00+07' where employee_id=pg_temp.uid(2);
update employees set active=false where id=pg_temp.uid(2);
set local role authenticated;
select pg_temp.act(5);
select is(payroll_board('2025-04-01',pg_temp.uid(2))->>'finalMonth','true','Resignation period');
select is(pg_temp.balance(),280000::bigint,'Receivable remains accessible');
select * from finish();
rollback;
