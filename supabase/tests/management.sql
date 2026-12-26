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
select throws_ok($$select period_report('2025-11-01')$$,'42501',null,'No personal report');
select throws_ok($$select publish_bulletin('A','B')$$,'42501',null,'Staff cannot broadcast');
select throws_ok($$select notice_settings('{}',20)$$,'42501',null,'Staff cannot configure');
select pg_temp.act(3);
select is(jsonb_array_length(period_report('2025-11-01')->'sessions'),2,'Captain only own site');
select throws_ok($$select period_report('2025-11-01',pg_temp.uid(7))$$,'42501',null,'Other outlet blocked');
select ok(not period_report('2025-11-01') ?| array['slips','audit'],'Operational only');
select pg_temp.act(4);
select is(jsonb_array_length(period_report('2025-11-01')->'sessions'),3,'Admin all current sessions, no draft');
select ok(not period_report('2025-11-01') ?| array['slips','audit'],'No slip for Manager');
select throws_ok($$select recovery_status()$$,'42501',null,'Owner only recovery');
select throws_ok($$select set_report_time('09:00')$$,'42501',null,'Owner chooses report time');
select notice_settings(array['before','schedule'],15);
create temp table post as select publish_bulletin('Uji','Pesan',pg_temp.uid(1)) id;
select pg_temp.act(6);
select is(jsonb_array_length(inbox()->'items'),0,'Other outlet cannot read');
select throws_ok($$select read_notice('bulletin:'||(select id from post)||':1')$$,'42501',null,'Other site cannot mark read');
select pg_temp.act(3);
select read_notice('bulletin:'||id||':1') from post;
select read_notice('bulletin:'||id||':1') from post;
select ok(inbox()#>>'{items,0,read}' is not null,'Read receipt');
select pg_temp.act(4);
select is(inbox()#>>'{posts,0,seen}','1','Idempotent receipt');
select publish_bulletin('Judul','Isi',pg_temp.uid(1),id,1) from post;
select is(inbox()#>>'{posts,0,seen}','0','Revision unread');
select throws_ok($$select publish_bulletin('Judul','Lama',pg_temp.uid(1),(select id from post),1)$$,'55000',null,'Stale edit');
select pg_temp.act(3);
select throws_ok($$select read_notice('bulletin:'||(select id from post)||':1')$$,'42501',null,'Retired version');
select ok(inbox()#>>'{items,0,read}' is null and not inbox()?'posts','New version without admin metadata');
select pg_temp.act(5);
select ok(period_report('2025-11-01') ?& array['slips','audit'],'Owner audit');
select set_report_time('09:15');
select is(inbox()->>'reportTime','09:15','Owner local report time');
select ok(not (recovery_status()->>'mfa')::boolean,'No false MFA');
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(5),'session_id',pg_temp.uid(5),'aal','aal2')::text,true);
select ok((recovery_status()->>'mfa')::boolean,'MFA session claim');
select * from finish();
rollback;
