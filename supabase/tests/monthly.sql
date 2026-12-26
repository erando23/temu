begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-00000000000'||n,
   'session_id','10000000-0000-4000-8000-00000000000'||n)::text,true)::text;
$$;
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;


update public.employees set role='purchasing' where id=pg_temp.uid(2);
set local role authenticated;
select pg_temp.act(3);
select throws_ok($q$select monthly_schedule('2032-02-01')$q$,'42501',null,'Captain tidak mengelola jadwal bulanan');
select pg_temp.act(2);
select throws_ok($q$select monthly_schedule('2032-02-01')$q$,'42501',null,'Purchasing tidak mengelola jadwal');
select pg_temp.act(4);
create temp table initial as select value->'days' days,(value->>'id')::uuid id from jsonb_array_elements(monthly_schedule('2032-02-01'));
select is((select count(*) from initial),2::bigint,'Manager melihat diri sendiri dan Purchasing');
select throws_ok($q$select save_monthly_schedule(id,'2032-02-01','[{"start":"08:00","end":"12:00"}]','{}',days) from initial where id=pg_temp.uid(4)$q$,'22023',null,'Manager wajib Split');
select is(save_monthly_schedule(id,'2032-02-01','[{"start":"08:00","end":"12:00"},{"start":"16:00","end":"21:00"}]',array['2032-02-02'::date],days),29,'Februari kabisat lengkap') from initial where id=pg_temp.uid(4);
select is(save_monthly_schedule(id,'2032-02-01','[{"start":"08:00","end":"16:00"}]','{}',days),29,'Purchasing disusun oleh Manager') from initial where id=pg_temp.uid(2);
select throws_ok($q$select save_monthly_schedule(id,'2032-02-01','[{"start":"08:00","end":"16:00"}]','{}',days) from initial where id=pg_temp.uid(2)$q$,'P0001',null,'Perubahan usang ditolak');
select is(my_schedule('2032-02-02')#>>'{days,1,kind}','off','Libur langsung terbit');
select is(jsonb_array_length(my_schedule('2032-02-02')#>'{days,2,sessions}'),2,'Manager punya dua sesi');
select pg_temp.act(2);
select is(jsonb_array_length(my_schedule('2032-02-02')#>'{days,2,sessions}'),1,'Purchasing melihat jadwal sendiri');
select * from finish();
rollback;
