begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
select pg_temp.act(4);
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(8),business_id,employee_id,outlet_id,id,'2025-12-31','Asia/Jakarta','split',1,
 'published',array[pg_temp.uid(2),pg_temp.uid(3)],array['Rimbun','Senja'],pg_temp.uid(4),now() from placements where employee_id=pg_temp.uid(2);
insert into private.work_sessions values
  (pg_temp.uid(2),pg_temp.uid(8),'2025-12-31 08:00+07','2025-12-31 12:00+07','Rimbun'),
  (pg_temp.uid(3),pg_temp.uid(8),'2025-12-31 20:00+07','2026-01-01 02:00+07','Senja');
create temp table machine as select p208_machine(pg_temp.uid(1),'Kasir') id;
select p208_map(m.id,p.id,'007','2025-01-01') from machine m,placements p where employee_id=pg_temp.uid(2);
set local role authenticated;
select throws_ok('select p208_context()','42501',null,'Impor mesin sedang nonaktif untuk Admin');
select throws_ok('select p208_import(null,null,null,null,null,null,null,null,null,null)','42501',null,'Tidak bisa melewati Edge');
select pg_temp.act(2);
select throws_ok('select p208_context()','42501',null,'Karyawan tidak mengimpor');
select throws_ok($q$select attendance_month('2025-12-01',pg_temp.uid(1))$q$,'42501',null,'Karyawan tidak melihat tim');
reset role;
select pg_temp.act(4);
create temp table mapping as select p208_setup()->'mappings' links;
create function pg_temp.load(n int,stamp text,full_file boolean default false,coverage_start timestamp default '2025-12-28') returns jsonb language sql as $$
  select p208_import(pg_temp.uid(4),pg_temp.uid(4),m.id,links,
    jsonb_build_array(jsonb_build_object('logId',n::text,'localId','007','occurredAt',stamp,'verification','FP',
      'employeeId',p.employee_id,'placementId',p.id,'outletId',p.outlet_id)),md5(n||stamp||full_file)::text,true,
    case when full_file then coverage_start end,case when full_file then timestamp '2026-01-01 02:00' end,0)
  from machine m,mapping,placements p where employee_id=pg_temp.uid(2)
