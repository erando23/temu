begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc

create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
update outlets set closes_at='24:00' where id=pg_temp.uid(1);
select pg_temp.act(2);
select register_device(pg_temp.uid(9));
select pg_temp.act(4);
create temp table codes as select issue_qr(configure_qr(pg_temp.uid(1),-6.2,106.8,80,90,true))->>'qr' qr;
grant select on codes to authenticated;
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(8),business_id,employee_id,outlet_id,id,(now() at time zone 'Asia/Jakarta')::date,'Asia/Jakarta','regular',1,
 'published',array[pg_temp.uid(2)],array['Rimbun'],pg_temp.uid(4),now() from placements where employee_id=pg_temp.uid(2);
insert into private.work_sessions values
  (pg_temp.uid(2),pg_temp.uid(8),now()-interval '1 hour',now()+interval '5 minutes','Rimbun');

create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
set local role authenticated;
select pg_temp.act(2);
select throws_ok('select team_status(pg_temp.uid(1),pg_temp.today())','42501',null,'Karyawan tidak melihat tim');
select pg_temp.act(3);
select throws_ok('select team_status(pg_temp.uid(7),pg_temp.today())','42501',null,'Captain hanya satu outlet');
select throws_ok('select * from private.incidents','42501',null,'Laporan privat');
select throws_ok('select * from private.selfies','42501',null,'Selfie privat');
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'state','missing','Tanpa bukti belum ada data');
select throws_ok($q$select report_incident(pg_temp.uid(7),pg_temp.uid(2),'camera',(now() at time zone 'Asia/Jakarta'),'uji','')$q$,'42501',null,'Laporan lintas outlet ditolak');
select throws_ok($q$select report_incident(pg_temp.uid(1),pg_temp.uid(2),'internet',(now() at time zone 'Asia/Jakarta')+interval '1 day','uji','')$q$,'22023',null,'Jam di luar sesi');
select throws_ok($q$select report_incident(pg_temp.uid(1),pg_temp.uid(2),'p208',(now() at time zone 'Asia/Jakarta'),'  ','')$q$,'23514',null,'Perlu alasan');
create temp table notes as select report_incident(pg_temp.uid(1),pg_temp.uid(2),'camera',
  now() at time zone 'Asia/Jakarta','Kamera rusak','Saksi') id;
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'state','review','Catatan menunggu Owner');
select throws_ok($q$select decide_incident(id,true,'saya') from notes$q$,'42501',null,'Captain tidak menyetujui sendiri');
select pg_temp.act(4);
select throws_ok($q$select decide_incident(id,true,' ') from notes$q$,'23514',null,'Manager juga harus memberikan alasan');
select pg_temp.act(5);
select throws_ok($q$select decide_incident(id,true,'  ') from notes$q$,'23514',null,'Keputusan perlu alasan');
select decide_incident(id,true,'Saksi dikonfirmasi') from notes;
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'state','verified','Pengesahan Owner');
select throws_ok($q$select decide_incident(id,false,'Ulang') from notes$q$,'42501',null,'Tidak mengubah keputusan');
reset role;
select is((select count(*) from audit_log where action in ('report_incident','decide_incident') and subject_id=pg_temp.uid(2)),2::bigint,'Dua peristiwa audit');


