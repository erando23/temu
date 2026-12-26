begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
-- A transfer at midnight and a resignation during a split shift.
select pg_temp.act(5);
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at,published_at)
select employee_id,business_id,employee_id,outlet_id,id,'2025-12-31','Asia/Jakarta','split',1,'published',
 case when employee_id=pg_temp.uid(2) then array[pg_temp.uid(1),pg_temp.uid(2)] else array[pg_temp.uid(3),pg_temp.uid(4)] end,
 array['Rimbun','Senja'],pg_temp.uid(3),now(),'2025-12-26 08:00+07' from placements where employee_id in (pg_temp.uid(2),pg_temp.uid(4));
insert into private.work_sessions values
  (pg_temp.uid(1),pg_temp.uid(2),'2025-12-31 08:00+07','2025-12-31 12:00+07','Rimbun'),
  (pg_temp.uid(2),pg_temp.uid(2),'2025-12-31 22:00+07','2026-01-01 02:00+07','Senja'),
  (pg_temp.uid(3),pg_temp.uid(4),'2025-12-31 08:00+07','2025-12-31 11:00+07','Rimbun'),
  (pg_temp.uid(4),pg_temp.uid(4),'2025-12-31 11:00+07','2025-12-31 15:00+07','Senja');
create temp table machine as select p208_machine(pg_temp.uid(1),'Kasir') id;
select p208_map(m.id,p.id,right(p.employee_id::text,1),'2025-01-01') from machine m,placements p
 where employee_id in (pg_temp.uid(2),pg_temp.uid(4));
update placements set ends_on='2026-01-01',ends_at='2026-01-01 00:00+07' where employee_id=pg_temp.uid(2);
insert into placements(business_id,employee_id,outlet_id,starts_on)
 select business_id,employee_id,pg_temp.uid(7),ends_on from placements where employee_id=pg_temp.uid(2);
update placements set ends_on='2025-12-31',ends_at='2025-12-31 10:45+07' where employee_id=pg_temp.uid(4);
update employees set role='employee', active=false where id=pg_temp.uid(4);
select is((select count(*) from private.active_sessions where employee_id=pg_temp.uid(4)),1::bigint,'Sesi sesudah resign tidak aktif');
select set_open_minutes(pg_temp.uid(1),0);
select p208_import(pg_temp.uid(5),pg_temp.uid(5),m.id,p208_setup()->'mappings',
 jsonb_build_array(jsonb_build_object('logId','1','localId','2','occurredAt','2025-12-31T07:55:00+07:00','verification','FP',
 'employeeId',p.employee_id,'placementId',p.id,'outletId',p.outlet_id)),'ekspor',true,'2025-12-31 07:30','2026-01-01 00:00',0)
 from machine m,placements p where employee_id=pg_temp.uid(2) and outlet_id=pg_temp.uid(1);
select is((select session_id from private.p208_logs where machine_id=(select id from machine)),pg_temp.uid(1),'Impor awal mengikuti jendela asli');
select set_open_minutes(pg_temp.uid(1),60);
select is((select covered from private.session_results where id=pg_temp.uid(1)),true,'Jendela lebih panjang tidak membatalkan ekspor lama');
select is((select covered from private.session_results where id=pg_temp.uid(2)),true,'Cakupan malam sampai waktu pindah');
select is((select covered from private.session_results where id=pg_temp.uid(3)),true,'Cakupan pagi sampai jam resign');
select pg_temp.act(3);
select throws_ok($q$select propose_time(pg_temp.uid(1),pg_temp.uid(1),'2025-12-31 07:05','Di luar')$q$,'22023',null,'Tidak memperluas jendela koreksi lama');
select throws_ok($q$select report_incident(pg_temp.uid(1),pg_temp.uid(3),'qr','2025-12-31 10:45','Sudah resign','')$q$,'22023',null,'Jam laporan sebelum resign');
select throws_ok($q$select propose_time(pg_temp.uid(1),pg_temp.uid(2),'2026-01-01 00:00','Sudah pindah')$q$,'22023',null,'Koreksi sebelum pindah');
delete from private.time_proposals where session_id in (pg_temp.uid(1),pg_temp.uid(2));
delete from private.incidents where session_id=pg_temp.uid(3);
-- An approved incident supersedes a rejected correction and vice versa.
create temp table first_proposal as select propose_time(pg_temp.uid(1),pg_temp.uid(1),'2025-12-31 07:55','Periksa') id;
create temp table first_incident as select report_incident(pg_temp.uid(1),pg_temp.uid(2),'qr','2025-12-31 22:00','Gangguan','') id;
select pg_temp.act(5);
select decide_time(id,false,'Belum ada saksi') from first_proposal;
select decide_incident(id,false,'Belum ada saksi') from first_incident;
select pg_temp.act(3);
create temp table final_incident as select report_incident(pg_temp.uid(1),pg_temp.uid(1),'qr','2025-12-31 07:56','Gangguan','Saksi') id;
create temp table final_proposal as select propose_time(pg_temp.uid(1),pg_temp.uid(2),'2025-12-31 22:05','Saksi') id
  union all select propose_time(pg_temp.uid(1),pg_temp.uid(3),'2025-12-31 08:00','Saksi');
