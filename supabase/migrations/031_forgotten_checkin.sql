-- Classification is explicit. Free text and historical device reports retain their meaning.
alter table private.incidents drop constraint incidents_kind_check,
  add constraint incidents_kind_check check(kind in ('camera','internet','p208','qr','gps','forgot'));
alter table private.absence_appeals add column forgot boolean not null default false;
alter table private.time_proposals add column forgot boolean not null default false;

drop function public.contest_absence(uuid,text);
create function public.contest_absence(slot uuid,reason text,forgot boolean default false) returns void
language plpgsql security definer set search_path='' as $$
begin
  insert into private.absence_appeals(session_id,employee_id,reason,forgot)
    select s.id,m.id,trim(reason),forgot from public.my_account() m
    join private.session_results s on s.employee_id=m.id and s.business_id=m.business_id
    where s.id=slot and not s.retired and s.state='absent' and m.role in ('employee','admin');
  if not found then raise insufficient_privilege; end if;
end $$;
revoke all on function public.contest_absence(uuid,text,boolean) from public,anon;
grant execute on function public.contest_absence(uuid,text,boolean) to authenticated;

drop function public.propose_time(uuid,uuid,timestamp,text);
create or replace function public.propose_time(site uuid,slot uuid,local_time timestamp,reason text,forgot boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.schedule_manager(site); s private.active_sessions; happened timestamptz; ref uuid;
begin
  if me.role<>'captain' then raise insufficient_privilege; end if;
  perform from public.outlets where id=site for update;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=me.business_id;
  if not found then raise insufficient_privilege; end if;
  happened:=local_time at time zone s.zone;
  if happened is null or not (s.attendance_window @> happened)
     or s.ends_at>clock_timestamp() or exists(select from private.incidents where session_id=slot and approved is null)
     then raise invalid_parameter_value; end if;
  insert into private.time_proposals(session_id,day_id,author_id,happened_at,reason,forgot)
    values(slot,s.day_id,me.id,happened,trim(reason),forgot) returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,s.employee_id,'propose_time',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;
revoke all on function public.propose_time(uuid,uuid,timestamp,text,boolean) from public,anon;
grant execute on function public.propose_time(uuid,uuid,timestamp,text,boolean) to authenticated;

-- Only current, confirmed manual arrivals without a real scan qualify.
-- Combine all reporting paths before ranking so a session counts at most once.
create view private.forgotten_checkins as
with candidates as (
  select session_id from private.absence_appeals where forgot
  union select session_id from private.incidents where kind='forgot' and approved
  union select session_id from private.time_proposals where forgot and approved
)
select s.id,row_number() over (
  partition by s.employee_id,date_trunc('month',s.work_date::timestamp)
  order by s.work_date,s.starts_at,s.id) as forgot_number
from candidates c join private.session_results s on s.id=c.session_id
where not s.retired and s.state='verified' and s.receipt_id is null and s.uploaded_at is null;

create view private.attendance_results as
select s.*,f.forgot_number,
  (s.state='verified' and (coalesce(f.forgot_number,0)>=3 or
    s.valid_at>s.starts_at+private.grace_at(s.outlet_id,s.starts_at)*interval '1 minute')) late
from private.session_results s left join private.forgotten_checkins f on f.id=s.id;

revoke all on private.forgotten_checkins,private.attendance_results from public,anon,authenticated;

create or replace view private.team_outcomes as
select id session_id,state,valid_at verified_at,forgot_number,late from private.attendance_results;

create or replace function public.attendance_month(month_start date,site uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me public.employees;
begin
  if site is null then
    select e.* into me from public.my_account() a join public.employees e on e.id=a.id;
    if not found then raise insufficient_privilege; end if;
  else me:=private.schedule_manager(site);
  end if;
  if extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
  return jsonb_build_object('now',statement_timestamp(),'sessions',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'name',e.name,'employeeId',e.id,'workDate',s.work_date,
      'start',s.starts_at,'end',s.ends_at,
      'lateAfter',s.starts_at+private.grace_at(s.outlet_id,s.starts_at)*interval '1 minute','zone',s.zone,'version',s.version,'theme',s.theme,'outletId',s.outlet_id,
      'retired',s.retired,'receipt',s.receipt,'logs',coalesce(s.logs,'[]'),'covered',s.covered,
      'appeal',case when site is null or me.role='captain' then appeal.reason end,
      'forgotAppeal',coalesce(appeal.forgot,false),'forgotNumber',s.forgot_number,'late',s.late,
      'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain') and site is not null then s.risk end,
      'incident',case when i.id is not null then jsonb_build_object('approved',i.approved,'at',i.happened_at,'kind',i.kind) end,
      'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'at',p.happened_at,'author',a.name,'reason',p.reason,'forgot',p.forgot,
        'approved',p.approved,'decision',p.decision,'reviewer',o.name,'reviewedAt',p.reviewed_at) order by p.proposed_at)
        from private.time_proposals p join public.employees a on a.id=p.author_id
        left join public.employees o on o.id=p.reviewer_id where p.session_id=s.id),'[]'))
      order by s.starts_at,s.id)
    from private.attendance_results s join public.employees e on e.id=s.employee_id
    left join private.absence_appeals appeal on appeal.session_id=s.id
    left join private.incidents i on i.id=s.incident_id
    where s.business_id=me.business_id and ((site is null and s.employee_id=me.id) or s.outlet_id=site)
      and s.work_date>=month_start and s.work_date<month_start+interval '1 month'),'[]'),
    'locks',coalesce((select jsonb_agg(jsonb_build_object('employeeId',l.employee_id,'name',e.name,'at',l.locked_at,
      'changed',l.snapshot is distinct from private.attendance_snapshot(l.employee_id,attendance_month.month_start)))
      from private.attendance_locks l join public.employees e on e.id=l.employee_id
      where l.month_start=attendance_month.month_start and e.business_id=me.business_id and me.role='owner'
        and site is not null and exists(select from private.schedule_days d where d.employee_id=l.employee_id
          and d.outlet_id=site and d.work_date>=attendance_month.month_start
          and d.work_date<attendance_month.month_start+interval '1 month')),'[]'));