select pg_temp.act(2);
set local role authenticated;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),0,106.8,800)->>'error','weak_location','GPS lemah') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),-6.2,106.8,8)->>'status','recorded','GPS lemah tidak meminta selfie') from codes;
reset role;
delete from private.qr_receipts where session_id=pg_temp.uid(2);
set local role authenticated;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),0,106.8,8)->>'error','outside_radius','Posisi jauh') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),-6.2,106.8,8)->>'error','selfie_required','Lompatan memerlukan selfie') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),-6.2,106.8,8,'aGVsbG8=')->>'error','invalid_selfie','Tolak non-JPEG') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),-6.2,106.8,8,repeat('A',300000))->>'error','invalid_selfie','Tolak gambar terlalu besar') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),0,106.8,8)->>'error','outside_radius','Ulang posisi jauh') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),-6.2,106.8,8)->>'error','selfie_required','Ulang QR yang sama bukan pengukuran kedua') from codes;
reset role;
update codes set qr=(select private.sign_qr(q,clock_timestamp()) from private.qr_settings q where outlet_id=pg_temp.uid(1));
set local role authenticated;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),0,106.8,8)->>'error','outside_radius','Posisi jauh dengan QR baru') from codes;
select is(check_in(pg_temp.uid(2),qr,pg_temp.uid(9),-6.2,106.8,8)->>'error','location_rejected','Banyak indikasi ditolak') from codes;
select pg_temp.act(3);
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'risk','location_rejected','Captain diperingatkan');
select throws_ok('select view_selfie(pg_temp.uid(2))','42501',null,'Captain tidak dapat mengambil selfie');
select pg_temp.act(5);
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'risk','location_rejected','Owner diperingatkan');
reset role;
select is((select count(*) from private.qr_receipts where session_id=pg_temp.uid(2)),0::bigint,'Tidak tersimpan saat gagal');
select is((select count(*) from private.selfies where session_id=pg_temp.uid(2)),0::bigint,'Tanpa foto');
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'state','review','Penolakan baru membuka pemeriksaan sesudah pengesahan');
select is(team_status(pg_temp.uid(1),pg_temp.today())->'rows'->0->>'verifiedAt',null,'Jam pengesahan lama tidak lagi efektif');

-- New pending report for the same fixture. Replace the scheduled time via
-- the actual publish path and keep its alert for the Owner to resolve.
delete from private.incidents where id in (select id from notes);
select pg_temp.act(3);
set local role authenticated;
create temp table pending as select report_incident(pg_temp.uid(1),pg_temp.uid(2),'gps',
  now() at time zone 'Asia/Jakarta','GPS bermasalah','Saksi') id;
select pg_temp.act(4);
select set_shift_hours(pg_temp.uid(1),'','regular','[{"start":"00:00","end":"14:30"}]');
select pg_temp.act(3);
select save_schedule(pg_temp.uid(1),jsonb_build_array(jsonb_build_object(
  'person',pg_temp.uid(2),'day',pg_temp.today(),'expected',pg_temp.uid(8),'reason','Revisi jam',
  'kind','regular','sessions','[{"start":"00:00","end":"14:30","theme":"Rimbun"}]'::jsonb)));
reset role;
select pg_temp.act(4);
select publish_schedule(pg_temp.uid(1),date_trunc('week',pg_temp.today()::timestamp)::date,
  array(select id from private.schedule_days where previous_id=pg_temp.uid(8)));
select pg_temp.act(5);
set local role authenticated;
create temp table board as select team_status(pg_temp.uid(1),pg_temp.today()) result;
select is(jsonb_array_length(result->'rows'),1,'Hanya sesi pengganti masuk hitungan') from board;
select is(result->'rows'->0->>'state','missing','Bukti lama tidak mengisi jam baru') from board;
select is(result->'history'->0->>'id',pg_temp.uid(2)::text,'Sesi lama tetap terlihat') from board;
select is(result->'history'->0->>'workDate',pg_temp.today()::text,'Tanggal kerja asal') from board;
select is(result->'history'->0->>'outletId',pg_temp.uid(1)::text,'Outlet asal') from board;
select is(result->'history'->0->>'risk','location_rejected','Risiko versi lama tetap terlihat') from board;
select is(result->'history'->0->'incident'->>'id',pending.id::text,'Laporan lama tetap bisa diperiksa') from board,pending;
select is(team_status(pg_temp.uid(7),pg_temp.today())->'history','[]'::jsonb,'Tanpa riwayat lintas outlet');
select is(team_status(pg_temp.uid(1),pg_temp.today()+1)->'history','[]'::jsonb,'Tanpa riwayat lintas hari');
select throws_ok($$select decide_incident(id,true,'Saksi mengonfirmasi') from pending$$,'42501',null,'Jadwal lama tidak bisa disetujui');
select decide_incident(id,false,'Jadwal sudah diganti') from pending;
select is(team_status(pg_temp.uid(1),pg_temp.today())->'history'->0->>'state','review','Risiko jadwal lama tetap tercatat');
select * from finish();
rollback;
