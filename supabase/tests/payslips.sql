begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
select ok(not has_function_privilege('authenticated','public.post_payslip(uuid,uuid,date,uuid,text,uuid,jsonb)','execute'),'No client totals');
select ok(not has_table_privilege('authenticated','private.payslips','select'),'No direct access');
set local role authenticated;

do $$
declare n int; actor uuid;
begin
 for n in 2..5 loop
   actor:=('10000000-0000-4000-8000-00000000000'||n)::uuid;
   perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'session_id',actor)::text,true);
   if n<5 then
     begin
       perform public.close_board('2025-01-01');
       raise exception 'leak';
     exception when insufficient_privilege then null; end;
   end if;
 end loop;
end $$;
select is(jsonb_array_length(close_board('2025-01-01')->'locked'),0,'Owner sees open period');
select throws_ok($$select close_board('2025-01-02')$$,'22023',null,'Only whole months');
select is(close_board('2099-01-01','10000000-0000-4000-8000-000000000002')->'source'->>'unfinished','true','Future month blocked');
select * from finish();
rollback;
