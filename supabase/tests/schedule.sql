begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-00000000000'||n,
   'session_id','10000000-0000-4000-8000-00000000000'||n)::text,true)::text;
$$;
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.entry(d date,kind text,slots jsonb,expected text default null,reason text default null, who int default 2)
returns jsonb language sql as $$select jsonb_build_array(jsonb_build_object('person',pg_temp.uid(who),'day',d,'kind',kind,
  'sessions',slots,'expected',expected,'reason',reason))$$;
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select team_schedule(pg_temp.uid(1),'2030-12-30')$$,'42501',null,'Tidak ada data tim untuk karyawan');
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2030-12-31','off','[]'))$$,'42501',null,'Tidak bisa menjadwalkan diri');
select lives_ok($$select ask_captain('2030-12-31')$$,'Konfirmasi lewat Captain');
select pg_temp.act(3);
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2030-12-31','split',
  '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"16:00","end":"20:00","theme":"Senja"}]'))$$,
  'P0001','Jenis shift tidak diizinkan untuk jabatan ini.','Kasir tidak bisa Split lewat RPC');
select lives_ok($$select save_schedule(pg_temp.uid(1),jsonb_set(pg_temp.entry('2032-01-05','off','[]'),'{0,person}',to_jsonb(pg_temp.uid(3))))$$,'Jadwal pribadi Captain');
create temporary table own_draft as select (team_schedule(pg_temp.uid(1),'2032-01-05')#>>'{days,0,id}')::uuid id;
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2032-01-05',array[(select id from own_draft)])$$,'Captain menyetujui jadwal sendiri sebelum mulai');
select is(jsonb_array_length(team_schedule(pg_temp.uid(1),'2032-01-05')->'required'),21,'Hitung seluruh tanggal penempatan tiga anggota Melati');
select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-03-03','off','[]',who=>3));
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2025-03-03',array[(team_schedule(pg_temp.uid(1),'2025-03-03')#>>'{days,0,id}')::uuid])$$,'42501',null,'Captain tidak menyetujui jadwal sendiri setelah mulai');
select publish_schedule(pg_temp.uid(1),'2025-03-03',array[(team_schedule(pg_temp.uid(1),'2025-03-03')#>>'{days,0,id}')::uuid],false);
select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-01-06','off','[]',who=>3));
update own_draft set id=(team_schedule(pg_temp.uid(1),'2032-01-05')#>>'{days,1,id}')::uuid;
select pg_temp.act(4);
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2032-01-05',array[(select id from own_draft)])$$,'Admin dapat menyetujui jadwal Captain mendatang');
select pg_temp.act(3);
-- An Admin still cannot approve their own schedule, even in a weekly batch.
select pg_temp.act(4);
select save_schedule(pg_temp.uid(1),pg_temp.entry('2033-01-03','off','[]',who=>3) ||
  pg_temp.entry('2033-01-03','off','[]',who=>4) || pg_temp.entry('2033-01-03','off','[]'));
create temporary table upcoming as select (d->>'id')::uuid id,(d->>'person')::uuid person
  from jsonb_array_elements(team_schedule(pg_temp.uid(1),'2033-01-03')->'days') d;
select is((select (o->>'pending')::int from jsonb_array_elements(manager_home()->'sites') o
  where o->>'id'=pg_temp.uid(1)::text),2,'Beranda Admin menghitung draf biasa dan Captain tanpa jadwal pribadi');
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2033-01-03',array(select id from upcoming))$$,
 '42501',null,'Satu jadwal pribadi membatalkan seluruh persetujuan');
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2033-01-03',array(select id from upcoming where person=pg_temp.uid(4)))$$,
 '42501',null,'Admin tidak menyetujui jadwal pribadi');
select is(publish_schedule(pg_temp.uid(1),'2033-01-03',array(select id from upcoming where person<>pg_temp.uid(4))),2,
 'Admin menyetujui jadwal tim dan Captain buatannya sebelum mulai');
select pg_temp.act(5);
select is(publish_schedule(pg_temp.uid(1),'2033-01-03',array(select id from upcoming where person=pg_temp.uid(4))),1,
 'Owner menyetujui jadwal pribadi Admin');
select save_schedule(pg_temp.uid(1),pg_temp.entry('2033-01-10','off','[]',who=>3));
select is(publish_schedule(pg_temp.uid(1),'2033-01-10',array[(team_schedule(pg_temp.uid(1),'2033-01-10')#>>'{days,0,id}')::uuid]),1,
 'Owner menyetujui jadwal Captain buatannya sebelum mulai');
select pg_temp.act(3);
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-03-17','off','[]'))$$,
 'Libur tanpa alasan untuk hari yang telah berlalu');
create temporary table day_off as select (team_schedule(pg_temp.uid(1),'2025-03-17')#>>'{days,0,id}')::uuid id;
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2025-03-17',array[(select id from day_off)])$$,
 '42501',null,'Libur lampau tetap perlu persetujuan');
select pg_temp.act(4);
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2025-03-17',array[(select id from day_off)])$$,
 'Admin bisa menyetujui Libur tanpa alasan');
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-03-18','regular',
 '[{"start":"07:00","end":"15:00","theme":"Rimbun"}]'))$$,
 'P0001','Tuliskan alasan perubahan setelah mulai.','Shift kerja lampau masih memerlukan alasan');
select pg_temp.act(3);
select save_schedule(pg_temp.uid(1),pg_temp.entry('2033-02-07','off','[]'));
select pg_temp.act(4);
select is((select o->>'earliest' from jsonb_array_elements(manager_home()->'sites') o
  where o->>'id'=pg_temp.uid(1)::text),'2033-02-07','Beranda menuju pekan draf biasa dari Captain');
select pg_temp.act(5);
select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-01-06','off','[]',reason=>'Koreksi lama',who=>3));
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2025-01-06',array[(team_schedule(pg_temp.uid(1),'2025-01-06')#>>'{days,0,id}')::uuid])$$,
 '42501',null,'Setelah mulai Owner tidak dapat menyetujui koreksi sendiri');
