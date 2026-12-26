begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc

create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;

select pg_temp.act(5);
create temp table codes as select issue_qr(configure_qr(pg_temp.uid(7),-7,107,60,120,true))->>'qr' qr;
grant select on codes to authenticated;
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select employee_id,business_id,employee_id,outlet_id,id,(now() at time zone 'Asia/Jakarta')::date,'Asia/Jakarta','regular',1,
 'published',array[employee_id],array['Rimbun'],pg_temp.uid(4),now() from placements where employee_id in (pg_temp.uid(2),pg_temp.uid(4));
insert into private.work_sessions(id,original_day_id,starts_at,ends_at,theme)
select id,id,now()-interval '15 minutes',now()+interval '1 hour','Rimbun'
from private.schedule_days where id in (pg_temp.uid(2),pg_temp.uid(4));
create function pg_temp.scan(n integer,latitude float default -7) returns jsonb language sql as $$
  select public.check_in(pg_temp.uid(n),qr,pg_temp.uid(n+4),latitude,107,8) from codes
$$;
update private.schedule_days set attendance_close=now()-interval '1 minute' where id=pg_temp.uid(4);
select is((select state from private.session_results where id=pg_temp.uid(4)),'missing','Jam tutup tidak memotong sesi yang berjalan');
set local role authenticated;
select pg_temp.act(4);
select register_device(pg_temp.uid(8));
select is(pg_temp.scan(4,-7.002)->>'error','outside_radius','GPS mengikuti outlet QR');
select is(pg_temp.scan(4)->>'outlet','Mawar','Manager dapat masuk di cabang lain');
select is(pg_temp.scan(4)->>'id',pg_temp.scan(4)->>'id','Bukti tetap unik');
select pg_temp.act(2);
select register_device(pg_temp.uid(6));
select is(pg_temp.scan(2)->>'error','wrong_outlet','Staf biasa tetap terikat penempatan');
reset role;
update employees set role='purchasing' where id=pg_temp.uid(2);
set local role authenticated;
select is(pg_temp.scan(2)->>'outlet','Mawar','Purchasing dapat masuk di cabang lain');
select throws_ok('select manager_home()','42501',null,'Purchasing tidak bisa membuka ringkasan pengelola');
select throws_ok('select team_status(pg_temp.uid(1),current_date)','42501',null,'Purchasing tidak bisa melihat absensi tim');
select pg_temp.act(5);
select is(can_attend(pg_temp.uid(8)),false,'Owner bebas absen');
reset role;
select is((select count(*) from private.qr_receipts where session_id in (pg_temp.uid(2),pg_temp.uid(4))),2::bigint,'Dua sesi menghasilkan dua bukti');
select * from finish();
rollback;
