-- Closing belongs to the work date, even when trading continues past midnight.
create function private.closing_at(day date,opening time,closing time,zone text)
returns timestamptz language sql stable strict set search_path='' as $$
  select (day + (closing<=opening)::int + closing) at time zone zone
$$;
revoke all on function private.closing_at(date,time,time,text) from public,anon,authenticated;

create or replace view private.session_results as
select se.*,case when valid_at is not null then 'verified'
  when proposal is not null or incident_id is not null or risk is not null or uploaded_at is not null
    or (receipt_id is not null and covered) then 'review'
  when receipt_id is not null or starts_at>statement_timestamp() then 'pending'
  when not retired and statement_timestamp()>=private.closing_at(work_date,o.opens_at,o.closes_at,o.time_zone)
    then 'absent' else 'missing' end state
from (
  -- The latest decision wins. Pending cases and later evidence still require review.
  select e.*,case when proposal is not null and (incident_id is null or reviewed_at>=incident_review) then
      case when approved and (last_evidence is null or reviewed_at>=last_evidence)
        then happened_at end
    when incident_approved and incident_review>=last_evidence
      and (proposal is null or incident_review>reviewed_at) then incident_at
    when receipt->>'status'='recorded' and not retired and risk is null
      and proposal is null and incident_id is null
      then (receipt->>'receivedAt')::timestamptz end valid_at
  from private.session_evidence e
) se join public.outlets o on o.id=se.outlet_id;

-- Appeals never count as evidence. Captain proposes a time and Owner reviews it.
create table private.absence_appeals (
  session_id uuid primary key references private.work_sessions(id),
  employee_id uuid not null references public.employees(id),
  reason text not null check(length(trim(reason)) between 1 and 500),
  submitted_at timestamptz not null default now()
);
alter table private.absence_appeals enable row level security;

create function public.contest_absence(slot uuid,reason text) returns void
language plpgsql security definer set search_path='' as $$
begin
  insert into private.absence_appeals(session_id,employee_id,reason)
    select s.id,m.id,trim(reason) from public.my_account() m
    join private.session_results s on s.employee_id=m.id and s.business_id=m.business_id
    where s.id=slot and not s.retired and s.state='absent' and m.role in ('employee','admin');
  if not found then raise insufficient_privilege; end if;
end $$;
revoke all on function public.contest_absence(uuid,text) from public,anon;
grant execute on function public.contest_absence(uuid,text) to authenticated;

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
      'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain') and site is not null then s.risk end,
      'incident',case when i.id is not null then jsonb_build_object('approved',i.approved,'at',i.happened_at,'kind',i.kind) end,
      'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'at',p.happened_at,'author',a.name,'reason',p.reason,
        'approved',p.approved,'decision',p.decision,'reviewer',o.name,'reviewedAt',p.reviewed_at) order by p.proposed_at)
        from private.time_proposals p join public.employees a on a.id=p.author_id
        left join public.employees o on o.id=p.reviewer_id where p.session_id=s.id),'[]'))
      order by s.starts_at,s.id)
    from private.session_results s join public.employees e on e.id=s.employee_id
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

-- Shared aggregates, without employee, proof or GPS details. Only the wrappers choose the scope.
create or replace function private.home_sites(person_id uuid,business_key uuid,only_site uuid)
returns table(site_id uuid,info jsonb)
language sql stable set search_path='' as $$
  with sites as materialized (
    select o.id,o.name,o.time_zone,(statement_timestamp() at time zone o.time_zone)::date today,
      coalesce(private.outlet_rights(person_id,o.id),'{}'::jsonb) rights
    from public.outlets o where o.business_id=business_key and (only_site is null or o.id=only_site)
  ), sessions as (
    -- Match the daily monitor, including active overnight shifts.
    select s.outlet_id,s.employee_id,s.starts_at,v.verified_at,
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
      count(*) filter(where state='verified' and verified_at>starts_at+
        private.grace_at(outlet_id,starts_at)*interval '1 minute') late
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