select pg_temp.act(4);
select set_shift_hours(pg_temp.uid(1),'','regular','[{"start":"08:00","end":"16:00"}]');
select pg_temp.act(3);
select pg_temp.act(4);
select set_shift_hours(pg_temp.uid(1),'','night','[{"start":"22:00","end":"02:00"}]');
select pg_temp.act(3);
select pg_temp.act(4);
select set_shift_hours(pg_temp.uid(1),'','split','[{"start":"08:00","end":"12:00"},{"start":"16:00","end":"20:00"}]');
select pg_temp.act(3);
select pg_temp.act(4);
select set_shift_hours(pg_temp.uid(1),'Front Runner','regular','[{"start":"08:00","end":"15:00"}]');
select pg_temp.act(3);
-- A draft can predate an early QR scan. Publication must read the latest evidence.
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-02-02','regular',
  '[{"start":"08:00","end":"16:00","theme":"Rimbun"}]'))$$,'Sesi awal');
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2032-02-02',
  array[(team_schedule(pg_temp.uid(1),'2032-02-02')#>>'{days,0,id}')::uuid])$$,'Terbit sebelum absen');
select pg_temp.act(4);
select set_shift_hours(pg_temp.uid(1),'','regular','[{"start":"10:00","end":"16:00"}]');
select pg_temp.act(3);
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-02-02','regular',
  '[{"start":"10:00","end":"16:00","theme":"Rimbun"}]',team_schedule(pg_temp.uid(1),'2032-02-02')#>>'{days,0,id}','Ubah jam'))$$,'Draf mendahului QR');
reset role;
insert into private.qr_receipts(business_id,outlet_id,placement_id,employee_id,session_id,day_id,version,work_date,starts_at,ends_at,zone,received_at)
 select d.business_id,d.outlet_id,d.placement_id,d.employee_id,s.id,d.id,d.version,d.work_date,s.starts_at,s.ends_at,d.zone,s.starts_at-interval '15 minutes'
 from private.schedule_days d join private.work_sessions s on s.id=d.session_ids[1]
 where d.employee_id=pg_temp.uid(2) and d.work_date='2032-02-02' and d.status='published';
set local role authenticated;
select is(team_schedule(pg_temp.uid(1),'2032-02-02')#>>'{days,1,review}','true','QR awal memerlukan persetujuan');
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2032-02-02',
  array[(team_schedule(pg_temp.uid(1),'2032-02-02')#>>'{days,1,id}')::uuid])$$,'42501',null,'Draf sebelum QR tidak bisa melewati persetujuan');
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-02-03','split',
  '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"16:00","end":"20:00","theme":"Senja"}]',who=>3))$$,
  'P0001','Jenis shift tidak diizinkan untuk jabatan ini.','Captain tanpa izin tidak dapat Split');
select throws_ok($$select set_split_permission(pg_temp.uid(1),pg_temp.uid(3),true)$$,'42501',null,'Captain tidak mengizinkan diri sendiri');
select pg_temp.act(4);
select throws_ok($$select set_split_permission(pg_temp.uid(1),pg_temp.uid(3),true)$$,'42501',null,'Admin tidak dapat mengubah izin Split');
select pg_temp.act(5);
select lives_ok($$select set_split_permission(pg_temp.uid(1),pg_temp.uid(3),true)$$,'Owner memberi izin Split');
select pg_temp.act(3);
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-02-03','split',
  '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"16:00","end":"20:00","theme":"Senja"}]',who=>3))$$,'Captain diizinkan Split');
