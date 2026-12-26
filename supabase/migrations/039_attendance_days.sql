-- Keep the outlet default and freeze the selected opening window on session creation.
alter table public.outlets add column shift_windows jsonb not null default '{}';

create function public.set_shift_windows(site uuid,minutes integer,grace integer,windows jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.set_attendance_time(site,minutes,grace);
 if windows is null or jsonb_typeof(windows)<>'object' or exists(
   select from jsonb_each(windows) where key not in ('morning','night','long','split','kitchen')
   or jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,4}$' or value::numeric>1440)
 then raise invalid_parameter_value; end if;
 update public.outlets set shift_windows=windows where id=site and shift_windows<>windows;
 if found then
   insert into public.audit_log(business_id,actor_id,action,details)
   select business_id,auth.uid(),'set_shift_windows',jsonb_build_object('site',site,'windows',windows)
   from public.outlets where id=site;
 end if;
end $$;
revoke all on function public.set_shift_windows(uuid,integer,integer,jsonb) from public,anon;
grant execute on function public.set_shift_windows(uuid,integer,integer,jsonb) to authenticated;

create or replace function private.session_open_minutes() returns trigger language plpgsql set search_path='' as $$
begin
 select coalesce((o.shift_windows->>(case when lower(trim(o.name))='dapur produksi' then 'kitchen'
   when d.kind in ('long','split') then d.kind
   when new.theme='Senja' then 'night' else 'morning' end))::integer,o.open_minutes)
 into strict new.open_minutes from private.schedule_days d join public.outlets o on o.id=d.outlet_id
 where d.id=new.original_day_id;
 return new;
end $$;

create or replace function public.qr_outlets() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) ||
    case when private.outlet_rights(auth.uid(),o.id)->>'attendance'='true' then
      jsonb_build_object('lat',q.latitude,'lng',q.longitude,'radius',q.radius_m,
        'seconds',q.ttl_seconds,'minutes',o.open_minutes,'windows',o.shift_windows,'grace',private.grace_at(o.id,statement_timestamp()))
    else jsonb_build_object('restricted',true) end order by o.name)
  from public.outlets o left join private.qr_settings q on o.id=q.outlet_id
    where o.business_id=(private.manager()).business_id
$$;

-- A decision is valid only for the evidence and schedule version reviewed.
create table private.day_decisions(
 day_id uuid references private.schedule_days,
 revision text not null,
 outcome text not null check(outcome in ('alfa','half')),
 reviewer uuid not null references public.employees,
 reason text not null check(length(trim(reason)) between 1 and 500),
 decided_at timestamptz not null default clock_timestamp(),
 primary key(day_id,revision)
);
alter table private.day_decisions enable row level security;
revoke all on private.day_decisions from public,anon,authenticated;

create function private.day_review(target uuid) returns jsonb language sql stable set search_path='' set timezone='UTC' as $$
 with evidence as (
  select d.id,case when count(s.valid_at)=1 then 'half' else 'alfa' end outcome,
    md5(coalesce((select jsonb_agg(jsonb_build_array(r.id,r.status) order by r.id)::text
      from private.staff_requests r where r.employee_id=d.employee_id and d.work_date between r.first_day and r.last_day),'') ||
      jsonb_agg(jsonb_build_array(s.id,s.state,s.valid_at,s.last_evidence,s.proposal,s.reviewed_at,
      s.incident_id,s.incident_review,a.submitted_at) order by s.id)::text) revision
  from private.schedule_days d join private.session_results s on s.day_id=d.id and not s.retired
  left join private.absence_appeals a on a.session_id=s.id
  where d.id=target and d.status='published'
    and not exists(select from private.staff_requests r where r.employee_id=d.employee_id
      and d.work_date between r.first_day and r.last_day and r.status in ('pending','approved'))
  group by d.id
  having count(*)=cardinality(d.session_ids) and count(s.valid_at)<count(*)
   and bool_and(statement_timestamp()>=greatest(d.attendance_close,s.ends_at)
     and (s.proposal is null or s.approved is not null)
     and (s.incident_id is null or s.incident_approved is not null)
     and (s.state in ('absent','verified') or (s.state='review' and
       (s.approved is false or s.incident_approved is false)
       and greatest(s.reviewed_at,s.incident_review)>=coalesce(s.last_evidence,'-infinity'))))
 )
 select jsonb_build_object('dayId',e.id,'revision',e.revision,'outcome',e.outcome,
   'final',f.day_id is not null,'reason',f.reason)
 from evidence e left join private.day_decisions f on f.day_id=e.id and f.revision=e.revision
$$;
revoke all on function private.day_review(uuid) from public,anon,authenticated;

create function public.finalize_attendance(site uuid,target uuid,revision text,reason text)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
 subject uuid;
 current_review jsonb;
begin
 perform from public.outlets where id=site and business_id=actor.business_id for update;
 if not found then raise insufficient_privilege; end if;
 select employee_id into subject from private.schedule_days where id=target and outlet_id=site
   and employee_id<>actor.id and business_id=actor.business_id and status='published' for update;
 if not found then raise insufficient_privilege; end if;
 if reason is null or length(trim(reason)) not between 1 and 500 then raise invalid_parameter_value; end if;
 current_review:=private.day_review(target);
 if current_review is null or current_review->>'revision' is distinct from revision or (current_review->>'final')::boolean
 then raise sqlstate '55000'; end if;
 insert into private.day_decisions(day_id,revision,outcome,reviewer,reason)
 values(target,revision,current_review->>'outcome',actor.id,trim(reason));
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,actor.id,subject,'finalize_attendance',current_review);
end $$;
revoke all on function public.finalize_attendance(uuid,uuid,text,text) from public,anon;
grant execute on function public.finalize_attendance(uuid,uuid,text,text) to authenticated;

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
      'resolution',case when not s.retired and s.state in ('absent','review') then private.day_review(s.day_id) ||
        jsonb_build_object('canFinalize',site is not null and me.role in ('admin','owner') and me.id<>s.employee_id) end,
      'exception',private.exception_label(s.id),'status',s.state,'verifiedAt',s.valid_at,'risk',case when me.role in ('owner','captain','admin') and site is not null then s.risk end,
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
create or replace function public.attendance_queue() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('site',o.id,'outlet',o.name,'day',s.work_date,
    'name',e.name,'incident',i.id is not null) order by s.work_date,e.name),'[]')
  from public.my_account() m join private.session_results s on s.business_id=m.business_id
  join public.employees e on e.id=s.employee_id join public.outlets o on o.id=s.outlet_id
  left join private.incidents i on i.id=s.incident_id and i.approved is null
  left join private.time_proposals p on p.id=s.proposal and p.approved is null
  left join private.absence_appeals a on a.session_id=s.id and s.state='absent'
  where m.role in ('admin','owner') and m.id<>s.employee_id and
   ((a.session_id is not null and (private.day_review(s.day_id)->>'final') is distinct from 'true') or i.author_id<>m.id or p.author_id<>m.id)
$$;
