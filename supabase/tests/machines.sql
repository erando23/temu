begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc

create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
create function pg_temp.place(n int) returns uuid language sql as $$select id from public.placements where employee_id=pg_temp.uid(n)$$;
select ok(not has_function_privilege('authenticated','public.p208_machine(uuid,text)','execute'),'Pendaftaran mesin dinonaktifkan');
select ok(not has_function_privilege('service_role','public.p208_import(uuid,uuid,uuid,jsonb,jsonb,text,boolean,timestamp,timestamp,int)','execute'),'Impor dinonaktifkan');
-- Exercise the dormant mapping rules only inside this rolled-back transaction.
grant execute on function public.p208_setup(),public.p208_machine(uuid,text),public.p208_map(uuid,uuid,text,date,date),
  public.p208_end(uuid,date) to authenticated;
set local role authenticated;
select pg_temp.act(2);
select throws_ok('select p208_setup()','42501',null,'Akun karyawan tidak boleh membaca ID lokal');
select pg_temp.act(3);
select throws_ok($q$select p208_machine(pg_temp.uid(1),'Tim')$q$,'42501',null,'Captain tidak boleh membuat mesin');
select pg_temp.act(4);
select throws_ok($q$select p208_machine(gen_random_uuid(),'Tim')$q$,'42501',null,'Outlet di luar bisnis ditolak');
create temp table chosen as select p208_machine(pg_temp.uid(1),'Tim') id;
select throws_ok($q$select p208_map(id,pg_temp.place(6),'007','2025-02-01') from chosen$q$,'22023',null,'Penempatan beda outlet ditolak');
select throws_ok($q$select p208_map(id,pg_temp.place(2),'007','2024-02-01') from chosen$q$,'22023',null,'Tanggal sebelum penempatan ditolak');
select throws_ok($q$select p208_map(id,pg_temp.place(2),'007','2025-02-01','2025-02-01') from chosen$q$,'23514',null,'Interval kosong ditolak');
create temp table old_link as select p208_map(id,pg_temp.place(2),'007','2025-02-01') id from chosen;
select throws_ok($q$select p208_map(id,pg_temp.place(3),'007','2025-03-01') from chosen$q$,'23P01',null,'ID lokal tidak boleh tumpang tindih');
select p208_end(id,'2025-03-01') from old_link;
select p208_map(id,pg_temp.place(3),'007','2025-03-01') from chosen;
select pg_temp.act(5);
select is(jsonb_array_length(p208_setup()->'mappings'),2,'Dua penempatan berbeda saat ID lokal dipakai ulang');
select is((p208_setup()->'mappings'->0->>'endsAt')::timestamptz,'2025-02-28 17:00:00Z'::timestamptz,'Batas eksklusif tengah malam Jakarta');
reset role;
update placements set ends_at='2025-04-01 00:00:00+08',ends_on='2025-04-01' where employee_id=pg_temp.uid(3);
set local role authenticated;
select is((p208_setup()->'mappings'->1->>'endsAt')::timestamptz,'2025-03-31 16:00:00Z'::timestamptz,'Pemindahan ke WITA memotong pemetaan secara langsung');
select is((select count(*)::int from public.audit_log where action like 'p208_%'),4,'Mesin dan perubahan pemetaan diaudit');
select lives_ok($q$select p208_map(id,pg_temp.place(2),'007','2025-04-01') from chosen$q$,'ID bebas saat penempatan pemegang sebelumnya berakhir');
create temp table timed as select p208_map(id,pg_temp.place(2),'008','2025-06-01','2026-01-01') id from chosen;
select lives_ok($q$select p208_end(id,'2025-07-01') from timed$q$,'Pemetaan berakhir terjadwal bisa dipersingkat');
select throws_ok($q$select p208_end(id,'2025-08-01') from timed$q$,'22023',null,'Tidak memperpanjang riwayat');
select throws_ok($q$select p208_map(id,pg_temp.place(4),'008','2025-06-30') from chosen$q$,'23P01',null,'Interval aktif tetap dilindungi');
select lives_ok($q$select p208_map(id,pg_temp.place(4),'008','2025-07-01') from chosen$q$,'ID dilepas pada batas baru');
select lives_ok($q$select p208_end(id,'2025-06-01') from timed$q$,'Batalkan dengan akhir sama dengan awal');
select is((select count(*)::int from audit_log a join timed t on a.details->>'mapping'=t.id::text where action='p208_end'),2,'Pemendekan dan pembatalan diaudit');

-- T02 transfers at midnight in the source zone, which is 01:00 in Makassar.
create temp table transfer_day as select (now() at time zone 'Asia/Jakarta')::date+2 d;
select change_employment(pg_temp.uid(2),'transfer',d,pg_temp.uid(8)) from transfer_day;
select change_employment(pg_temp.uid(6),'transfer',d,pg_temp.uid(8)) from transfer_day;
create temp table wita as select p208_machine(pg_temp.uid(8),'Tim WITA') id;
create temp table moving as select employee_id,id from placements where outlet_id=pg_temp.uid(8);
select lives_ok($q$select p208_map(w.id,p.id,'009',d,d+10) from wita w,moving p,transfer_day where p.employee_id=pg_temp.uid(2)$q$,'Pemetaan dimulai hari perpindahan WIB ke WITA');
select is((select (link->>'startsAt')::timestamptz from jsonb_array_elements(p208_setup()->'mappings') link where link->>'localId'='009'),
  (select (d+time '01:00') at time zone 'Asia/Makassar' from transfer_day),'Awal efektif pukul 01.00, bukan 00.00');
select change_employment(pg_temp.uid(2),'resign',(now() at time zone 'Asia/Jakarta')::date);
select lives_ok($q$select p208_map(w.id,p.id,'009',d) from wita w,moving p,transfer_day where p.employee_id=pg_temp.uid(6)$q$,'ID langsung bebas pada hari pertama bila transfer batal');
select is((select count(*)::int from jsonb_array_elements(p208_setup()->'mappings') link where link->>'localId'='009'),2,'Pembatalan tidak menghilangkan riwayat');
select * from finish();
rollback;
