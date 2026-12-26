begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-00000000000'||n,
   'session_id','10000000-0000-4000-8000-00000000000'||n)::text,true)::text;
$$;
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;


-- Five work dates in May, one in June. Review May out of order.
create temp table slots as
  select n,gen_random_uuid() id,gen_random_uuid() slot, date '2025-05-26'+n as day
  from generate_series(1,6) n;
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select t.id,p.business_id,p.employee_id,p.outlet_id,p.id,t.day,'Asia/Jakarta','regular',1,
 'published',array[t.slot],array['Rimbun'],pg_temp.uid(4),now()
 from placements p cross join slots t where employee_id=pg_temp.uid(case when n<=2 then 3 else 2 end);
insert into private.work_sessions
select slot,id,(day+time '08:00') at time zone 'Asia/Jakarta',(day+time '12:00') at time zone 'Asia/Jakarta','Rimbun' from slots;

grant select on slots to authenticated;
set local role authenticated;
select pg_temp.act(3);
select throws_ok($q$select report_incident(pg_temp.uid(1),slot,'forgot',day+time '08:00','uji','') from slots where n=1$q$,'42501',null,'Captain tidak dapat mengajukan manual untuk diri sendiri');
select throws_ok($q$select propose_time(pg_temp.uid(1),slot,day+time '08:00','uji',true) from slots where n=2$q$,'42501',null,'Captain tidak dapat mengusulkan koreksi jam sendiri');
create temp table decision as select propose_time(pg_temp.uid(1),slot,day+time '08:00','uji',true) ref from slots where n=3;
select pg_temp.act(4);
select lives_ok($q$select report_incident(pg_temp.uid(1),slot,'camera',day+time '08:00','uji','') from slots where n=1$q$,'Manager mencatat manual untuk Captain');
select lives_ok($q$select decide_time(ref,true,'uji') from decision$q$,'Manager menyetujui lupa absen');
select pg_temp.act(3);
create temp table stale_report as select report_incident(pg_temp.uid(1),slot,'forgot',day+time '08:00','uji','') ref from slots where n=4;
reset role;
update private.incidents set created_at=clock_timestamp()-interval '1 minute' where id=(select ref from stale_report);
insert into private.qr_issues(business_id,outlet_id,employee_id,session_id,observed_at,reason)
select business_id,outlet_id,employee_id,session_id,clock_timestamp(),'location_rejected' from private.incidents where id=(select ref from stale_report);
set local role authenticated;
select pg_temp.act(5);
select throws_ok($q$select decide_incident(ref,true,'Bukti berubah') from stale_report$q$,'42501',null,'Risiko lebih baru mencegah persetujuan lama');
select throws_ok($q$select decide_time(ref,true,'uji') from decision$q$,'42501',null,'Keputusan tidak berulang');
select is(has_function_privilege('authenticated','public.p208_setup()','execute'),false,'Akses pengaturan P208 dicabut');
select is(has_function_privilege('service_role','public.p208_import(uuid,uuid,uuid,jsonb,jsonb,text,boolean,timestamp,timestamp,int)','execute'),false,'Akses impor P208 dicabut');
select * from finish();
rollback;
