-- A later change must never reclassify sessions that already started.
create table private.late_rules (
  outlet_id uuid not null references public.outlets on delete cascade,
  effective_at timestamptz not null default clock_timestamp(),
  minutes integer not null check(minutes between 0 and 1440),
  primary key(outlet_id,effective_at)
);
revoke all on private.late_rules from public,anon,authenticated;

create function private.grace_at(site uuid, instant timestamptz)
returns integer language sql stable set search_path='' as $$
  select coalesce((select minutes from private.late_rules
    where outlet_id=site and effective_at<instant order by effective_at desc limit 1),0)
$$;
revoke all on function private.grace_at(uuid,timestamptz) from public,anon,authenticated;

create or replace function public.qr_outlets() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'lat',q.latitude,'lng',q.longitude,
    'radius',q.radius_m,'seconds',q.ttl_seconds,'minutes',o.open_minutes,
    'grace',private.grace_at(o.id,statement_timestamp())) order by o.name)
  from public.outlets o left join private.qr_settings q on o.id=q.outlet_id
    where o.business_id=(private.manager()).business_id
$$;

create function public.set_attendance_time(site uuid,minutes integer,grace integer)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
  current_open integer;
begin
  select open_minutes into current_open from public.outlets
    where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  if minutes is null or minutes not between 0 and 1440 or grace is null or grace not between 0 and 1440
    then raise invalid_parameter_value; end if;
  if current_open<>minutes then perform public.set_open_minutes(site,minutes); end if;
  if grace<>private.grace_at(site,clock_timestamp()) then
    insert into private.late_rules(outlet_id,minutes) values(site,grace);
    insert into public.audit_log(business_id,actor_id,action,details)
      values(actor.business_id,actor.id,'set_late_minutes',jsonb_build_object('site',site,'minutes',grace));
  end if;
end $$;

-- Issue a short-lived QR directly to a signed-in manager, never the screen secret.
create function public.manager_qr(site uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return (select jsonb_build_object('qr',private.sign_qr(q,statement_timestamp()),'outlet',o.name,
    'serverTime',statement_timestamp(),'zone',o.time_zone,'seconds',q.ttl_seconds)
    from private.qr_settings q join public.outlets o on o.id=q.outlet_id
    where o.id=site and o.business_id=actor.business_id);
end $$;

-- Read settings under the same outlet lock as configure_qr so replacing the
-- display credential cannot undo a location change made by another manager.
create function public.rotate_screen(site uuid) returns text
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
  q private.qr_settings;
begin
  perform from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  select * into strict q from private.qr_settings where outlet_id=site;
  return public.configure_qr(site,q.latitude,q.longitude,q.radius_m,q.ttl_seconds,true);
end $$;
revoke all on function public.set_attendance_time(uuid,integer,integer),public.manager_qr(uuid),
  public.rotate_screen(uuid) from public,anon;
grant execute on function public.set_attendance_time(uuid,integer,integer),public.manager_qr(uuid),
  public.rotate_screen(uuid) to authenticated;

-- Keep the access filters and evidence in 012. Include the precise cut-off
-- for each row, including both sessions of a split shift.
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
      'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain') and site is not null then s.risk end,
      'incident',case when i.id is not null then jsonb_build_object('approved',i.approved,'at',i.happened_at,'kind',i.kind) end,
      'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'at',p.happened_at,'author',a.name,'reason',p.reason,
        'approved',p.approved,'decision',p.decision,'reviewer',o.name,'reviewedAt',p.reviewed_at) order by p.proposed_at)
        from private.time_proposals p join public.employees a on a.id=p.author_id
        left join public.employees o on o.id=p.reviewer_id where p.session_id=s.id),'[]'))
      order by s.starts_at,s.id)
    from private.session_results s join public.employees e on e.id=s.employee_id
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
        'id',s.id,'employeeId',s.employee_id,'name',e.name,'outletId',site,'workDate',s.work_date,
        'start',s.starts_at,'end',s.ends_at,
      'lateAfter',s.starts_at+private.grace_at(site,s.starts_at)*interval '1 minute','zone',s.zone,'theme',s.theme,'version',s.version,
        'receipt',case when r.id is not null then private.receipt_json(r) end,
        'state',coalesce(v.state,case when issue.reason is not null then 'review'
          when r.id is not null then 'pending' else 'missing' end),
        'verifiedAt',v.verified_at,'hasLog',exists(select from private.p208_logs where session_id=s.id),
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
      'rows',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where not retired),'[]'::jsonb),
      'history',coalesce(jsonb_agg(card order by starts_at,name,id) filter(where retired),'[]'::jsonb))
    from cards
  );
end $$;
