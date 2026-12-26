begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir accounts.inc
create function pg_temp.uid(n int) returns uuid language sql as $$select ('10000000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.act(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(n),'session_id',pg_temp.uid(n))::text,true)::text;
$$;
create function pg_temp.rules(w int,b int) returns uuid language sql as $$
 select review_settings('Kasir','2025-01-01',80,jsonb_build_array(jsonb_build_object('name','Kualitas','weight',w)),
 jsonb_build_array(jsonb_build_object('from',0,'to',60,'percent',30),jsonb_build_object('from',b,'to',80,'percent',70)))
$$;
set local role authenticated;
select pg_temp.act(3);
select throws_ok('select pg_temp.rules(100,60)','42501',null,'Captain cannot set weights');
select throws_ok($$select review_board('2025-01-01',pg_temp.uid(6))$$,'42501',null,'Other outlet denied');
create temp table category as select sop_category('Uniform') id;
select pg_temp.act(4);
select sop_category('Uniform',21,id) from category;
select throws_ok('select pg_temp.rules(90,60)','22023',null,'Bad weights');
select throws_ok('select pg_temp.rules(100,59)','22023',null,'Overlap');
select throws_ok('select pg_temp.rules(100,61)','22023',null,'Gap');
create temp table rules as select pg_temp.rules(100,60) id;
select pg_temp.act(3);
create temp table violation as select record_review(pg_temp.uid(2),'2025-01-01','sop','Apron',id) id from category;
select record_review(pg_temp.uid(2),'2025-01-01','note','Private');
select throws_ok($$select record_review(pg_temp.uid(2),'2025-01-01','score','Invalid',id,'[null]') from rules$$,'22023',null,'Empty score');
select throws_ok($$select record_review(pg_temp.uid(2),'2025-01-01','score','Invalid',id,'[101]') from rules$$,'22023',null,'High score');
create temp table grading as select record_review(pg_temp.uid(2),'2025-01-01','score','Good',id,'[80]') id from rules;
select pg_temp.act(2);
select is(jsonb_array_length(review_board('2025-01-01')->'history'),1,'Only SOP visible');
select is(review_board('2025-01-01')#>>'{history,0,points}','21','SOP points visible');
select throws_ok($$select record_review(pg_temp.uid(2),'2025-01-01','note','self')$$,'42501',null,'Self assessment denied');
select pg_temp.act(4);
select decide_review(id,true,'OK') from grading;
select throws_ok($$select decide_review(id,false,'again') from grading$$,'42501',null,'Stale decision denied');
select is(review_board('2025-01-01',pg_temp.uid(2))#>>'{history,0,percent}','70','80 is lower bracket');
select record_review(pg_temp.uid(2),'2025-01-01','reverse','Correction',id) from violation;
select throws_ok($$select record_review(pg_temp.uid(2),'2025-01-01','reverse','Duplicate',id) from violation$$,'23505',null,'Only one reversal');
select pg_temp.act(2);
select is((review_board('2025-01-01')#>>'{history,1,result}')::numeric,80::numeric,'Approved score');
select is(review_board('2025-01-01')#>>'{history,1,percent}',null,'Percentage hidden');
select is(review_board('2025-01-01')#>>'{history,0,points}','-21','Points reversed');
select pg_temp.act(3);
select record_review(pg_temp.uid(2),'2025-03-01','recommend','Continue');
select throws_ok($$select record_review(pg_temp.uid(2),'2025-04-01','status','test',stage=>'passed',effective=>'2025-04-01')$$,'42501',null,'Captain only recommends');
select pg_temp.act(4);
select throws_ok($$select record_review(pg_temp.uid(2),'2025-03-01','status','test',stage=>'passed',effective=>'2025-03-31')$$,'22023',null,'Too early');
select record_review(pg_temp.uid(2),'2025-04-01','status','Wait',stage=>'hold',effective=>'2025-04-01');
select is(review_board('2025-10-01',pg_temp.uid(2))#>>'{history,0,stage}','hold','No automatic graduation');
select record_review(pg_temp.uid(3),'2025-04-01','score','Captain',id,'[80.1]') from rules;
select is(review_board('2025-04-01',pg_temp.uid(3))#>>'{history,0,percent}','100','Above 80 full');
select pg_temp.act(5);
select record_review(pg_temp.uid(4),'2025-04-01','score','Manager',id,'[0]') from rules;
select is((review_board('2025-04-01',pg_temp.uid(4))#>>'{history,0,result}')::numeric,0::numeric,'Owner rates Manager zero');
select pg_temp.act(4);
select throws_ok($$select record_review(pg_temp.uid(4),'2025-07-01','score','Self',id,'[100]') from rules$$,'42501',null,'Manager cannot rate self');
select throws_ok($$select review_settings('Kasir','2025-02-01',80,'[{"name":"A","weight":100}]',
 '[{"from":0,"to":80,"percent":50}]')$$,'55000',null,'Cannot replace rules used for later scores');
create temp table updated as select review_settings('Kasir','2025-05-01',80,'[{"name":"A","weight":25},{"name":"B","weight":75}]',
 '[{"from":0,"to":80,"percent":50}]') id;
select pg_temp.act(3);
select throws_ok($$select record_review(pg_temp.uid(2),'2025-05-01','score','Stale',id,'[99]') from rules$$,'22023',null,'Outdated rule rejected');
create temp table pending as select record_review(pg_temp.uid(2),'2025-05-01','score','Review',id,'[0,100]') id from updated;
select pg_temp.act(4);
select is((select (item->>'result')::numeric from pending,
  jsonb_array_elements(review_board('2025-05-01',pg_temp.uid(2))->'history') item
  where item->>'id'=pending.id::text),75::numeric,'Weighted server score');
select decide_review(id,false,'Check notes') from pending;
select pg_temp.act(2);
select is(jsonb_array_length(review_board('2025-05-01')->'history'),1,'Only tenure visible after rejection');
select pg_temp.act(3);
select lives_ok($$select record_review(pg_temp.uid(2),'2025-05-01','score','Revision',id,'[80,100]') from updated$$,'Correction allowed after rejection');
select throws_ok($$select record_review(pg_temp.uid(2),'2025-05-01','score','Duplicate',id,'[80,100]') from updated$$,'23505',null,'One pending or approved score per period');
select pg_temp.act(4);
select record_review(pg_temp.uid(2),'2025-06-01','status','Approved',stage=>'passed',effective=>'2025-06-15');
select is(review_board('2025-07-01',pg_temp.uid(2))#>>'{history,0,effective}','2025-06-15','Explicit decision retained');
select throws_ok($$select record_review(pg_temp.uid(2),'2025-07-01','status','Again',stage=>'hold',effective=>'2025-07-15')$$,'22023',null,'Cannot undo graduation implicitly');
select * from finish();
rollback;
