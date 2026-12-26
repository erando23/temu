begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-00000000000'||n,
   'session_id','10000000-0000-4000-8000-00000000000'||n)::text,true)::text;
$$;
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;

update auth.users set email='62811111111'||right(id::text,1)||'@temu.invalid',
 encrypted_password=extensions.crypt('Old!Password1',extensions.gen_salt('bf',6))
 where id in (pg_temp.uid(2),pg_temp.uid(4),pg_temp.uid(5));
set local role anon;
select lives_ok($$select request_password_reset('SALAH','628111111112')$$,'Identitas tidak cocok tidak diungkap');
select lives_ok($$select request_password_reset('TM-0001','628111111114')$$,'Nomor salah');
select lives_ok($$select request_password_reset('TM-0004','628111111115')$$,'Owner tidak dapat diajukan');
reset role;
select is((select count(*) from private.password_resets where employee_id in (pg_temp.uid(2),pg_temp.uid(4),pg_temp.uid(5))),0::bigint,'Tanpa permintaan palsu');
set local role anon;
select request_password_reset('tm-0001','628111111112');
select request_password_reset('TM-0001','628111111112');
select request_password_reset('TM-0003','628111111114');
reset role;
create temp table refs as select employee_id,ref from private.password_resets where employee_id in (pg_temp.uid(2),pg_temp.uid(4));
grant select on refs to authenticated;
set local role authenticated;
select pg_temp.act(3);
select throws_ok($$select decide_password_reset(ref,true) from refs$$,'42501',null,'Captain tidak memutuskan');
select pg_temp.act(4);
select is(jsonb_array_length(account_inbox()),1,'Manager hanya melihat satu pengajuan staf');
select throws_ok($$select decide_password_reset(ref,true) from refs where employee_id=pg_temp.uid(4)$$,'42501',null,'Manager dilarang reset sendiri');
select pg_temp.act(5);
select is(jsonb_array_length(account_inbox()),2,'Owner juga melihat Manager');
select decide_password_reset(ref,false) from refs where employee_id=pg_temp.uid(4);
select pg_temp.act(4);
select ok(exists(select from my_account()),'Penolakan tidak mengubah akun');
select is((select item->>'accounts' from jsonb_array_elements(manager_home()->'sites') item where item->>'id'=pg_temp.uid(1)::text),'1','Persetujuan akun muncul di beranda');
select ok(length(decide_password_reset(ref,true))>=16,'Sandi sementara terbit') from refs where employee_id=pg_temp.uid(2);
select throws_ok($$select decide_password_reset(ref,true) from refs where employee_id=pg_temp.uid(2)$$,'42501',null,'Tidak bisa diulang');
select pg_temp.act(2);
select is(registration_status(pg_temp.uid(1)),null,'Sesi lama tidak berlaku');
reset role;
select is((select password_changed from private.registration where employee_id=pg_temp.uid(2)),false,'Aktivasi wajib');
select is((select count(*) from audit_log where subject_id=pg_temp.uid(2) and action='decide_password_reset'),1::bigint,'Hanya satu keputusan dicatat');
insert into auth.sessions(id,user_id,created_at) values (pg_temp.uid(2),pg_temp.uid(2),clock_timestamp());
select throws_ok($$insert into auth.sessions(id,user_id,created_at) values(gen_random_uuid(),pg_temp.uid(2),clock_timestamp())$$,'42501',null,'Sandi sementara berlaku satu kali');
set local role authenticated;
select is((registration_status(pg_temp.uid(1))->>'password_changed')::boolean,false,'Sesi baru harus mengganti sandi');
select is((select count(*) from my_account()),0::bigint,'Tidak ada izin usaha sampai sandi diganti');
reset role;
update private.registration set temporary_session=null,temporary_until=now()-interval '1 minute' where employee_id=pg_temp.uid(2);
select throws_ok($$insert into auth.sessions(id,user_id,created_at) values(gen_random_uuid(),pg_temp.uid(2),now())$$,'42501',null,'Sandi sementara kedaluwarsa');
select request_password_reset('TM-0003','628111111114');
update private.password_resets set requested_at=now()-interval '25 hours' where employee_id=pg_temp.uid(4);
select pg_temp.act(5);
select throws_ok($$select decide_password_reset(ref,true) from private.password_resets where employee_id=pg_temp.uid(4)$$,'42501',null,'Pengajuan lama tidak berlaku');
select request_password_reset('TM-0003','628111111114');
select ok(length(decide_password_reset(ref,true))>=16,'Owner menerbitkan sandi sementara Manager') from private.password_resets where employee_id=pg_temp.uid(4);
select * from finish();
rollback;
