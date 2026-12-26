-- Site and tenant are validated by schedule_manager before this role test.
create function private.can_record(actor_role text,person uuid,site uuid) returns boolean
language sql stable set search_path='' as $$
  select actor_role in ('admin','owner') or (actor_role='captain' and person<>auth.uid()
    and exists(select from public.employees e where e.id=person and e.role='employee')
    and exists(select from public.outlets o where o.id=site and lower(trim(o.name))<>'dapur produksi'))
$$;
create function private.appeal_to(subject_role text,site uuid) returns text
language sql stable set search_path='' as $$
  select case when subject_role='admin' then 'Owner'
    when subject_role='employee' and exists(select from private.active_staff e join public.outlets o on o.id=e.outlet_id
      where e.outlet_id=site and e.role='captain' and lower(trim(o.name))<>'dapur produksi') then 'Captain'
    else 'Manager' end
$$;
revoke all on function private.can_record(text,uuid,uuid),private.appeal_to(text,uuid) from public,anon,authenticated;

create or replace function public.report_incident(site uuid,slot uuid,kind text,local_time timestamp,reason text,evidence text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  s private.active_sessions;
  happened timestamptz;
  ref uuid;
begin

  perform from public.outlets where id=site for update;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=actor.business_id;
  if not found or not private.can_record(actor.role,s.employee_id,site) then raise insufficient_privilege; end if;
  happened:=local_time at time zone s.zone;
  if happened is null or not (s.attendance_window @> happened) or happened>clock_timestamp()
    then raise invalid_parameter_value; end if;
  if exists(select from private.time_proposals where session_id=slot and approved is null)
    then raise object_not_in_prerequisite_state; end if;
  insert into private.incidents(business_id,outlet_id,employee_id,session_id,day_id,kind,happened_at,reason,evidence,author_id)
    values(s.business_id,site,s.employee_id,slot,s.day_id,kind,happened,trim(reason),trim(evidence),actor.id)
    returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(s.business_id,actor.id,s.employee_id,'report_incident',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;

create or replace function public.propose_time(site uuid,slot uuid,local_time timestamp,reason text,forgot boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.schedule_manager(site); s private.active_sessions; happened timestamptz; ref uuid;
begin

  perform from public.outlets where id=site for update;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=me.business_id;
  if not found or not private.can_record(me.role,s.employee_id,site) then raise insufficient_privilege; end if;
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

create or replace function public.decide_incident(ref uuid,accept boolean,note text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  item private.incidents;
begin
  update private.incidents set reviewer_id=actor.id,approved=accept,reviewed_at=clock_timestamp(),decision=trim(note)
    where id=ref and business_id=actor.business_id and actor.id not in (author_id,employee_id)
      and reviewer_id is null and (not accept or exists(
        select from private.active_sessions s where s.id=incidents.session_id and s.employee_id=incidents.employee_id))
      returning * into item;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(item.business_id,actor.id,item.employee_id,'decide_incident',
      jsonb_build_object('id',ref,'slot',item.session_id,'approved',accept));
end $$;

create or replace function public.decide_time(ref uuid,accept boolean,note text)
returns void language plpgsql security definer set search_path='' as $$
declare me public.employees:=private.manager(); person uuid; site uuid; slot uuid;
begin
  select d.employee_id,d.outlet_id,p.session_id into person,site,slot
    from private.time_proposals p join private.schedule_days d on d.id=p.day_id
    where p.id=ref and d.business_id=me.business_id and me.id not in (p.author_id,d.employee_id);
  if not found then raise insufficient_privilege; end if;
  perform from public.outlets where id=site for update;
  update private.time_proposals p set reviewer_id=me.id,approved=accept,reviewed_at=clock_timestamp(),decision=trim(note)
    where p.id=ref and p.approved is null and (not accept or exists(
      select from private.session_evidence e where e.id=slot and not e.retired and e.day_id=p.day_id
        and (e.last_evidence is null or e.last_evidence<=p.proposed_at)
        and (e.incident_id is null or e.incident_review<=p.proposed_at)));
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,person,'decide_time',jsonb_build_object('id',ref,'slot',slot,'accepted',accept));
end $$;

create or replace function public.contest_absence(slot uuid,reason text,forgot boolean default false) returns void
language plpgsql security definer set search_path='' as $$
begin
  insert into private.absence_appeals(session_id,employee_id,reason,forgot)
    select s.id,m.id,trim(reason),forgot from public.my_account() m
    join private.session_results s on s.employee_id=m.id and s.business_id=m.business_id
    where s.id=slot and not s.retired and s.state='absent' and m.role in ('employee','admin','purchasing','captain');
  if not found then raise insufficient_privilege; end if;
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
        'risk',issue.reason,'canReport',private.can_record(actor.role,s.employee_id,site),
        'canReview',actor.role in ('admin','owner') and actor.id not in (s.employee_id,i.author_id),
        'observedAt',issue.observed_at,
        'hasSelfie',actor.role in ('admin','owner') and actor.id<>s.employee_id and f.session_id is not null,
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
      'appeal',case when site is null or private.can_record(me.role,s.employee_id,s.outlet_id) then appeal.reason end,
      'canReport',site is not null and private.can_record(me.role,s.employee_id,s.outlet_id),
      'appealTo',private.appeal_to(e.role,s.outlet_id),
      'forgotAppeal',coalesce(appeal.forgot,false),'forgotNumber',s.forgot_number,'late',s.late,
      'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain','admin') and site is not null then s.risk end,
      'incident',case when i.id is not null then jsonb_build_object('approved',i.approved,'at',i.happened_at,'kind',i.kind) end,
      'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'at',p.happened_at,'author',a.name,'canReview',me.role in ('admin','owner') and me.id not in (p.author_id,s.employee_id),'reason',p.reason,'forgot',p.forgot,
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
