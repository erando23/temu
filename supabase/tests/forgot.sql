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
 from placements p cross join slots t where employee_id=pg_temp.uid(2);
insert into private.work_sessions
select slot,id,(day+time '08:00') at time zone 'Asia/Jakarta',(day+time '12:00') at time zone 'Asia/Jakarta','Rimbun' from slots;
select pg_temp.act(2);
select contest_absence(slot,'Masuk tepat waktu',true) from slots where n=3;
select pg_temp.act(4);
select is(jsonb_array_length(attendance_queue()),1,'Manager menemukan sanggahan');
select pg_temp.act(3);
create temp table proposals as select propose_time(pg_temp.uid(1),slot,day+time '08:00','Saksi') id from slots where n=3;
create temp table reports as select n,report_incident(pg_temp.uid(1),slot,'forgot',day+time '08:00','Lupa','') id
 from slots where n<>3;
select pg_temp.act(5);
select decide_incident(id,n<>2,'Cek') from reports where n<>1;
select decide_time(id,true,'Saksi') from proposals;
select is(team_status(pg_temp.uid(1),'2025-05-30')#>>'{rows,0,forgotNumber}','2','Tertunda dan ditolak tidak dihitung');
select decide_incident(id,true,'Diperiksa') from reports where n=1;
select is(team_status(pg_temp.uid(1),'2025-05-27')#>>'{rows,0,forgotNumber}','1','Urutan tanggal kerja bukan waktu ACC');
select is(team_status(pg_temp.uid(1),'2025-05-29')#>>'{rows,0,forgotNumber}','2','Usulan dari sanggahan juga dihitung');
select is(team_status(pg_temp.uid(1),'2025-05-30')#>>'{rows,0,forgotNumber}','3','Absen manual ketiga');
select is(team_status(pg_temp.uid(1),'2025-05-31')#>>'{rows,0,forgotNumber}','4','Keempat tetap telat');
select is(team_status(pg_temp.uid(1),'2025-06-01')#>>'{rows,0,forgotNumber}','1','Bulan baru kembali ke satu');
select pg_temp.act(2);
select is(attendance_month('2025-05-01')#>>'{sessions,3,late}','true','Rekap bulanan ketiga terlambat');
select is(attendance_month('2025-05-01')#>>'{sessions,2,late}','false','Kedua tepat waktu');
select is((select v->>'late' from jsonb_array_elements(my_schedule('2025-05-26')->'outcomes') v
 where v->>'sessionId'=(select slot::text from slots where n=4)),'true','Jadwal pribadi ketiga terlambat');
select * from finish();
rollback;