select pg_temp.act(5);
select set_split_permission(pg_temp.uid(1),pg_temp.uid(3),false);
select pg_temp.act(4);
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2032-02-02',
  array[(team_schedule(pg_temp.uid(1),'2032-02-02')#>>'{days,2,id}')::uuid])$$,
  'P0001','Jenis shift tidak diizinkan untuk jabatan ini.','Periksa ulang izin Split saat terbit');
select pg_temp.act(5);
select set_split_permission(pg_temp.uid(1),pg_temp.uid(3),true);
select pg_temp.act(3);
reset role;
update public.employees set position='Front Runner' where id=pg_temp.uid(2);
set local role authenticated;
select pg_temp.act(3);
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-01-13','split',
  '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"16:00","end":"20:00","theme":"Senja"}]'))$$,
  'P0001','Jenis shift tidak diizinkan untuk jabatan ini.','Front Runner tidak dapat Split lewat RPC');
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-01-12','regular',
  '[{"start":"08:00","end":"15:00","theme":"Rimbun"}]'))$$,'Front Runner boleh Pagi');
reset role;
update public.employees set position='Kitchen SPV' where id=pg_temp.uid(2);
set local role authenticated;
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2032-01-12',
  array[(team_schedule(pg_temp.uid(1),'2032-01-12')#>>'{days,0,id}')::uuid])$$,
  'P0001','Jenis shift tidak diizinkan untuk jabatan ini.','Kitchen SPV tidak bisa menerbitkan draf Pagi lama');
reset role;
update public.employees set position='Staff Kitchen' where id=pg_temp.uid(2);
update public.outlets set name='DAPUR Produksi' where id=pg_temp.uid(1);
set local role authenticated;
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-01-14','off','[]'))$$,'42501',null,'Captain tidak mengelola DAPUR Produksi');
select pg_temp.act(4);
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-01-14','long',
  '[{"start":"08:00","end":"15:30","theme":"Rimbun"}]'))$$,'P0001',null,'Cek jam DAPUR Produksi');
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2032-01-14','long',
  '[{"start":"08:30","end":"15:30","theme":"Rimbun"}]'))$$,'Terima Full DAPUR Produksi');
reset role;
update public.outlets set name='Melati' where id=pg_temp.uid(1);
update public.employees set position='Kasir' where id=pg_temp.uid(2);
set local role authenticated;
select pg_temp.act(3);
select is(jsonb_array_length(team_schedule(pg_temp.uid(1),'2030-12-30')->'requests'),1,'Captain menerima pertanyaan');
select throws_ok($$select team_schedule(pg_temp.uid(7),'2030-12-30')$$,'42501',null,'Captain tidak lintas outlet');
select throws_ok($$select set_open_minutes(pg_temp.uid(1),10)$$,'42501',null,'Jendela hanya untuk pengelola');
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2030-12-31','split',
  '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"11:00","end":"20:00","theme":"Senja"}]',who=>3))$$,
  'P0001',null,'Bentrok split');
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2030-12-31','regular',
  '[{"start":"22:00","end":"02:00","theme":"Senja"}]')||pg_temp.entry('2031-01-02','off','[]'))$$,'Draf shift malam dan libur');
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2031-01-01','long',
  '[{"start":"01:00","end":"16:00","theme":"Rimbun"}]'))$$,'P0001',null,'Bentrok antar tanggal');