$$;
select is(pg_temp.load(1,'2025-12-31T08:16:00+07:00')->>'added','1','Berkas pagi');
select is(pg_temp.load(1,'2025-12-31T08:16:00+07:00')->>'added','1','Ulang mengembalikan batch');
select is((select count(*) from private.p208_batches where machine_id=(select id from machine)),1::bigint,'Satu batch');
select is((select count(*) from private.p208_logs where machine_id=(select id from machine)),1::bigint,'Satu log');
select throws_ok($q$select pg_temp.load(1,'2025-12-31T08:17:00+07:00')$q$,'22023',null,'Tolak benturan ID');
select throws_ok($q$select pg_temp.load(2,'2099-12-31T08:17:00+07:00')$q$,'22023',null,'Tolak jam masa depan');
select is(attendance_month('2025-12-01',null)->'sessions'->1->>'covered',null,'Riwayat hanya diri sendiri');
select pg_temp.act(2);
select is(attendance_month('2025-12-01',null)->'sessions'->1->>'covered','false','Berkas pagi tidak menutup sore');
select is(pg_temp.load(1,'2025-12-31T08:16:00+07:00',true)->>'added','0','Transaksi sama dalam berkas lain');
select is(pg_temp.load(2,'2026-01-01T00:05:00+07:00',true)->>'added','1','Lintas tahun');
select pg_temp.act(2);
select is(attendance_month('2025-12-01',null)->'sessions'->1->>'workDate','2025-12-31','Tanggal kerja asal');
select is(attendance_month('2025-12-01',null)->'sessions'->1->'logs'->0->>'verification','FP','Log terhubung ke sesi malam');
select is(attendance_month('2025-12-01',null)->'sessions'->1->>'covered','true','Cakupan terkonfirmasi');
select pg_temp.act(3);
select throws_ok($q$select attendance_month('2025-12-01',pg_temp.uid(7))$q$,'42501',null,'Captain terbatas outlet sendiri');
select is(team_status(pg_temp.uid(1),'2025-12-31')->'rows'->0->>'state','review','Tanpa toleransi perlu diperiksa');
select throws_ok($q$select propose_time(pg_temp.uid(1),pg_temp.uid(2),'2025-12-31 16:00','Salah')$q$,'22023',null,'Jam di luar sesi');
create temp table proposals as select propose_time(pg_temp.uid(1),pg_temp.uid(2),'2025-12-31 08:16','Diperiksa') id
union all select propose_time(pg_temp.uid(1),pg_temp.uid(3),'2026-01-01 00:05','Diperiksa');
select throws_ok($q$select decide_time(id,true,'Sendiri') from proposals$q$,'42501',null,'Tidak boleh menyetujui sendiri');
select pg_temp.act(5);
select throws_ok($q$select lock_attendance(pg_temp.uid(2),'2025-12-01')$q$,'22023',null,'Tahan kasus belum selesai');
select decide_time(id,true,'Sudah diperiksa') from proposals;
select throws_ok($q$select decide_time(id,false,'Ulang') from proposals$q$,'42501',null,'Tidak menimpa keputusan');
select is(team_status(pg_temp.uid(1),'2025-12-31')->'rows'->0->>'state','verified','Owner menyetujui');
select lives_ok($q$select lock_attendance(pg_temp.uid(2),'2025-12-01')$q$,'Kunci simulasi per orang');
select pg_temp.load(3,'2026-01-01T00:06:00+07:00',true);
select pg_temp.act(5);
select is(team_status(pg_temp.uid(1),'2025-12-31')->'rows'->1->>'state','review','Bukti baru perlu ditinjau');
select is((select snapshot->1->>'status' from private.attendance_locks where employee_id=pg_temp.uid(2) and month_start='2025-12-01'),'verified','Versi terkunci tidak berubah');
select is(attendance_month('2025-12-01',pg_temp.uid(1))->'locks'->0->>'changed','true','Owner melihat perubahan');
update private.schedule_days set status='replaced' where id=pg_temp.uid(8);
select is(jsonb_array_length(team_status(pg_temp.uid(1),'2025-12-31')->'history'),2,'Log sesi yang diganti tetap ada');
select pg_temp.act(2);
select is(jsonb_array_length(attendance_month('2025-12-01',null)->'sessions'),2,'Bukti lama tetap di riwayat pribadi');
-- The first complete export can reveal a missing machine scan even without adding a log to the session.
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(9),business_id,employee_id,outlet_id,id,'2025-10-31','Asia/Jakarta','split',1,
 'published',array[pg_temp.uid(8),pg_temp.uid(9)],array['Rimbun','Senja'],pg_temp.uid(4),now() from placements where employee_id=pg_temp.uid(2);
insert into private.work_sessions values
  (pg_temp.uid(8),pg_temp.uid(9),'2025-10-31 08:00+07','2025-10-31 12:00+07','Rimbun'),
  (pg_temp.uid(9),pg_temp.uid(9),'2025-10-31 16:00+07','2025-10-31 20:00+07','Senja');
insert into private.qr_receipts(business_id,outlet_id,placement_id,employee_id,session_id,day_id,
    version,work_date,starts_at,ends_at,zone,received_at)
  select business_id,outlet_id,placement_id,employee_id,id,day_id,version,work_date,starts_at,ends_at,zone,starts_at
  from private.active_sessions where day_id=pg_temp.uid(9);
