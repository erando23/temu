-- All writes go through scoped RPCs. Corrections append a new record.
create table private.review_rules(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses,
 job text not null, effective date not null,
 minimum int not null check(minimum between 0 and 100),
 indicators jsonb not null, bands jsonb not null,
 author uuid not null references public.employees,
 created timestamptz not null default clock_timestamp(),
 unique(business_id,job,effective)
);
create table private.sop_types(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses,
 site uuid not null references public.outlets,
 label text not null check(length(trim(label)) between 1 and 100),
 author uuid not null references public.employees,
 points int check(points between 1 and 100),
 reviewer uuid references public.employees,
 rejected boolean not null default false
);
create unique index active_sop_label on private.sop_types(business_id,lower(label)) where not rejected;
create table private.reviews(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses,
 site uuid not null references public.outlets,
 person uuid not null references public.employees,
 joined date not null,
 period date not null,
 author uuid not null references public.employees check(author<>person),
 kind text not null check(kind in ('sop','reverse','note','score','recommend','status')),
 note text not null check(length(trim(note)) between 1 and 500),
 recorded timestamptz not null default clock_timestamp(),
 rule_id uuid references private.review_rules,
 category uuid references private.sop_types,
 reversal uuid unique references private.reviews,
 points int,
 marks jsonb, result numeric, percent numeric,
 effective date, stage text,
 reviewer uuid references public.employees check(reviewer<>person),
 approved boolean, decision text, decided timestamptz
);
create unique index one_monthly_score on private.reviews(person,joined,period)
 where kind='score' and approved is distinct from false;
create index review_history on private.reviews(person,joined,period);
alter table private.review_rules enable row level security;
alter table private.sop_types enable row level security;
alter table private.reviews enable row level security;
revoke all on private.review_rules,private.sop_types,private.reviews from public,anon,authenticated;

