begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-00000000000'||n,
   'session_id','10000000-0000-4000-8000-00000000000'||n)::text,true)::text;
$$;
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;

select pg_temp.act(5);
select set_shift_windows(pg_temp.uid(1),30,5,'{"split":0,"night":60}');
select throws_ok($$select set_shift_windows(pg_temp.uid(1),15,0,'{"morning":1441}')$$,'22023',null,'Invalid minutes roll back');
create temp table slots as select n,gen_random_uuid() id,gen_random_uuid() am,gen_random_uuid() pm,date '2025-05-10'+n as day
 from generate_series(1,4) n;
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select t.id,p.business_id,p.employee_id,p.outlet_id,p.id,t.day,'Asia/Jakarta',case when n<=2 then 'split' else 'regular' end,1,
 'published',case when n<=2 then array[am,pm] else array[am] end,
 case when n<=2 then array['Rimbun','Senja'] when n=3 then array['Senja'] else array['Rimbun'] end,pg_temp.uid(3),now()
 from placements p cross join slots t where employee_id=pg_temp.uid(2);
insert into private.work_sessions
select am,id,(day+time '08:00') at time zone 'Asia/Jakarta',(day+time '12:00') at time zone 'Asia/Jakarta',
 case when n=3 then 'Senja' else 'Rimbun' end from slots;
insert into private.work_sessions
select pm,id,(day+time '15:00') at time zone 'Asia/Jakarta',(day+time '20:00') at time zone 'Asia/Jakarta','Senja' from slots where n<=2;
select set_shift_windows(pg_temp.uid(1),10,0,'{}');
select is((select array_agg(open_minutes order by starts_at) from private.work_sessions where original_day_id in (select id from slots)),
 array[0,0,0,0,60,30],'Frozen windows including zero and outlet fallback');
grant select on slots to authenticated;
set local role authenticated;
select pg_temp.act(3);
create temp table proof as select report_incident(pg_temp.uid(1),am,'camera',day+time '08:00','Kamera','Saksi') id from slots where n=1;
select pg_temp.act(4);
select decide_incident(id,true,'Disaksikan') from proof;
create temp table initial as select x->'resolution' r from jsonb_array_elements(attendance_month('2025-05-01',pg_temp.uid(1))->'sessions') x;
select is((select count(*) from initial where r->>'outcome'='half'),1::bigint,'One missing session');
create function pg_temp.close_day(i int) returns void language sql as $$
 select finalize_attendance(pg_temp.uid(1),s.id,r->>'revision','Checked') from slots s join initial on r->>'dayId'=s.id::text where n=i limit 1
$$;
select pg_temp.act(3);
select throws_ok('select pg_temp.close_day(1)','42501',null,'Captain cannot finalize');
select throws_ok($$select set_shift_windows(pg_temp.uid(1),5,0,'{}')$$,'42501',null,'Captain cannot change windows');
select pg_temp.act(4);
select throws_ok($$select finalize_attendance(pg_temp.uid(1),id,'old','Checked') from slots where n=1$$,
 '55000',null,'Outdated evidence rejected');
select throws_ok($$select finalize_attendance(pg_temp.uid(1),id,'old','  ') from slots where n=1$$,
 '22023',null,'Decision needs a reason');
select pg_temp.close_day(1);
select pg_temp.close_day(2);
select throws_ok('select pg_temp.close_day(2)','55000',null,'No double decision');
select is(team_status(pg_temp.uid(1),'2025-05-11')#>>'{rows,1,state}','half','Team sees half');
select ok(exists(select from jsonb_array_elements(period_report('2025-05-01')->'sessions') s
 where s->>'day'='2025-05-11' and s->>'status'='Split final 0,5'),'Report includes final half');
select pg_temp.act(2);
select is(my_schedule('2025-05-12')#>>'{outcomes,2,state}','alfa','Schedule shows Alfa');
select is(attendance_month('2025-05-01')#>>'{sessions,1,resolution,final}','true','Personal half visible');
select is(attendance_month('2025-05-01')#>>'{sessions,2,resolution,outcome}','alfa','Both missing count as Alfa');
select contest_absence(am,'Review again',false) from slots where n=2;
select is(attendance_month('2025-05-01')#>>'{sessions,2,resolution,final}','false','Appeal reopens day');
select is(my_schedule('2025-05-12')#>>'{outcomes,2,state}','absent','Appeal also reopens schedule');
select pg_temp.act(3);
create temp table req as select record_request(pg_temp.uid(1),pg_temp.uid(2),day,day,'leave','WA',null,null,null) id from slots where n=3;
select pg_temp.act(4);
select throws_ok('select pg_temp.close_day(3)','55000',null,'Pending leave blocks decision');
select resolve_request(id,'approved','Approved') from req;
select throws_ok('select pg_temp.close_day(3)','55000',null,'Approved leave blocks decision');
select pg_temp.act(3);
create temp table rejected as select report_incident(pg_temp.uid(1),am,'camera',day+time '08:00','Kamera','Saksi') id from slots where n=4;
select pg_temp.act(4);
select throws_ok('select pg_temp.close_day(4)','55000',null,'Open incident blocks decision');
select decide_incident(id,false,'No evidence') from rejected;
select throws_ok('select pg_temp.close_day(4)','55000',null,'Rejected incident requires a fresh review');
select finalize_attendance(pg_temp.uid(1),id,attendance_month('2025-05-01',pg_temp.uid(1))#>>'{sessions,5,resolution,revision}','Checked')
 from slots where n=4;
select is(team_status(pg_temp.uid(1),'2025-05-14')#>>'{rows,0,state}','alfa','Reviewed rejection closes as Alfa');
select * from finish();
rollback;