select pg_temp.act(5);
select decide_incident(id,true,'Benar') from final_incident;
select decide_time(id,true,'Benar') from final_proposal;
select is((select valid_at from private.session_results where id=pg_temp.uid(1)),'2025-12-31 07:56+07'::timestamptz,'Gangguan disahkan setelah usulan ditolak');
select is((select valid_at from private.session_results where id=pg_temp.uid(2)),'2025-12-31 22:05+07'::timestamptz,'Usulan disahkan setelah gangguan ditolak');
select lives_ok($q$select lock_attendance(pg_temp.uid(2),'2025-12-01')$q$,'Tutup setelah transfer');
select lives_ok($q$select lock_attendance(pg_temp.uid(4),'2025-12-01')$q$,'Tutup setelah resign');
select pg_temp.act(3);
select propose_time(pg_temp.uid(1),pg_temp.uid(3),'2025-12-31 08:05','Cek ulang');
select throws_ok($q$select report_incident(pg_temp.uid(1),pg_temp.uid(3),'qr','2025-12-31 08:05','Gangguan','')$q$,'55000',null,'Usulan menunggu keputusan tidak ditimpa laporan');

-- The old session's wider window also matters when checking ambiguous imports.
select pg_temp.act(5);
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(n),business_id,employee_id,outlet_id,placement_id,'2025-11-12',zone,'regular',n-5,
 case n when 6 then 'replaced' else 'published' end,array[pg_temp.uid(n)],array['Rimbun'],author_id,now()
 from private.schedule_days cross join generate_series(6,7) n where id=pg_temp.uid(2);
insert into private.work_sessions values (pg_temp.uid(6),pg_temp.uid(6),'2025-11-12 08:40+07','2025-11-12 10:00+07','Rimbun');
select set_open_minutes(pg_temp.uid(1),0);
insert into private.work_sessions values (pg_temp.uid(7),pg_temp.uid(7),'2025-11-12 08:00+07','2025-11-12 10:00+07','Rimbun');
select p208_import(pg_temp.uid(5),pg_temp.uid(5),m.id,p208_setup()->'mappings',
 jsonb_build_array(jsonb_build_object('logId','2','localId','2','occurredAt','2025-11-12T08:04:00+07:00','verification','FP',
 'employeeId',p.employee_id,'placementId',p.id,'outletId',p.outlet_id)),'tumpang tindih',true,null,null,0)
 from machine m,placements p where employee_id=pg_temp.uid(2) and outlet_id=pg_temp.uid(1);
select is((select count(*) from private.p208_logs where machine_id=(select id from machine) and log_id='2' and session_id is null),
  1::bigint,'Jendela versi lama yang tumpang tindih tetap ambigu');

-- The employee changes local ID at midnight while the check-in window is open.
select set_open_minutes(pg_temp.uid(1),30);
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(8),business_id,employee_id,outlet_id,placement_id,'2025-12-01',zone,'regular',1,
 'published',array[pg_temp.uid(8)],array['Senja'],author_id,now()
 from private.schedule_days where id=pg_temp.uid(2);
insert into private.work_sessions values (pg_temp.uid(8),pg_temp.uid(8),'2025-12-01 00:00+07','2025-12-01 04:00+07','Senja');
select p208_end(l.id,'2025-11-30') from private.p208_mappings l join machine m on m.id=l.machine_id where local_id='2';
select p208_map(m.id,d.placement_id,'20','2025-12-01') from machine m,private.schedule_days d where d.id=pg_temp.uid(8);
select p208_import(pg_temp.uid(5),pg_temp.uid(5),m.id,p208_setup()->'mappings',
 jsonb_build_array(jsonb_build_object('logId','3','localId','20','occurredAt','2025-12-01T00:01:00+07:00','verification','FP',
 'employeeId',d.employee_id,'placementId',d.placement_id,'outletId',d.outlet_id)),'malam',true,'2025-11-30 23:30','2025-12-01 04:00',0)
 from machine m,private.schedule_days d where d.id=pg_temp.uid(8);
select is((select covered from private.session_results where id=pg_temp.uid(8)),false,'Celah sebelum tengah malam belum tercakup');
select p208_map(p208_machine(d.outlet_id,'Cadangan'),d.placement_id,'2','2025-11-30','2025-12-01')
 from private.schedule_days d where d.id=pg_temp.uid(8);
select is((select covered from private.session_results where id=pg_temp.uid(8)),false,'Pemetaan mesin lain tidak mengisi celah');
select p208_map(m.id,d.placement_id,'2','2025-11-30','2025-12-01')
 from machine m,private.schedule_days d where d.id=pg_temp.uid(8);
select is((select covered from private.session_results where id=pg_temp.uid(8)),true,'Pergantian ID tanpa jeda mencakup seluruh jendela');
select * from finish();
rollback;
