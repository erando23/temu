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
create function pg_temp.ask(n int,k text,span int default 1,doc text default null) returns uuid language sql as $$
 select record_request(pg_temp.uid(1),pg_temp.uid(2),day,day+span-1,k,'Laporan WA',doc,null,null) from slots where slots.n=$1
$$;
grant select on slots to authenticated;
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select pg_temp.ask(1,'leave')$$,'42501',null,'Staf tidak mencatat sendiri');
select pg_temp.act(3);
select throws_ok($$select pg_temp.ask(1,'sick',2)$$,'22023',null,'Dua hari wajib surat');
select throws_ok($$select pg_temp.ask(1,'sick',2,'data:image/jpeg;base64,YWJj')$$,'22023',null,'Tolak file palsu');
create temp table req as select pg_temp.ask(1,'sick') id;
select throws_ok($$select pg_temp.ask(1,'leave')$$,'23505',null,'Tidak boleh tumpang tindih');
select throws_ok($$select resolve_request(id,'approved','Setuju') from req$$,'42501',null,'Captain bukan pemeriksa');
select pg_temp.act(4);
select resolve_request(id,'approved','Diterima') from req;
select throws_ok($$select resolve_request(id,'approved','Ulang') from req$$,'42501',null,'Satu keputusan');
select is(team_status(pg_temp.uid(1),'2025-05-27')#>>'{rows,0,state}','excused','Tidak absen diganti izin');
select pg_temp.act(2);
select is(my_schedule('2025-05-26')#>>'{outcomes,0,exception}','Izin','Sakit sehari tanpa surat menjadi izin');
select pg_temp.act(3);
select throws_ok($$select pg_temp.ask(2,'sick')$$,'22023','sick_certificate_required','Pengajuan terpisah tetap wajib surat');
create temp table half_req as select pg_temp.ask(2,'half') id;
select resolve_request(id,'cancelled','Revisi') from half_req;
create temp table revised as select record_request(pg_temp.uid(1),pg_temp.uid(2),'2025-05-28','2025-05-28',
  'half','Koreksi',null,null,id) id from half_req;
select pg_temp.act(5);
select resolve_request(id,'approved','OK') from revised;
select is(team_status(pg_temp.uid(1),'2025-05-28')#>>'{rows,0,exception}','Izin 0,5','Izin setengah hari');
select pg_temp.act(4);
create temp table personal as select pg_temp.ask(4,'leave') id;
select throws_ok($$select resolve_request(id,'approved','Sendiri') from personal$$,'42501',null,'Penulis tidak memeriksa');
select pg_temp.act(5);
select resolve_request(id,'rejected','Tidak sesuai') from personal;
select is(jsonb_array_length(request_board()->'requests'),4,'Riwayat mencakup revisi dan pembatalan');
select pg_temp.act(3);
savepoint across_months;
select pg_temp.ask(6,'sick');
select throws_ok($$select pg_temp.ask(5,'sick')$$,'22023','sick_certificate_required','Tanggal bersebelahan lintas bulan dalam urutan terbalik');
rollback to across_months;
create temp table medical as select pg_temp.ask(5,'sick',2,'data:image/jpeg;base64,'||
 encode(decode('ffd8ff'||repeat('00',120)||'ffd9','hex'),'base64')) id;
select pg_temp.act(6);
select is(request_proof(id),null,'Surat tidak terbaca di outlet lain') from medical;
select is(jsonb_array_length(request_board()->'requests'),0,'Riwayat privat') ;
select pg_temp.act(4);
select ok(length(request_proof(id))>100,'Pemeriksa bisa melihat surat') from medical;
select resolve_request(id,'approved','Surat diterima') from medical;
select is(team_status(pg_temp.uid(1),'2025-06-01')#>>'{rows,0,exception}','Sakit dibayar','Surat berlaku hingga akhir rentang lintas bulan');
select pg_temp.act(3);
select throws_ok($$select record_request(pg_temp.uid(1),pg_temp.uid(2),'2025-05-29','2025-05-29',
 'early','Pulang',null,'2025-05-29 11:00',null)$$,'22023',null,'Pulang awal perlu bukti masuk');
create temp table clock_in as select report_incident(pg_temp.uid(1),slot,'camera',day+time '08:00','Kamera','Saksi') id from slots where n=3;
select pg_temp.act(4);
select decide_incident(id,true,'Disaksikan') from clock_in;
select pg_temp.act(3);
create temp table early as select record_request(pg_temp.uid(1),pg_temp.uid(2),'2025-05-29','2025-05-29',
 'early','Pulang',null,'2025-05-29 11:00',null) id;
select pg_temp.act(4);
select resolve_request(id,'approved','Setengah hari') from early;
select is(team_status(pg_temp.uid(1),'2025-05-29')#>>'{rows,0,exception}','Pulang awal 0,5','Pulang awal tercatat');
select is(team_status(pg_temp.uid(1),'2025-05-29')#>>'{rows,0,state}','verified','Jam masuk tetap sah');
select pg_temp.act(3);
create temp table stale as select pg_temp.ask(4,'leave') id;
reset role;
update private.schedule_days set status='replaced' where id=(select id from slots where n=4);
select throws_ok($$update private.schedule_days set status='replaced' where id=(select id from slots where n=5)$$,'P0001',null,'Izin sah dilindungi');
set local role authenticated;
select pg_temp.act(4);
select throws_ok($$select resolve_request(id,'approved','OK') from stale$$,'55000',null,'Versi jadwal lama ditolak');
select * from finish();
rollback;
