begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-00000000000'||n,
   'session_id','10000000-0000-4000-8000-00000000000'||n)::text,true)::text;
$$;
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;

select is(private.closing_at('2026-01-04','09:00','21:00','Asia/Makassar'),
  '2026-01-04 13:00Z'::timestamptz,'Tutup menurut zona waktu outlet');
select is(private.closing_at('2026-01-04','17:00','02:00','Asia/Jakarta'),
  '2026-01-05 02:00+07'::timestamptz,'Jam tutup dini hari jatuh pada hari berikutnya');
select is(private.closing_at('2026-01-04','09:00','24:00','Asia/Jakarta'),
  '2026-01-05 00:00+07'::timestamptz,'Tepat tengah malam');
select pg_temp.act(3);
select is(captain_home()#>>'{sites,0,weekComplete}','false','Tidak ada draf maupun jadwal bukan berarti selesai');
insert into private.schedule_days(business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,author_id,requires_approval_at)
select p.business_id,p.employee_id,p.outlet_id,p.id,date_trunc('week',now() at time zone 'Asia/Jakarta')::date+i,
 'Asia/Jakarta','off',1,'published',pg_temp.uid(3),now()
from placements p cross join generate_series(0,6) i
where p.outlet_id=pg_temp.uid(1) and p.employee_id<>pg_temp.uid(5);
select is(captain_home()#>>'{sites,0,weekComplete}','true','Seluruh tanggal termasuk libur sudah terbit');
update private.schedule_days set status='draft' where employee_id=pg_temp.uid(3) and extract(isodow from work_date)=1;
select is(captain_home()#>>'{sites,0,weekComplete}','false','Satu draf menghalangi tanda selesai');
update private.schedule_days set status='discarded' where employee_id=pg_temp.uid(3) and status='draft';
select is(captain_home()#>>'{sites,0,weekComplete}','false','Tanda selesai tidak muncul ketika ada satu tanggal kosong');
create temp table before_change as select id,attendance_close from private.schedule_days where status='published';
update outlets set closes_at='23:14' where id=pg_temp.uid(1);
select ok(not exists(select from before_change b join private.schedule_days d using(id)
 where b.attendance_close is null or b.attendance_close<>d.attendance_close),'Jam terbit tetap sama saat aturan berubah');
select * from finish();
rollback;