create function public.review_settings(job_name text,starts date,minimum int,indicators jsonb,bands jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
 item jsonb; boundary numeric:=0; total int:=0; ref uuid;
begin
 if starts is null or extract(day from starts)<>1 or minimum is null or minimum not between 0 and 100
   or jsonb_typeof(indicators) is distinct from 'array' or jsonb_typeof(bands) is distinct from 'array'
   or not exists(select from public.employees where business_id=actor.business_id and position=job_name
     and role<>'owner' and (actor.role='owner' or role<>'admin'))
 then raise invalid_parameter_value; end if;
 if jsonb_array_length(indicators) not between 1 and 20 or jsonb_array_length(bands) not between 1 and 80
   or (select count(distinct lower(trim(value->>'name'))) from jsonb_array_elements(indicators))<>jsonb_array_length(indicators)
 then raise invalid_parameter_value; end if;
 for item in select value from jsonb_array_elements(indicators) loop
   if jsonb_typeof(item->'name') is distinct from 'string' or length(trim(item->>'name')) not between 1 and 80
     or jsonb_typeof(item->'weight') is distinct from 'number' or item->>'weight' !~ '^[0-9]{1,3}$'
   then raise invalid_parameter_value; end if;
   total:=total+(item->>'weight')::int;
 end loop;
 if total<>100 then raise invalid_parameter_value; end if;
 for item in select value from jsonb_array_elements(bands) loop
   if jsonb_typeof(item->'from') is distinct from 'number' or jsonb_typeof(item->'to') is distinct from 'number'
     or jsonb_typeof(item->'percent') is distinct from 'number' or (item->>'from')::numeric<>boundary
     or (item->>'to')::numeric<=boundary or (item->>'percent')::numeric not between 0 and 100
   then raise invalid_parameter_value; end if;
   boundary:=(item->>'to')::numeric;
 end loop;
 if boundary<>80 then raise invalid_parameter_value; end if;
 if exists(select from private.reviews r join private.review_rules v on v.id=r.rule_id
   where r.business_id=actor.business_id and v.job=job_name and r.period>=starts
   and v.effective<starts and r.approved is distinct from false)
 then raise sqlstate '55000'; end if;
 insert into private.review_rules(business_id,job,effective,minimum,indicators,bands,author)
 values(actor.business_id,job_name,starts,minimum,indicators,bands,actor.id) returning id into ref;
 return ref;
end $$;

create function public.sop_category(label text,points int default null,proposal uuid default null,reject boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare me record; ref uuid;
begin
 select * into me from public.my_account();
 if not found or me.role not in ('captain','admin','owner') or
    (me.role='captain' and (proposal is not null or points is not null or reject))
 then raise insufficient_privilege; end if;
 if reject is null or (reject and proposal is null) or (not reject and me.role<>'captain' and points is null)
 then raise invalid_parameter_value; end if;
 if proposal is null then
   insert into private.sop_types(business_id,site,label,author,points,reviewer)
   values(me.business_id,me.outlet_id,trim(label),me.id,points,case when points is not null then me.id end) returning id into ref;
 else
   update private.sop_types t set reviewer=me.id,rejected=reject,points=case when not reject then sop_category.points end
   where t.id=proposal and t.business_id=me.business_id and t.author<>me.id and t.reviewer is null returning id into ref;
   if not found then raise insufficient_privilege; end if;
 end if;
 return ref;
end $$;

create function private.review_people() returns setof private.active_staff
language sql stable set search_path='' as $$
 select e.* from public.my_account() m join private.active_staff e on e.business_id=m.business_id
 where e.role<>'owner' and (e.id=m.id or m.role='owner' or (m.role='admin' and e.role<>'admin')
    or (m.role='captain' and e.outlet_id=m.outlet_id and e.role='employee' and lower(trim(e.outlet))<>'dapur produksi'))
$$;
revoke all on function private.review_people() from public,anon,authenticated;

create function public.record_review(person_id uuid,month_start date,action text,note text,
 ref uuid default null,marks jsonb default null,stage text default null,effective date default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare me record; target private.active_staff; rules private.review_rules; original private.reviews;
 pts int; weighted numeric; rate numeric; new_id uuid; today date; direct boolean:=false;
begin
 select * into me from public.my_account();
 if not found or me.id=person_id or me.role not in ('captain','admin','owner') then raise insufficient_privilege; end if;
 perform from public.employees where id=person_id and business_id=me.business_id for update;
 select * into target from private.review_people() where id=person_id;
 if not found then raise insufficient_privilege; end if;
 today:=(statement_timestamp() at time zone target.time_zone)::date;
 if month_start is null or extract(day from month_start)<>1 or month_start>today
    or month_start<date_trunc('month',target.service_from)::date or nullif(trim(note),'') is null
    or length(trim(note))>500 then raise invalid_parameter_value; end if;
 if me.role='captain' and (select count(distinct p.employee_id) from public.placements p where p.employee_id in (target.id,me.id)
   and p.outlet_id=me.outlet_id and p.starts_on<month_start+interval '1 month' and (p.ends_on is null or p.ends_on>month_start))<>2
 then raise insufficient_privilege; end if;
 if action='sop' then
   select t.points into pts from private.sop_types t where id=ref and business_id=me.business_id and points is not null;
   if not found then raise invalid_parameter_value; end if;
 elsif action='reverse' then
   if me.role='captain' then raise insufficient_privilege; end if;
   select * into original from private.reviews r where r.id=ref and r.person=person_id and r.joined=target.service_from
      and r.period=month_start and r.kind='sop';
   if not found then raise invalid_parameter_value; end if;
   pts:=-original.points;
 elsif action='score' then
   select * into rules from private.review_rules where business_id=me.business_id and job=target.position
     and private.review_rules.effective<=month_start order by private.review_rules.effective desc limit 1;
   if rules.id is null or rules.id is distinct from ref or jsonb_typeof(marks) is distinct from 'array'
   then raise invalid_parameter_value; end if;
   if jsonb_array_length(marks)<>jsonb_array_length(rules.indicators) or exists(
     select from jsonb_array_elements(marks) where jsonb_typeof(value)<>'number' or (value::text)::numeric not between 0 and 100
       or round((value::text)::numeric,2)<>(value::text)::numeric
   ) then raise invalid_parameter_value; end if;
   select sum((v.value::text)::numeric*(i.value->>'weight')::numeric)/100 into weighted
     from jsonb_array_elements(marks) with ordinality v join jsonb_array_elements(rules.indicators) with ordinality i using(ordinality);
   select case when weighted>80 then 100 else (select (value->>'percent')::numeric from jsonb_array_elements(rules.bands)
     where (value->>'to')::numeric>=weighted order by (value->>'to')::numeric limit 1) end into rate;
   direct:=me.role='owner' or (me.role='admin' and target.role='captain');
 elsif action='status' then
   if me.role='captain' then raise insufficient_privilege; end if;
   if stage is null or stage not in ('intern','probation','hold','passed') or effective is null
     or effective<target.service_from or effective>today or date_trunc('month',effective)::date<>month_start
     or (stage in ('hold','passed') and effective<target.service_from+interval '3 months')
     or exists(select from private.reviews r where r.person=person_id and r.joined=target.service_from
       and r.kind='status' and (r.effective>record_review.effective or r.stage='passed'))
   then raise invalid_parameter_value; end if;
 elsif action is null or action not in ('note','recommend') then raise invalid_parameter_value;
 end if;
 insert into private.reviews(business_id,site,person,joined,period,author,kind,note,rule_id,category,reversal,points,
   marks,result,percent,effective,stage,reviewer,approved,decided)
 values(me.business_id,target.outlet_id,person_id,target.service_from,month_start,me.id,action,trim(note),rules.id,
   case when action='sop' then ref end,case when action='reverse' then ref end,pts,
   case when action='score' then marks end,weighted,rate,case when action='status' then effective end,
   case when action='status' then stage end,case when direct then me.id end,case when direct then true end,
   case when direct then clock_timestamp() end) returning id into new_id;
 return new_id;
end $$;

create function public.decide_review(ref uuid,accept boolean,reason text)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
 if accept is null or nullif(trim(reason),'') is null or length(trim(reason))>500 then raise invalid_parameter_value; end if;
 update private.reviews r set approved=accept,decision=trim(reason),reviewer=actor.id,decided=clock_timestamp()
 from private.review_people() e where r.id=ref and r.kind='score' and r.approved is null and r.person=e.id
   and r.joined=e.service_from and actor.id not in (r.person,r.author) and r.business_id=actor.business_id;
 if not found then raise insufficient_privilege; end if;
end $$;

create function public.review_board(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me record; target private.active_staff; personal boolean; people jsonb; manager boolean;
begin
 select * into me from public.my_account();
 if not found then raise insufficient_privilege; end if;
 if month_start is null or extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
 manager:=me.role in ('admin','owner');
 select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'position',e.position,'site',e.outlet,'role',e.role)
   order by e.name,e.id),'[]') into people from private.review_people() e;
 if person_id is null then person_id:=(people->0->>'id')::uuid; end if;
 if person_id is null then return jsonb_build_object('people',people); end if;
 select * into target from private.review_people() where id=person_id;
 if not found then raise insufficient_privilege; end if;
 personal:=person_id=me.id;
 return jsonb_build_object('people',people,'id',person_id,'joined',target.service_from,
 'rules',case when not personal then (select jsonb_build_object('id',id,'indicators',indicators,'minimum',minimum,
   'bands',bands,'effective',effective) from private.review_rules where business_id=me.business_id
   and job=target.position and effective<=month_start order by effective desc limit 1) end,
 'types',case when not personal then coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label,'points',points) order by label)
    from private.sop_types where business_id=me.business_id and not rejected and (manager or points is not null or site=me.outlet_id)),'[]') else '[]'::jsonb end,
 'history',coalesce((select jsonb_agg(jsonb_build_object(
   'id',r.id,'kind',r.kind,'note',r.note,'at',r.recorded,'points',r.points,'label',t.label,'reversal',r.reversal,
   'stage',r.stage,'effective',r.effective,'result',r.result,'approved',r.approved,'decision',r.decision,
   'canDecide',manager and me.id not in (r.author,r.person) and r.kind='score' and r.approved is null,
   'percent',case when not personal then r.percent end,'marks',case when not personal then r.marks end,
   'indicators',case when not personal then v.indicators end,'author',case when not personal then a.name end
 ) order by r.effective desc nulls last,r.recorded desc)
 from private.reviews r join public.employees a on a.id=r.author
 left join private.sop_types t on t.id=r.category left join private.review_rules v on v.id=r.rule_id
 where r.business_id=me.business_id and r.person=person_id and r.joined=target.service_from
   and (r.period=month_start or (r.kind='status' and r.period<=month_start))
   and (personal or manager or (r.site=me.outlet_id and exists(select from public.placements p where
     p.employee_id=me.id and p.outlet_id=r.site and p.starts_on<r.period+interval '1 month' and (p.ends_on is null or p.ends_on>r.period))))
   and (not personal or r.kind in ('sop','reverse','status') or (r.kind='score' and r.approved))),'[]'));
end $$;

revoke all on function public.review_board(date,uuid),public.record_review(uuid,date,text,text,uuid,jsonb,text,date),
 public.review_settings(text,date,int,jsonb,jsonb),public.sop_category(text,int,uuid,boolean),public.decide_review(uuid,boolean,text)
 from public,anon;
grant execute on function public.review_board(date,uuid),public.record_review(uuid,date,text,text,uuid,jsonb,text,date),
 public.review_settings(text,date,int,jsonb,jsonb),public.sop_category(text,int,uuid,boolean),public.decide_review(uuid,boolean,text)
 to authenticated;