end $$;

create or replace function public.team_status(site uuid,work_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  today date;
begin
  select (statement_timestamp() at time zone time_zone)::date into today from public.outlets where id=site;
  return (
    with current_slots as (
      select s.* from private.active_sessions s
      where s.outlet_id=site and s.business_id=actor.business_id and (s.work_date=work_day
        or (work_day=today and s.work_date between today-1 and today+1
          and statement_timestamp()>=s.starts_at-s.open_minutes*interval '1 minute' and statement_timestamp()<s.ends_at))
    ), slots as (
      select id,employee_id,work_date,starts_at,ends_at,zone,theme,version,false retired from current_slots
      union all
      -- A theme-only edit can reuse one slot over many schedule versions.
      -- Start from its unique original day and exclude IDs still active.
      select w.id,d.employee_id,d.work_date,w.starts_at,w.ends_at,d.zone,w.theme,d.version,true
      from private.schedule_days d join private.work_sessions w on w.original_day_id=d.id
      where d.business_id=actor.business_id and d.outlet_id=site and d.work_date=work_day
        and d.status in ('published','replaced') and not exists(select from current_slots c where c.id=w.id)
    ), cards as (
      select s.retired,s.starts_at,e.name,s.id,jsonb_build_object(
        'id',s.id,'employeeId',s.employee_id,'name',e.name,'position',e.position,'outletId',site,'workDate',s.work_date,
        'start',s.starts_at,'end',s.ends_at,
      'lateAfter',s.starts_at+private.grace_at(site,s.starts_at)*interval '1 minute','zone',s.zone,'theme',s.theme,'version',s.version,
        'receipt',case when r.id is not null then private.receipt_json(r) end,
        'state',coalesce(v.state,case when issue.reason is not null then 'review'
          when r.id is not null then 'pending' else 'missing' end),
        'forgotNumber',v.forgot_number,'late',v.late,'verifiedAt',v.verified_at,'hasLog',exists(select from private.p208_logs where session_id=s.id),
        'risk',case when actor.role in ('captain','owner') then issue.reason end,
        'observedAt',issue.observed_at,
        'hasSelfie',actor.role='owner' and f.session_id is not null,
        'incident',case when i.id is not null then jsonb_build_object('id',i.id,'kind',i.kind,
          'happenedAt',i.happened_at,'reason',i.reason,'evidence',i.evidence,'author',a.name,
          'approved',i.approved,'decision',i.decision,'reviewer',o.name) end
      ) card
      from slots s join public.employees e on e.id=s.employee_id
      left join private.qr_receipts r on r.session_id=s.id and r.employee_id=s.employee_id and r.outlet_id=site
      left join private.selfies f on f.receipt_id=r.id
      left join private.incidents i on i.session_id=s.id
      left join public.employees a on a.id=i.author_id
      left join public.employees o on o.id=i.reviewer_id
      left join private.team_outcomes v on v.session_id=s.id
      left join lateral (
        select reason,observed_at from private.qr_issues
        where session_id=s.id and reason in ('selfie_required','location_rejected') order by observed_at desc limit 1
      ) issue on true
      where not s.retired or i.id is not null or r.id is not null or issue.reason is not null or v.session_id is not null
    )
    select jsonb_build_object('serverTime',statement_timestamp(),
      'daysOff',coalesce((
        select jsonb_agg(jsonb_build_object('employeeId',e.id,'name',e.name,'position',e.position) order by e.name,e.id)
        from private.visible_days d join public.employees e on e.id=d.employee_id and e.business_id=d.business_id
        where d.business_id=actor.business_id and d.outlet_id=site and d.work_date=work_day
          and d.status='published' and d.kind='off'
      ),'[]'::jsonb),
      'rows',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where not retired),'[]'::jsonb),
      'history',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where retired),'[]'::jsonb))
    from cards
  );
