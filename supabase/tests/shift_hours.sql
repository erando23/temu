begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true);
$$;
create function pg_temp.work(who int, d text, slots jsonb) returns jsonb language sql as $$
 select jsonb_build_array(jsonb_build_object('person',pg_temp.uid(who),'day',d,'kind','regular','sessions',slots))
$$;
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select create_outlet('Baru','Asia/Jakarta','07:00','21:00')$$,'42501',null,'Karyawan tidak membuat outlet');
select pg_temp.act(3);
select throws_ok($$select create_outlet('Baru','Asia/Jakarta','07:00','21:00')$$,'42501',null,'Captain tidak membuat outlet');
select pg_temp.act(4);
select throws_ok($$select create_outlet('Baru','Asia/Jakarta','07:00','21:00')$$,'42501',null,'Admin tidak membuat outlet');
select throws_ok($$select save_schedule(pg_temp.uid(1),jsonb_build_array(jsonb_build_object('person',pg_temp.uid(2),'day','2032-03-07','kind','regular','choice','regular','sessions','[{"start":"09:00","end":"11:00","theme":"Rimbun"}]'::jsonb)))$$,'P0001',null,'Admin tidak menyimpan pilihan dengan jam yang tidak tersedia');
select pg_temp.act(5);
select create_outlet(' Baru ','Asia/Makassar','07:00','21:00');
select is(team_schedule((select id from public.outlets where name='Baru'),'2032-03-01')->'templates','[]'::jsonb,'Outlet baru milik Owner tanpa jam shift');
select throws_ok($$select create_outlet('baru','Asia/Jakarta','07:00','21:00')$$,'P0001',null,'Nama outlet tidak boleh sama');
select pg_temp.act(3);
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.work(2,'2032-03-01','[{"start":"09:00","end":"12:00","theme":"Rimbun"}]'))$$,
 'P0001',null,'Tanpa aturan Captain tidak bebas memasukkan jam');
select throws_ok($$select set_shift_hours(pg_temp.uid(1),'','regular','[]')$$,'42501',null,'Captain tidak dapat mengubah jam');
select throws_ok($$select schedule_inbox()$$,'42501',null,'Captain tidak membuka persetujuan');
select pg_temp.act(4);
select throws_ok($$select set_shift_hours(pg_temp.uid(1),'','regular','[{"start":"24:00","end":"24:10"}]')$$,'P0001',null,'24.00 hanya untuk akhir hari');
select throws_ok($$select set_shift_hours(pg_temp.uid(1),'','split','[{"start":"08:00","end":"13:00"},{"start":"12:30","end":"20:00"}]')$$,'P0001',null,'Tidak menerima Split tumpang tindih');
select lives_ok($$select set_shift_hours(pg_temp.uid(1),'','night','[{"start":"16:00","end":"24:00"}]')$$,'Malam sampai 24.00');
select lives_ok($$select set_shift_hours(pg_temp.uid(1),'Kasir','night','[{"start":"17:00","end":"24:00"}]')$$,'Jam khusus Kasir');
select lives_ok($$select set_shift_hours(pg_temp.uid(7),'','night','[{"start":"19:00","end":"23:00"}]')$$,'Outlet lain');
select pg_temp.act(5);
select throws_ok($$select save_schedule(pg_temp.uid(1),
 jsonb_set(pg_temp.work(2,'2032-03-07','[{"start":"16:00","end":"24:00","theme":"Senja"}]'),'{0,choice}','"night"'))$$,
 'P0001','Jam shift berubah atau belum diatur. Muat ulang dan pilih shift kembali.','Jam outlet lama tidak melewati acuan jabatan untuk Owner');
select is(team_schedule(pg_temp.uid(1),'2032-03-01')->'days','[]'::jsonb,'Draf dengan jam usang tidak tersimpan');
select pg_temp.act(3);
select throws_ok($$select save_schedule(pg_temp.uid(1),pg_temp.work(2,'2032-03-01','[{"start":"16:00","end":"24:00","theme":"Senja"}]'))$$,
 'P0001',null,'Tidak melewati jam jabatan melalui RPC');
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.work(2,'2032-03-01','[{"start":"17:00","end":"24:00","theme":"Senja"}]'))$$,'Jam jabatan berlaku');
select lives_ok($$select publish_schedule(pg_temp.uid(1),'2032-03-01',array[(team_schedule(pg_temp.uid(1),'2032-03-01')#>>'{days,0,id}')::uuid])$$,'Terbit sesuai aturan');
select lives_ok($$select save_schedule(pg_temp.uid(1),pg_temp.work(3,'2032-03-02','[{"start":"16:00","end":"24:00","theme":"Senja"}]'))$$,'Captain memakai acuan outlet');
select pg_temp.act(4);
select is(jsonb_array_length(schedule_inbox()),1,'Antrean lintas pekan hanya untuk draf yang perlu persetujuan');
reset role;
update public.outlets set time_zone='Asia/Makassar' where id=pg_temp.uid(1);
set local role authenticated;
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2032-03-01',array[(schedule_inbox()#>>'{0,id}')::uuid])$$,'P0001',null,'Zona berubah setelah pengajuan');
reset role;
update public.outlets set time_zone='Asia/Jakarta' where id=pg_temp.uid(1);
set local role authenticated;
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2032-03-01',array[(schedule_inbox()#>>'{0,id}')::uuid],false)$$,'42501',null,'Admin tidak bisa menolak tanpa alasan lewat pembatalan');
select set_shift_hours(pg_temp.uid(1),'','night','[{"start":"16:30","end":"24:00"}]');
select throws_ok($$select publish_schedule(pg_temp.uid(1),'2032-03-01',array[(schedule_inbox()#>>'{0,id}')::uuid])$$,'P0001',null,'Perubahan jam sebelum persetujuan memerlukan draf baru');
select lives_ok($$select reject_schedule(pg_temp.uid(1),(schedule_inbox()#>>'{0,id}')::uuid,'Jam sudah berubah')$$,'Tolak dengan alasan');
select is(schedule_inbox(),'[]'::jsonb,'Tidak ada draf setelah penolakan');
select is(schedule_decisions()#>>'{0,note}','Jam sudah berubah','Alasan muncul di riwayat keputusan');
select pg_temp.act(3);
select throws_ok($$select schedule_decisions()$$,'42501',null,'Riwayat khusus pemeriksa');
select is(team_schedule(pg_temp.uid(1),'2032-03-01')#>>'{declined,0,note}','Jam sudah berubah','Captain menerima alasan');
select pg_temp.act(2);
select is((my_schedule('2032-03-01')#>>'{days,0,sessions,0,end}')::timestamptz,'2032-03-02 00:00+07'::timestamptz,'Jam terbit tetap hingga tengah malam');
select throws_ok($$select schedule_inbox()$$,'42501',null,'Karyawan tidak mendapat antrean');
reset role;
update private.registration set device_request=gen_random_uuid() where employee_id=pg_temp.uid(4);
set local role authenticated;
select pg_temp.act(3);
select throws_ok($$select account_inbox()$$,'42501',null,'Captain tidak membuka permintaan akun');
select pg_temp.act(4);
select is(account_inbox(),'[]'::jsonb,'Admin tidak mendapat pengajuan perangkat sendiri');
select pg_temp.act(5);
select is(account_inbox()#>>'{0,person}',pg_temp.uid(4)::text,'Owner bisa melihat pengajuan Admin');
select * from finish();
rollback;
