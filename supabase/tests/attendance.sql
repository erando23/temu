begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc

create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
set local role authenticated;
select pg_temp.act(2);
select register_device(pg_temp.uid(9));
select throws_ok('select configure_qr(pg_temp.uid(1),-6.2,106.8,80,30,true)','42501',null,'Karyawan tidak menerbitkan akses layar');
select pg_temp.act(4);
select throws_ok('select configure_qr(pg_temp.uid(1),-6.2,106.8,80,0,true)','23514',null,'Masa berlaku harus dibatasi');
create temp table screens as select configure_qr(pg_temp.uid(1),-6.2,106.8,80,30,true) screen,
  configure_qr(pg_temp.uid(7),-6.2,106.8,80,30,true) other;
select throws_ok('select issue_qr((select screen from screens))','42501',null,'Penerbit hanya untuk layanan layar');
select throws_ok('select * from private.qr_settings','42501',null,'Kunci tidak terbaca');
select throws_ok('select * from private.qr_receipts','42501',null,'Bukti tidak terbaca langsung');
reset role;

insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select pg_temp.uid(8),business_id,employee_id,outlet_id,id,(now() at time zone 'Asia/Jakarta')::date,'Asia/Jakarta','split',2,
 'published',array[pg_temp.uid(2),pg_temp.uid(3)],array['Rimbun','Senja'],pg_temp.uid(4),now() from placements where employee_id=pg_temp.uid(2);
insert into private.work_sessions values
  (pg_temp.uid(2),pg_temp.uid(8),now()-interval '1 hour',now()+interval '5 minutes','Rimbun'),
  (pg_temp.uid(3),pg_temp.uid(8),now()+interval '10 minutes',now()+interval '4 hours','Senja');

select is(issue_qr('keliru'),null::jsonb,'Akses layar salah');
create temp table codes as select issue_qr(screen)->>'qr' qr,issue_qr(other)->>'qr' wrong from screens;
grant select on codes to authenticated;
create function pg_temp.send(token text,slot int default 2,device int default 9,lat float default -6.2,acc float default 8)
 returns jsonb language sql as $$select check_in(pg_temp.uid(slot),token,pg_temp.uid(device),lat,106.8,acc)$$;
select pg_temp.act(2);
set local role authenticated;
select is(pg_temp.send(qr,2,6)->>'error','device','Perangkat lain ditolak') from codes;
select is(pg_temp.send(qr,3)->>'error','session','Dahulukan sesi yang berlangsung') from codes;
select is(pg_temp.send(qr||'1')->>'error','invalid_qr','Tanda tangan rusak') from codes;
select is(pg_temp.send(wrong)->>'error','wrong_outlet','Outlet lain') from codes;
select is(pg_temp.send(qr,2,9,null)->>'error','invalid_location','Tanpa posisi') from codes;
select is(pg_temp.send(qr,2,9,-6.2,500)->>'error','weak_location','Sinyal lemah') from codes;
select is(pg_temp.send(qr,2,9,-6.203)->>'error','outside_radius','Di luar radius') from codes;
reset role;
select is((select count(*)::int from private.qr_receipts where employee_id=pg_temp.uid(2)),0,'Semua penolakan tanpa absen');
select is((select count(*)::int from private.qr_issues where reason='weak_location' and employee_id=pg_temp.uid(2)),1,'GPS lemah terpisah');
select pg_temp.act(4);
create temp table rotated as select configure_qr(pg_temp.uid(1),-6.2,106.8,80,30,true) screen;
select is(issue_qr(screen),null::jsonb,'Akses lama dicabut') from screens;
select pg_temp.act(2);
select is(pg_temp.send(qr)->>'error','invalid_qr','Rotasi mencabut QR aktif') from codes;
update codes set qr=(select issue_qr(screen)->>'qr' from rotated);
-- Server signs a historical instant to exercise expiry without sleeping.
select is(pg_temp.send(private.sign_qr(q,clock_timestamp()-interval '40 seconds'))->>'error','expired_qr','QR kedaluwarsa')
  from private.qr_settings q where outlet_id=pg_temp.uid(1);
update auth.sessions set created_at=clock_timestamp() where user_id=pg_temp.uid(2);
select is(pg_temp.send(qr)->>'error','fresh_qr','Setelah login ulang perlu QR baru') from codes;
update codes set qr=(select issue_qr(screen)->>'qr' from rotated);
set local role authenticated;
select ok(exists(select from jsonb_array_elements(inbox()->'items') m where m->>'kind'='missing'),'Belum absen pada sesi aktif');
select ok(exists(select from jsonb_array_elements(inbox()->'items') m where m->>'kind'='split'),'Pengingat Split sesi kedua terpisah');
create temp table first_proof as select pg_temp.send(qr) proof from codes;
select ok(not exists(select from jsonb_array_elements(inbox()->'items') m where m->>'kind'='missing'),'Pengingat berhenti setelah QR');
select ok(exists(select from jsonb_array_elements(inbox()->'items') m where m->>'kind'='split'),'Sesi berikutnya tetap diingatkan');
select is(proof->>'status','recorded','Bukti QR masuk tercatat') from first_proof;
select is((select o->>'state' from jsonb_array_elements(my_schedule(current_date)->'outcomes') o
  where o->>'sessionId'=proof->>'sessionId'),'verified','QR sah langsung memverifikasi kehadiran') from first_proof;
select is((select (o->>'at')::timestamptz from jsonb_array_elements(my_schedule(current_date)->'outcomes') o
  where o->>'sessionId'=proof->>'sessionId'),(proof->>'receivedAt')::timestamptz,'Gunakan jam server dari bukti QR') from first_proof;
select is(pg_temp.send('lama'),proof,'Ulang tetap memberi respons pertama') from first_proof;
select is(my_schedule(current_date)->'receipts'->0,proof,'Bukti pertama dimuat ulang') from first_proof;
select pg_temp.act(4);
select is(my_schedule(current_date)->'receipts','[]'::jsonb,'Tidak membaca bukti orang lain');
reset role;
select pg_temp.act(2);
select is((select version from private.qr_receipts where employee_id=pg_temp.uid(2)),2,'Versi asli disimpan');
select pg_temp.act(4);
select set_open_minutes(pg_temp.uid(1),0);
select pg_temp.act(2);
update private.work_sessions set ends_at=now()-interval '1 second' where id=pg_temp.uid(2);
select isnt(pg_temp.send(qr,3)->>'id',proof->>'id','Bukti sesi sore berbeda') from codes,first_proof;
select is((select count(*)::int from private.qr_receipts where employee_id=pg_temp.uid(2)),2,'Split punya dua bukti');
delete from auth.sessions where user_id=pg_temp.uid(2);
select is(pg_temp.send(qr)->>'error','login','Login dicabut saat kamera terbuka') from codes;
select * from finish();
rollback;