select pg_temp.act(3);
create temp table original as select propose_time(pg_temp.uid(1),pg_temp.uid(8),'2025-10-31 08:00','Saksi') id;
create temp table waiting as select propose_time(pg_temp.uid(1),pg_temp.uid(9),'2025-10-31 16:00','Saksi') id;
select pg_temp.act(5);
select decide_time(id,true,'Sesuai') from original;
select is(team_status(pg_temp.uid(1),'2025-10-31')->'rows'->0->>'state','verified','Jam disahkan sebelum impor lengkap');
select pg_temp.load(4,'2025-10-30T10:00:00+07:00',true,'2025-10-30');
select pg_temp.act(5);
select is(team_status(pg_temp.uid(1),'2025-10-31')->'rows'->0->>'state','review','QR tanpa log setelah cakupan lengkap membuka pemeriksaan');
select throws_ok($q$select decide_time(id,true,'Sesuai') from waiting$q$,'42501',null,'Usulan sebelum cakupan lengkap tidak bisa disahkan');
select decide_time(id,false,'Periksa kembali') from waiting where exists(select from private.time_proposals p where p.id=waiting.id and p.approved is null);
select pg_temp.act(3);
create temp table revised as select propose_time(pg_temp.uid(1),pg_temp.uid(9),'2025-10-31 16:00','Sudah diperiksa') id;
select pg_temp.act(5);
select decide_time(id,true,'Diperiksa kembali') from revised;
select throws_ok($q$select lock_attendance(pg_temp.uid(2),'2025-10-01')$q$,'22023',null,'Pengesahan lama tidak cukup untuk mengunci');
select is(pg_temp.load(4,'2025-10-30T03:00:00Z',true,'2025-10-30')->>'added','0','Berkas lain berisi duplikat');
select pg_temp.act(5);
select is(team_status(pg_temp.uid(1),'2025-10-31')->'rows'->1->>'state','verified','Duplikat dengan cakupan sama tidak membuka keputusan');
select pg_temp.act(4);
select p208_end((links->0->>'id')::uuid,'2026-01-02') from mapping;
select throws_ok($q$select pg_temp.load(4,'2025-12-31T08:15:00+07:00')$q$,'22023',null,'Tolak pratinjau lama di dalam transaksi');
select pg_temp.act(2);
select is(jsonb_array_length(my_schedule('2025-12-29')->'outcomes'),2,'Kalender memuat hasil rekonsiliasi sendiri');
-- A manually checked arrival can have no electronic evidence at all.
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(7),business_id,employee_id,outlet_id,id,'2025-11-01','Asia/Jakarta','regular',1,
 'published',array[pg_temp.uid(7)],array['Rimbun'],pg_temp.uid(4),now() from placements where employee_id=pg_temp.uid(2);
insert into private.work_sessions values
  (pg_temp.uid(7),pg_temp.uid(7),'2025-11-01 08:00+07','2025-11-01 12:00+07','Rimbun');
select pg_temp.act(3);
select is(team_status(pg_temp.uid(1),'2025-11-01')->'rows'->0->>'state','absent','Tidak absen setelah tutup');
select throws_ok($q$select contest_absence(pg_temp.uid(7),'Hadir')$q$,'42501',null,'Tidak bisa menyanggah sesi orang lain');
select pg_temp.act(2);
select throws_ok($q$select contest_absence(pg_temp.uid(7),'   ')$q$,'23514',null,'Alasan wajib diisi');
select lives_ok($q$select contest_absence(pg_temp.uid(7),'Hadir pukul delapan')$q$,'Sanggahan sesi sendiri');
select is((select item->>'state' from jsonb_array_elements(my_schedule('2025-10-27')->'outcomes') item where item->>'sessionId'=pg_temp.uid(7)::text),'absent','Sanggahan bukan bukti hadir');
select pg_temp.act(3);
select is(attendance_month('2025-11-01',pg_temp.uid(1))->'sessions'->0->>'appeal','Hadir pukul delapan','Captain menerima alasan');
select is(captain_home()->'sites'->0->>'appealDay','2025-11-01','Captain mendapat tautan sanggahan');
create temp table witness as select propose_time(pg_temp.uid(1),pg_temp.uid(7),'2025-11-01 08:00','Disaksikan Captain') id;
select pg_temp.act(5);
select decide_time(id,true,'Dikonfirmasi saksi') from witness;
select is(team_status(pg_temp.uid(1),'2025-11-01')->'rows'->0->>'state','verified','Pengesahan manual tanpa bukti elektronik');
insert into private.qr_issues(business_id,outlet_id,employee_id,session_id,observed_at,reason)
 select business_id,outlet_id,employee_id,pg_temp.uid(7),clock_timestamp(),'location_rejected'
 from private.schedule_days where id=pg_temp.uid(7);
select is(team_status(pg_temp.uid(1),'2025-11-01')->'rows'->0->>'state','review','Risiko baru setelah keputusan mengembalikan pemeriksaan');
select * from finish();
rollback;
