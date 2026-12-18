begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
insert into businesses(id,name) values ('10000000-0000-4000-8000-000000000009','Usaha lain');
insert into outlets(id,business_id,name) values ('10000000-0000-4000-8000-000000000000','10000000-0000-4000-8000-000000000009','Outlet lain');

-- A legacy grant can still be revoked, but must never open payroll.
insert into permissions(business_id,outlet_id,employee_id,custom_role,action)
select business_id,'10000000-0000-4000-8000-000000000001',id,'Pengolah','team_pay' from employees
where id='10000000-0000-4000-8000-000000000004';
set local role authenticated;
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000003","session_id":"10000000-0000-4000-8000-000000000003"}';
select is(public.can_access('team_pay', '10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'), false, 'Captain tidak melihat gaji tim');
select is(can_access('team_roster','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),true,'Captain dapat melihat tim sendiri');
select is(can_access('team_roster','10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000006'),false,'Captain tidak lintas outlet');
select is(can_access('team_roster','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000006'),false,'Subjek tidak dapat menyamar di outlet lain');
select is(can_access('own_slip','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003'),false,'Captain tidak melihat slip sendiri');
select is(can_access('own_slip','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Slip orang lain ditolak');
select is((select name from my_account()),'Bayu','Identitas dari subjek JWT');
select is((select count(*) from outlets),1::bigint,'RLS outlet');
select is((select count(*) from employees where id='10000000-0000-4000-8000-000000000006'),0::bigint,'RLS tim');
select throws_ok('select nik from employees','42501',null,'Kolom NIK tidak dapat dibaca langsung');
select throws_ok('update employees set role=''owner''','42501',null,'Tidak dapat ubah peran langsung');
select throws_ok('select * from directory()','42501',null,'Captain tidak dapat membaca rincian pribadi');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000004","session_id":"10000000-0000-4000-8000-000000000004"}';
select is(can_access('team_pay','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Admin tanpa izin');
select is((select count(*) from outlets),3::bigint,'Admin tidak lintas bisnis');
select is((select count(*) from directory()),5::bigint,'Admin membaca direktori bisnis');
select is(can_access('manage_people','10000000-0000-4000-8000-000000000000','10000000-0000-4000-8000-000000000002'),false,'Admin tidak lintas bisnis');
select is(can_access('manage_people','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000005'),false,'Admin tidak dapat mengelola Owner');
select throws_ok($$select set_permission('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','Gaji','team_pay',true)$$,'42501',null,'Tidak dapat memberikan izin sendiri');
select throws_ok($$select change_employment('10000000-0000-4000-8000-000000000005','resign',current_date)$$,'42501',null,'Admin tidak bisa menutup Owner');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000005","session_id":"10000000-0000-4000-8000-000000000005"}';
select is(can_access('team_pay','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),true,'Owner melihat nominal dalam bisnis');
select is(can_access('unknown','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Aksi tak dikenal ditolak');
select throws_ok($$select set_permission('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','Pengolah','team_pay',true)$$,'42501',null,'Owner tidak dapat membagikan akses gaji');
select throws_ok($$select set_permission('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','Pengolah','team_pay',true)$$,'42501',null,'Owner tidak dapat membagikan akses gaji');
select lives_ok($$select configure_outlet('10000000-0000-4000-8000-000000000008','Kenanga','Asia/Makassar','08:00','22:00','Dapur','DP')$$,'Pengaturan outlet dan bisnis');
select is((select name from outlets where id='10000000-0000-4000-8000-000000000008'),'Kenanga','Nama outlet tersimpan');
select is((select nik_prefix from businesses),'DP','Awalan NIK dapat diatur');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000003","session_id":"10000000-0000-4000-8000-000000000003"}';
select is(can_access('team_pay','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Peran tambahan tidak membuka nominal bagi Captain');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000004","session_id":"10000000-0000-4000-8000-000000000004"}';
select is(can_access('team_pay','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Izin lama tidak membuka gaji untuk Admin');
select is(can_access('team_pay','10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000006'),false,'Izin terbatas satu outlet');
select lives_ok($$select change_employment('10000000-0000-4000-8000-000000000002','transfer',(now() at time zone 'Asia/Jakarta')::date,'10000000-0000-4000-8000-000000000007')$$,'Pindah dengan tanggal efektif');
select is((select outlet_id from placements where employee_id='10000000-0000-4000-8000-000000000002' and ends_on is null),'10000000-0000-4000-8000-000000000007'::uuid,'Satu penempatan aktif');
select is((select outlet_id from placements where employee_id='10000000-0000-4000-8000-000000000002' and ends_on is not null),'10000000-0000-4000-8000-000000000001'::uuid,'Riwayat asal dipertahankan');
select is(can_access('team_pay','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Outlet lama tidak membuka gaji pegawai yang pindah');
select lives_ok($$select change_employment('10000000-0000-4000-8000-000000000002','resign',(now() at time zone 'Asia/Jakarta')::date)$$,'Penutupan akses');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000002","session_id":"10000000-0000-4000-8000-000000000002"}';
select is(can_access('own_profile','10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002'),false,'Akses pribadi dicabut saat resign');
select is((select count(*) from my_account()),0::bigint,'Sesi lama tidak lagi aktif');
select is((select count(*) from employees),0::bigint,'Riwayat pegawai tertutup');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000004","session_id":"10000000-0000-4000-8000-000000000004"}';
select throws_ok($$select change_employment('10000000-0000-4000-8000-000000000002','rehire',current_date,'10000000-0000-4000-8000-000000000001','2025-01-01')$$,'42501',null,'Admin tidak menentukan masa kerja');
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000005","session_id":"10000000-0000-4000-8000-000000000005"}';
select lives_ok($$select change_employment('10000000-0000-4000-8000-000000000002','rehire',(now() at time zone 'Asia/Jakarta')::date,'10000000-0000-4000-8000-000000000001','2025-02-01')$$,'Rekrut ulang oleh Owner');
select is((select starts_at from placements where employee_id='10000000-0000-4000-8000-000000000002' and ends_at is null),
  now(),'Rekrut ulang hari ini tidak mendahului waktu resign');
select is((select service_from from directory() where id='10000000-0000-4000-8000-000000000002'),'2025-02-01'::date,'Masa kerja sesuai keputusan Owner');
select is((select count(*) from audit_log where subject_id='10000000-0000-4000-8000-000000000002' and action in ('transfer','resign','rehire')),3::bigint,'Perubahan tercatat');
select is((select count(*) from audit_log a join placements p on p.id=(a.details->>'previous_placement_id')::uuid
  left join placements n on n.id=(a.details->>'placement_id')::uuid
  where a.subject_id='10000000-0000-4000-8000-000000000002' and p.employee_id=a.subject_id and
    (a.action='resign' or (n.employee_id=a.subject_id and n.id<>p.id))),3::bigint,'Audit menyertakan ID penempatan asal dan tujuan');
select lives_ok($$select set_permission('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','Pengolah','team_pay',false)$$,'Owner mencabut izin');
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000004","session_id":"10000000-0000-4000-8000-000000000004"}';
select is(can_access('team_pay','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),false,'Izin dicabut pada sesi saat ini');

reset role;
select throws_ok($$update employees set nik='TM-0001' where id='10000000-0000-4000-8000-000000000004'$$,'23505',null,'NIK unik');
select throws_ok($$insert into placements (business_id,employee_id,outlet_id,starts_on)
  select business_id,id,'10000000-0000-4000-8000-000000000001',current_date from employees where id='10000000-0000-4000-8000-000000000004'$$,'23P01',null,'Penempatan tumpang tindih ditolak');
-- Auth may attach app_metadata after the initial INSERT. Client-editable
-- user_metadata alone must never provision an employee.
insert into auth.users (id,raw_app_meta_data,raw_user_meta_data)
values ('10000000-0000-4000-8000-00000000000e','{}','{"temu_hire":{"role":"admin"}}');
select is((select count(*) from employees where id='10000000-0000-4000-8000-00000000000e'),0::bigint,'Metadata pengguna bukan izin pembuatan');
select throws_ok($$update auth.users set raw_app_meta_data='{"temu_hire":{"invited_by":"10000000-0000-4000-8000-000000000004","name":"Uji","position":"Kasir","outlet_id":"10000000-0000-4000-8000-000000000001","role":"admin","starts_on":"2025-01-01"}}' where id='10000000-0000-4000-8000-00000000000e'$$,'42501',null,'Admin tidak bisa menciptakan Admin lain');
select lives_ok($$update auth.users set raw_app_meta_data='{"temu_hire":{"invited_by":"10000000-0000-4000-8000-000000000004","name":"Uji","position":"Kasir","outlet_id":"10000000-0000-4000-8000-000000000001","role":"employee","starts_on":"2025-01-01"}}' where id='10000000-0000-4000-8000-00000000000e'$$,'Provisioning oleh Admin');
select is((select (details->>'placement_id')::uuid from audit_log where action='hire' and subject_id='10000000-0000-4000-8000-00000000000e'),
  (select id from placements where employee_id='10000000-0000-4000-8000-00000000000e'),'Audit akun baru mencatat penempatan awal');
select is((select left(nik,3) from employees where id='10000000-0000-4000-8000-00000000000e'),'DP-','Awalan otomatis');
select is((select outlet_id from placements where employee_id='10000000-0000-4000-8000-00000000000e'),'10000000-0000-4000-8000-000000000001'::uuid,'Penempatan awal');

update private.registration set password_changed=true,documents='{}',profile='{"address":"Jalan 1","contact":"Tia","phone":"6280000000001"}' where employee_id='10000000-0000-4000-8000-00000000000e';
insert into auth.sessions(id,user_id,created_at) values('10000000-0000-4000-8000-00000000000e','10000000-0000-4000-8000-00000000000e',now());
insert into placements(business_id,employee_id,outlet_id,starts_on,ends_on,ends_at)
  select business_id,employee_id,outlet_id,'2024-01-01','2025-01-01',starts_at
  from placements where employee_id='10000000-0000-4000-8000-000000000003';
-- A custom roster grant must allow only the public columns at this outlet.
set local role authenticated;
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000005","session_id":"10000000-0000-4000-8000-000000000005"}';
select lives_ok($$select set_permission('10000000-0000-4000-8000-00000000000e','10000000-0000-4000-8000-000000000001','Koordinator','team_roster',true)$$,'Izin baca daftar');
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-00000000000e","session_id":"10000000-0000-4000-8000-00000000000e"}';
select is(can_access('team_roster','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-00000000000e'),true,'Izin tampilan daftar untuk akun saat ini');
select is((select name from employees where id='10000000-0000-4000-8000-000000000003'),'Bayu','Karyawan berizin membaca tim');
select is((select count(*) from employees where id='10000000-0000-4000-8000-000000000006'),0::bigint,'Daftar dibatasi outlet sendiri');
select is((select count(*) from placements where employee_id='10000000-0000-4000-8000-000000000003' and ends_at is not null),
  0::bigint,'Izin daftar tidak membuka riwayat penempatan rekan');
select is((select count(*) from placements where employee_id='10000000-0000-4000-8000-00000000000e'),
  1::bigint,'Karyawan tetap dapat membaca penempatan sendiri');
select throws_ok('select * from directory()','42501',null,'Izin baca daftar tidak membuka rincian');
select is(can_access('manage_people','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003'),false,'Izin daftar tidak dapat mengelola orang');
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000005","session_id":"10000000-0000-4000-8000-000000000005"}';
select set_permission('10000000-0000-4000-8000-00000000000e','10000000-0000-4000-8000-000000000001','Koordinator','team_roster',false);
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-00000000000e","session_id":"10000000-0000-4000-8000-00000000000e"}';
select is((select count(*) from employees where id='10000000-0000-4000-8000-000000000003'),0::bigint,'Pencabutan langsung menutup akses daftar');
reset role;

-- Two employees transferring in opposite directions. Schedule both beyond
-- tomorrow's 16:30 UTC (23:30 WIB and 00:30 WITA on different dates).
update placements set outlet_id='10000000-0000-4000-8000-000000000008' where employee_id='10000000-0000-4000-8000-00000000000e';
set local role authenticated;
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000004","session_id":"10000000-0000-4000-8000-000000000004"}';
select lives_ok($$select change_employment('10000000-0000-4000-8000-00000000000e','transfer',(now() at time zone 'Asia/Makassar')::date+3,'10000000-0000-4000-8000-000000000007')$$,'Jadwalkan WITA ke WIB');
select is((select outlet_id from directory() where id='10000000-0000-4000-8000-00000000000e'),'10000000-0000-4000-8000-000000000008'::uuid,'Direktori masih menampilkan WITA');
select is((select status from directory() where id='10000000-0000-4000-8000-00000000000e'),'Aktif - pindah terjadwal','Status aktif menyertakan jadwal pindah');
select lives_ok($$select change_employment('10000000-0000-4000-8000-000000000006','transfer',(now() at time zone 'Asia/Jakarta')::date+3,'10000000-0000-4000-8000-000000000008')$$,'Perpindahan mendatang');
select is((select outlet_id from directory() where id='10000000-0000-4000-8000-000000000006'),'10000000-0000-4000-8000-000000000007'::uuid,'Direktori masih menampilkan WIB');
select is((select status from directory() where id='10000000-0000-4000-8000-000000000006'),'Aktif - pindah terjadwal','Tetap aktif di WIB sebelum pindah');
reset role;
select is((select local_day from private.placement_at('10000000-0000-4000-8000-000000000006',
  (((now() at time zone 'UTC')::date+1)+time '16:30') at time zone 'UTC')),
  (now() at time zone 'UTC')::date+1,'23.30 WIB sebelum pindah ke WITA memakai tanggal asal');
select is((select local_day from private.placement_at('10000000-0000-4000-8000-00000000000e',
  (((now() at time zone 'UTC')::date+1)+time '16:30') at time zone 'UTC')),
  (now() at time zone 'UTC')::date+2,'00.30 WITA sebelum pindah ke WIB memakai tanggal asal');
set local role authenticated;

select lives_ok($$select change_employment('10000000-0000-4000-8000-00000000000e','resign',(now() at time zone 'Asia/Makassar')::date)$$,'Resign menggunakan tanggal WITA');
select is((select outlet_id from directory() where id='10000000-0000-4000-8000-00000000000e'),'10000000-0000-4000-8000-000000000008'::uuid,'Outlet terakhir WITA setelah pembatalan');
select lives_ok($$select change_employment('10000000-0000-4000-8000-000000000006','resign',(now() at time zone 'Asia/Jakarta')::date)$$,'Akses berakhir sebelum perpindahan');
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000005","session_id":"10000000-0000-4000-8000-000000000005"}';
select is((select count(*) from audit_log a join placements p on p.id=(a.details->>'cancelled_placement_id')::uuid
  where a.action='resign' and p.employee_id=a.subject_id and p.starts_at=p.ends_at and p.starts_on=p.ends_on),
  2::bigint,'Audit mencatat kedua penempatan yang dibatalkan saat resign');
select lives_ok($$select change_employment('10000000-0000-4000-8000-00000000000e','rehire',current_date+2,'10000000-0000-4000-8000-000000000007','2025-01-01')$$,'Rekrut ulang dari WITA ke WIB');
select is((select starts_at at time zone 'Asia/Jakarta' from placements where employee_id='10000000-0000-4000-8000-00000000000e' and ends_at is null),
  (current_date+2)::timestamp,'Akses mulai pada tengah malam WIB, bukan pukul 23 hari sebelumnya');
select lives_ok($$select change_employment('10000000-0000-4000-8000-000000000006','rehire',current_date+2,'10000000-0000-4000-8000-000000000008','2025-01-01')$$,'Perpindahan yang dibatalkan tidak menghalangi rekrut ulang');
select is((select outlet_id from directory() where id='10000000-0000-4000-8000-000000000006'),'10000000-0000-4000-8000-000000000008'::uuid,'Outlet terakhir sesuai rekrut ulang');
select is((select starts_at at time zone 'Asia/Makassar' from placements where employee_id='10000000-0000-4000-8000-000000000006' and ends_at is null),
  (current_date+2)::timestamp,'Rekrut ulang dari WIB mulai pada tengah malam WITA');
-- The first employee was rehired with immediate effect. Future hires would
-- hide a session revocation bug behind the scheduled placement check.
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000002","session_id":"10000000-0000-4000-8000-000000000002"}';
select is((select count(*) from my_account()),0::bigint,'Rekrut ulang memerlukan sesi baru');
reset role;
select * from finish();
rollback;