select is(team_status(pg_temp.uid(1),'2031-01-02')->'daysOff','[]'::jsonb,'Libur yang belum di-ACC tidak muncul');
select throws_ok($$select team_status(pg_temp.uid(7),'2031-01-02')$$,'42501',null,'Pemantauan libur terbatas pada outlet Captain');
select pg_temp.act(4);
select is(team_status(pg_temp.uid(1),'2031-01-02')->'daysOff','[]'::jsonb,'Admin tidak melihat draf libur di pemantauan');
select pg_temp.act(5);
select is(team_status(pg_temp.uid(1),'2031-01-02')->'daysOff','[]'::jsonb,'Owner tidak melihat draf libur di pemantauan');
select pg_temp.act(3);
create temporary table bundle as select array_agg((d->>'id')::uuid) ids
  from jsonb_array_elements(team_schedule(pg_temp.uid(1),'2030-12-30')->'days') d;
select pg_temp.act(2);
select is(jsonb_array_length(my_schedule('2030-12-30')->'days'),0,'Draf tersembunyi');
select throws_ok('select * from private.work_sessions','42501',null,'Tidak langsung dari tabel');
select pg_temp.act(3);
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2030-12-30',(select ids from bundle))$$,'Terbit sekali per pekan');
select pg_temp.act(4);
select is(team_status(pg_temp.uid(1),'2031-01-02')#>>'{daysOff,0,name}','Rani','Admin melihat libur terbit pada outlet yang dipilih');
select is(team_status(pg_temp.uid(7),'2031-01-02')->'daysOff','[]'::jsonb,'Admin tidak melihat libur outlet lain');
select pg_temp.act(5);
select is(team_status(pg_temp.uid(1),'2031-01-02')#>>'{daysOff,0,employeeId}',pg_temp.uid(2)::text,'Owner melihat karyawan libur');
select is(team_status(pg_temp.uid(7),'2031-01-02')->'daysOff','[]'::jsonb,'Owner hanya melihat libur outlet yang dipilih');
select pg_temp.act(2);
select throws_ok($$select team_status(pg_temp.uid(1),'2031-01-02')$$,'42501',null,'Karyawan tidak dapat membuka pemantauan tim');
select pg_temp.act(3);
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2030-12-30',(select ids from bundle))$$,'P0001',null,'Draf basi ditolak');
select is(team_status(pg_temp.uid(1),'2031-01-02')->'daysOff',
  jsonb_build_array(jsonb_build_object('employeeId',pg_temp.uid(2),'name','Rani','position','Kasir')),
  'Captain melihat libur yang sudah di-ACC tanpa data pribadi lain');
select is(team_status(pg_temp.uid(1),'2031-01-02')->'rows','[]'::jsonb,'Libur tidak menambah sesi absen');
select is(team_status(pg_temp.uid(1),'2030-12-31')->'daysOff','[]'::jsonb,'Libur hanya muncul pada tanggalnya');
select is(jsonb_array_length(team_schedule(pg_temp.uid(1),'2030-12-30')->'requests'),0,'Pertanyaan selesai');
select pg_temp.act(4);
select lives_ok($$select set_open_minutes(pg_temp.uid(1),15)$$,'Admin mengatur jendela');
select pg_temp.act(2);
select is(my_schedule('2030-12-30')->>'openMinutes','15','Per outlet');
select is(my_schedule('2030-12-30')#>>'{days,0,sessions,0,openMinutes}','30','Kalender mempertahankan jendela sesi terbit');
select is(my_schedule('2030-12-30')#>>'{days,1,kind}','off','Hari libur eksplisit');
select is(my_schedule('2030-12-30')#>>'{days,0,sessions,0,workDate}','2030-12-31','Masuk periode Desember');
select is((my_schedule('2030-12-30')#>>'{days,0,sessions,0,end}')::timestamptz,'2031-01-01 02:00+07'::timestamptz,'Berakhir Januari');
select pg_temp.act(3);
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-02-03','regular','[{"start":"08:00","end":"16:00","theme":"Rimbun"}]'))$$,'P0001','Tuliskan alasan perubahan setelah mulai.','Perubahan shift kerja lampau perlu alasan');
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-02-03','split',
 '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"16:00","end":"20:00","theme":"Senja"}]',null,'Koreksi',3))$$,'Usulan revisi');
create function pg_temp.pending() returns uuid[] language sql as $$
  select array_agg((d->>'id')::uuid) from jsonb_array_elements(team_schedule(pg_temp.uid(1),'2025-02-03')->'days') d
    where d->>'status'='draft'$$;
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2025-02-03',pg_temp.pending())$$,'42501',null,'Captain tidak bisa menyetujui revisi');
select pg_temp.act(5);
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2025-02-03',pg_temp.pending())$$,'Owner menyetujui revisi Captain setelah mulai');
select pg_temp.act(3);
create temporary table original as select my_schedule('2025-02-03')->'days'->0 d;
select pg_temp.act(4);
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2025-02-03','split',
 '[{"start":"08:00","end":"12:00","theme":"Rimbun"},{"start":"16:30","end":"20:00","theme":"Senja"}]',
 (select d->>'id' from original),'Sore berubah',3))$$,'Perubahan berikutnya');
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2025-02-03',pg_temp.pending())$$,'42501',null,'Tidak menyetujui sendiri');
select pg_temp.act(5);
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2025-02-03',pg_temp.pending())$$,'Owner sebagai pemeriksa independen');
select pg_temp.act(3);
select is(my_schedule('2025-02-03')#>>'{days,0,version}','2','Versi bertambah');
select is(my_schedule('2025-02-03')#>>'{days,0,sessions,0,id}',(select d#>>'{sessions,0,id}' from original),'ID sesi tetap untuk jam sama');
select isnt(my_schedule('2025-02-03')#>>'{days,0,sessions,1,id}',(select d#>>'{sessions,1,id}' from original),'ID sesi baru untuk jam baru');
reset role;
select is((select count(*) from private.work_sessions where id=(select (d#>>'{sessions,1,id}')::uuid from original)),1::bigint,'Bukti tetap bisa merujuk sesi lama');
select is((select count(*) from audit_log where action='publish_schedule' and details->>'reason'='Sore berubah' and actor_id=pg_temp.uid(5)),1::bigint,'Persetujuan dan alasan tercatat');
set local role authenticated;
select pg_temp.act(4);
select lives_ok($$select change_employment(pg_temp.uid(2),'transfer','2030-12-29',pg_temp.uid(8))$$,'Perpindahan dijadwalkan');
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.entry('2030-12-30','off','[]'))$$,'P0001',null,'Outlet asal tidak dapat menjadwalkan setelah pindah');
select lives_ok($$select save_schedule(pg_temp.uid(8),pg_temp.entry('2030-12-31','long',
  '[{"start":"07:00","end":"20:00","theme":"Rimbun"}]'))$$,'Outlet tujuan dapat menjadwalkan');
select pg_temp.act(3);
select is(jsonb_array_length(team_schedule(pg_temp.uid(1),'2030-12-30')->'days'),0,'Jadwal lama tidak lagi berlaku sesudah pindah');
select pg_temp.act(2);
select is(jsonb_array_length(my_schedule('2030-12-30')->'days'),0,'Tidak menampilkan jadwal asal yang dibatalkan');
-- Midnight in Jakarta is 01:00 in Makassar. Cancelling this assignment
-- must invalidate an already published shift even on its first local date.
select pg_temp.act(4);
select lives_ok($$select save_schedule(pg_temp.uid(8),pg_temp.entry('2030-12-29','regular',
  '[{"start":"08:00","end":"16:00","theme":"Rimbun"}]'))$$,'Jadwal hari transfer lintas zona');
select lives_ok($$select publish_schedule(pg_temp.uid(8),'2030-12-23',
  array[(team_schedule(pg_temp.uid(8),'2030-12-23')#>>'{days,0,id}')::uuid])$$,'Hari pertama sudah terbit');
select is(jsonb_array_length(team_schedule(pg_temp.uid(8),'2030-12-23')->'days'),1,'Sebelum pembatalan jadwal terlihat');
select lives_ok($$select change_employment(pg_temp.uid(2),'resign',(now() at time zone 'Asia/Jakarta')::date)$$,'Resign membatalkan transfer mendatang');
select is(jsonb_array_length(team_schedule(pg_temp.uid(8),'2030-12-23')->'days'),0,'Jadwal terbit di penempatan kosong tersembunyi');
reset role;
select is((select count(*) from private.active_sessions where employee_id=pg_temp.uid(2) and work_date='2030-12-29'),0::bigint,'Sesi transfer batal tidak aktif');
select * from finish();
rollback;
