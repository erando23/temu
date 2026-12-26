begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
update placements set ends_on='2025-11-15',ends_at='2025-11-15 00:00+07' where employee_id=pg_temp.uid(2);
insert into placements(business_id,employee_id,outlet_id,starts_on)
 select business_id,id,pg_temp.uid(7),'2025-11-15' from employees where id=pg_temp.uid(2);
create temp table slots as select gen_random_uuid() id,gen_random_uuid() slot,date '2025-11-01'+n as day,n
 from unnest(array[0,1,2,15,16]) n;
insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
 status,session_ids,themes,author_id,requires_approval_at)
select t.id,p.business_id,p.employee_id,p.outlet_id,p.id,t.day,'Asia/Jakarta',case when n=2 then 'off' else 'long' end,1,
 case when n=16 then 'draft' else 'published' end,case when n=2 then '{}'::uuid[] else array[t.slot] end,
 case when n=2 then '{}'::text[] else array['Rimbun'] end,pg_temp.uid(4),now()
 from placements p cross join slots t where employee_id=pg_temp.uid(2) and p.starts_on<=t.day and (p.ends_on is null or t.day<p.ends_on);
insert into private.work_sessions
select slot,id,(day+time '08:00') at time zone 'Asia/Jakarta',(day+time '16:00') at time zone 'Asia/Jakarta','Rimbun' from slots where n<>2;
grant select on slots to authenticated;
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select work_days('2025-11-01',pg_temp.uid(2))$$,'42501',null,'Employee denied');
select pg_temp.act(3);
select throws_ok($$select work_days('2025-11-01')$$,'42501',null,'Captain denied');
select pg_temp.act(4);
create temp table req as select record_request(pg_temp.uid(7),pg_temp.uid(2),day,day,'sick','Test') id from slots where n=15;
select throws_ok($$select work_days('2025-11-01',pg_temp.uid(4))$$,'42501',null,'Manager denied even for self');
select pg_temp.act(5);
select throws_ok($$select work_days('2025-11-02')$$,'22023',null,'Period boundary');
select throws_ok($$select work_days('2025-11-01',gen_random_uuid())$$,'42501',null,'Unknown employee denied');
select is(work_days('2025-11-01',pg_temp.uid(2))#>>'{days,3,pending}','true','Pending request blocks');
select resolve_request(id,'approved','Checked') from req;
create temp table result as select work_days('2025-11-01',pg_temp.uid(2)) doc;
select is(jsonb_array_length(doc->'days'),4,'Only published days') from result;
select is(doc->>'drafts','true','Draft flagged') from result;
select is(doc#>>'{days,3,exception}','leave','No certificate is unpaid leave') from result;
select is(doc#>>'{days,3,sessions,0,status}','excused','Leave not absent') from result;
select is(doc#>>'{days,2,kind}','off','Day off') from result;
select is(doc#>>'{days,3,outletId}',pg_temp.uid(7)::text,'Second placement') from result;
select is(doc#>>'{days,0,sessions,0,status}','absent','Unconfirmed absence') from result;
select is(jsonb_array_length(work_days('2025-11-01',pg_temp.uid(4))->'days'),0,'Manager with no shifts');
select is(jsonb_array_length(doc->'missing'),26,'Transfer counted once, published off covered, draft not covered') from result;
select is(doc->>'mixedService','false','Transfers do not reset service') from result;
reset role;
update placements set starts_on='2025-11-10',starts_at='2025-11-10 00:00+07',
 ends_on='2025-11-15',ends_at='2025-11-15 00:00+07' where employee_id=pg_temp.uid(6);
set local role authenticated;
select is(jsonb_array_length(work_days('2025-11-01',pg_temp.uid(6))->'missing'),5,'Only active dates before end boundary');
select * from finish();
rollback;