end $$;

create or replace function private.home_sites(person_id uuid,business_key uuid,only_site uuid)
returns table(site_id uuid,info jsonb)
language sql stable set search_path='' as $$
  with sites as materialized (
    select o.id,o.name,o.time_zone,(statement_timestamp() at time zone o.time_zone)::date today,
      coalesce(private.outlet_rights(person_id,o.id),'{}'::jsonb) rights
    from public.outlets o where o.business_id=business_key and (only_site is null or o.id=only_site)
  ), sessions as (
    -- Match the daily monitor, including active overnight shifts.
    select s.outlet_id,s.employee_id,v.late,
      case when i.id is not null and i.approved is null then 'review' else v.state end state
    from sites o join private.active_sessions s on s.outlet_id=o.id and s.business_id=business_key
    join private.team_outcomes v on v.session_id=s.id
    left join private.incidents i on i.session_id=s.id
    where s.work_date=o.today or (s.work_date between o.today-1 and o.today+1
      and statement_timestamp()>=s.starts_at-s.open_minutes*interval '1 minute' and statement_timestamp()<s.ends_at)
  ), attendance as (
    select outlet_id,count(distinct employee_id) scheduled,
      count(distinct employee_id) filter(where state='verified') present,
      count(*) filter(where state='missing') missing,
      count(*) filter(where state='absent') absent,
      count(*) filter(where state='review') review,
      count(*) filter(where state='verified' and late) late
    from sessions group by outlet_id
  ), week_counts as (
    select d.outlet_id,count(*) filter(where d.status='published') published,
      count(*) filter(where d.status='draft') drafts
    from sites o join private.visible_days d on d.outlet_id=o.id and d.business_id=business_key
    where d.work_date between o.today-extract(isodow from o.today)::int+1
      and o.today-extract(isodow from o.today)::int+7
    group by d.outlet_id
  )
  select o.id,jsonb_build_object('id',o.id,'name',o.name,'zone',o.time_zone,'day',o.today,'rights',o.rights,
        'scheduled',coalesce(a.scheduled,0),'present',coalesce(a.present,0),
        'absent',coalesce(a.absent,0),'missing',coalesce(a.missing,0),'review',coalesce(a.review,0),'late',coalesce(a.late,0),
        'appealDay',(select min(s.work_date) from private.absence_appeals q
          join private.session_results s on s.id=q.session_id
          where s.outlet_id=o.id and not s.retired and s.state='absent'
            and exists(select from public.employees e where e.id=person_id and e.role='captain')),
        'weekComplete',coalesce(w.published>0 and w.drafts=0 and not exists(
          select from public.placements p join public.employees e on e.id=p.employee_id
          cross join generate_series(0,6) i
          cross join lateral (select o.today-extract(isodow from o.today)::int+1+i as day) date_key
          where p.outlet_id=o.id and e.active and e.role<>'owner'
            and p.starts_on<=date_key.day and (p.ends_on is null or p.ends_on>date_key.day)
            and not exists(select from private.visible_days d where d.placement_id=p.id
              and d.work_date=date_key.day and d.status='published')
        ),false),
        'published',coalesce(w.published,0),'drafts',coalesce(w.drafts,0))
  from sites o left join attendance a on a.outlet_id=o.id
    left join week_counts w on w.outlet_id=o.id
$$;

create or replace function public.my_schedule(first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.my_schedule(first_day) || jsonb_build_object('receipts',coalesce((
    select jsonb_agg(private.receipt_json(r) order by r.received_at) from private.qr_receipts r
      where r.employee_id=auth.uid() and r.work_date between first_day-1 and first_day+7
  ),'[]'::jsonb),'outcomes',coalesce((
    select jsonb_agg(jsonb_build_object('sessionId',id,'state',state,'at',valid_at,'forgotNumber',forgot_number,'late',late))
    from private.attendance_results where employee_id=auth.uid() and work_date between first_day-1 and first_day+7
  ),'[]'::jsonb)) where exists(select from public.my_account())
$$;

create or replace function private.attendance_snapshot(person uuid,month_start date)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_agg(jsonb_build_object('sessionId',id,'workDate',work_date,'dayId',day_id,'status',state,
    'verifiedAt',valid_at,'proposal',proposal,'incident',incident_id,'covered',covered,'evidenceAt',last_evidence,
    'retired',retired,'end',ends_at) || case when forgot_number is not null then jsonb_build_object('forgotNumber',forgot_number)
      else '{}'::jsonb end order by starts_at,id)
  from private.attendance_results where employee_id=person and work_date>=month_start and work_date<month_start+interval '1 month'
$$;
