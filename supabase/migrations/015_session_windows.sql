-- A session keeps the outlet setting from the creation of its ID, even if
-- republished under a different theme. No snapshot exists before migration 015.
alter table private.work_sessions add column open_minutes integer check(open_minutes between 0 and 1440);
update private.work_sessions s set open_minutes=o.open_minutes
  from private.schedule_days d join public.outlets o on o.id=d.outlet_id
  where d.id=s.original_day_id;
alter table private.work_sessions alter column open_minutes set not null;

create function private.session_open_minutes() returns trigger language plpgsql set search_path='' as $$
begin
  select o.open_minutes into strict new.open_minutes from private.schedule_days d
    join public.outlets o on o.id=d.outlet_id where d.id=new.original_day_id;
  return new;
end $$;
revoke all on function private.session_open_minutes() from public,anon,authenticated;
create trigger session_open_minutes before insert on private.work_sessions
  for each row execute function private.session_open_minutes();

-- Keep actual shift times for history. An early check-in window alone cannot
-- make a shift active if employment ended before the shift even started.
create view private.session_windows as
select s.*,tstzrange(s.starts_at,s.ends_at) && tstzrange(p.starts_at,p.ends_at) in_placement,
  tstzrange(s.starts_at-s.open_minutes*interval '1 minute',s.ends_at) * tstzrange(p.starts_at,p.ends_at) attendance_window
from private.work_sessions s join private.schedule_days d on d.id=s.original_day_id
join public.placements p on p.id=d.placement_id;

create or replace view private.active_sessions as
select s.id,d.id day_id,d.business_id,d.employee_id,d.outlet_id,d.placement_id,d.work_date,
  s.starts_at,s.ends_at,d.zone,d.themes[array_position(d.session_ids,s.id)] theme,d.version,s.open_minutes,s.attendance_window
from private.visible_days d join private.session_windows s on s.id=any(d.session_ids)
where d.status='published' and s.in_placement;

create or replace function private.day_json(d private.schedule_days, team boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'person',d.employee_id,'day',d.work_date,'kind',d.kind,'version',d.version,
    'zone',d.zone,'outlet',o.name,'status',d.status,'sessions',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'employeeId',d.employee_id,'outletId',d.outlet_id,'workDate',d.work_date,
        'zone',d.zone,'openMinutes',s.open_minutes,'theme',d.themes[array_position(d.session_ids,s.id)],'version',d.version,'start',s.starts_at,'end',s.ends_at) order by s.starts_at)
      from private.session_windows s where s.id=any(d.session_ids) and s.in_placement
    ),'[]'::jsonb)) || case when team then jsonb_build_object('author',d.author_id,'reason',d.reason,
      'ownerOnly',exists(select from public.employees e where e.id=d.employee_id and e.role in ('admin','captain')),
      'review',d.requires_approval_at<=statement_timestamp()) else '{}'::jsonb end
  from public.outlets o where o.id=d.outlet_id
$$;

create or replace function public.report_incident(site uuid,slot uuid,kind text,local_time timestamp,reason text,evidence text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.schedule_manager(site);
  s private.active_sessions;
  happened timestamptz;
  ref uuid;
begin
  if actor.role<>'captain' then raise insufficient_privilege; end if;
  perform from public.outlets where id=site for share;
  select * into s from private.active_sessions where id=slot and outlet_id=site and business_id=actor.business_id;
  if not found then raise insufficient_privilege; end if;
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

create or replace function public.propose_time(site uuid,slot uuid,local_time timestamp,reason text)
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
  insert into private.time_proposals(session_id,day_id,author_id,happened_at,reason)
    values(slot,s.day_id,me.id,happened,trim(reason)) returning id into ref;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,s.employee_id,'propose_time',jsonb_build_object('id',ref,'slot',slot));
  return ref;
end $$;

create or replace function public.p208_import(actor uuid,login uuid,machine uuid,links jsonb,items jsonb,source text,
    clock_ok boolean,first_time timestamp,last_time timestamp,duplicates int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me public.employees;
  m private.p208_machines;
  batch private.p208_batches;
  covered tstzrange;
  earliest timestamptz;
  latest timestamptz;
  inserted int;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'session_id',login)::text,true);
  me:=private.manager();
  select * into m from private.p208_machines where id=machine and business_id=me.business_id for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.outlets where id=m.outlet_id for update;
  perform from public.placements p join private.p208_mappings l on l.placement_id=p.id
    where l.machine_id=machine order by p.id for share of p;
  perform from auth.sessions where id=login and user_id=actor for share;
  if not found or (private.manager()).business_id<>m.business_id then raise insufficient_privilege; end if;
  if links is distinct from (select jsonb_agg(v order by n)
    from jsonb_array_elements(public.p208_setup()->'mappings') with ordinality t(v,n) where v->>'machineId'=machine::text)
    or jsonb_array_length(items) not between 1 and 5000 then raise invalid_parameter_value; end if;

  select min((x->>'occurredAt')::timestamptz),max((x->>'occurredAt')::timestamptz)
    into earliest,latest from jsonb_array_elements(items) x;
  if latest>clock_timestamp() or num_nonnulls(first_time,last_time)=1 then raise invalid_parameter_value; end if;
  if first_time is not null then
    covered:=tstzrange(first_time at time zone m.zone,last_time at time zone m.zone,'[)');
    if not (covered @> earliest and covered @> latest) or upper(covered)>clock_timestamp()
      or not isfinite(upper(covered)) or not isfinite(lower(covered)) then raise invalid_parameter_value; end if;
  end if;
  select * into batch from private.p208_batches b where b.machine_id=machine and b.source=p208_import.source
    and b.coverage is not distinct from covered and b.clock_ok=p208_import.clock_ok;
  if not found then
    insert into private.p208_batches(machine_id,imported_by,source,first_at,last_at,coverage,clock_ok,duplicates)
      values(machine,actor,source,earliest,latest,covered,clock_ok,duplicates) returning * into batch;

    -- A log never migrates to another schedule. Leave ambiguous times unattached for review.
    with rows as (
      select x.*,e.id mapping from jsonb_to_recordset(items)
        x("logId" text,"localId" text,"occurredAt" timestamptz,verification text,"employeeId" uuid,"placementId" uuid,"outletId" uuid)
      join private.p208_effective e on e.machine_id=machine and e.local_id=x."localId" and e.outlet_id=x."outletId"
        and e.employee_id=x."employeeId" and e.placement_id=x."placementId"
        and x."occurredAt">=e.starts_at and (e.ends_at is null or x."occurredAt"<e.ends_at)
    ), fresh as (
      insert into private.p208_logs(machine_id,log_id,batch_id,mapping_id,local_id,employee_id,placement_id,
        occurred_at,verification,session_id,day_id)
      select machine,r."logId",batch.id,r.mapping,r."localId",r."employeeId",r."placementId",
        r."occurredAt",r.verification,s.id,s.day_id
      from rows r left join lateral (
        select a.id,a.day_id,count(*) over() matches from private.active_sessions a
        where a.placement_id=r."placementId" and a.attendance_window @> r."occurredAt"
          and not exists(select from private.session_windows old join private.schedule_days od on od.id=old.original_day_id
            where od.placement_id=a.placement_id and old.id<>a.id and od.status='replaced'
              and old.in_placement and old.attendance_window @> r."occurredAt")
      ) s on s.matches=1
      where not exists(select from private.p208_logs l where l.machine_id=machine and l.log_id=r."logId")
      returning 1
    )
    select count(*) into inserted from fresh;
    if (select count(*) from jsonb_array_elements(items) x join private.p208_logs l
        on l.machine_id=machine and l.log_id=x->>'logId' and l.local_id=x->>'localId'
        and l.occurred_at=(x->>'occurredAt')::timestamptz and l.verification=x->>'verification'
        and l.placement_id=(x->>'placementId')::uuid and l.employee_id=(x->>'employeeId')::uuid
        and m.outlet_id=(x->>'outletId')::uuid)<>jsonb_array_length(items)
      then raise invalid_parameter_value; end if;
    update private.p208_batches b set added=inserted,duplicates=b.duplicates+jsonb_array_length(items)-inserted
      where id=batch.id returning * into batch;
    insert into public.audit_log(business_id,actor_id,action,details)
      values(me.business_id,actor,'p208_import',jsonb_build_object('batch',batch.id,'added',inserted,'machine',machine));
  end if;
  return jsonb_build_object('batch',batch.id,'added',batch.added,'duplicates',batch.duplicates);
end $$;

-- A first complete export is new evidence even when it contains no log
-- for this particular session. Overlapping exports cannot move that instant.
create or replace view private.session_evidence as
select w.id,d.business_id,d.employee_id,d.outlet_id,d.placement_id,d.work_date,d.zone,w.starts_at,w.ends_at,
  coalesce(s.theme,w.theme) theme,coalesce(s.version,d.version) version,coalesce(s.day_id,d.id) day_id,
  s.id is null retired,r.id receipt_id,case when r.id is not null then private.receipt_json(r) end receipt,
  logs.items logs,logs.latest uploaded_at,risk.observed_at,risk.reason risk,
  i.id incident_id,i.approved incident_approved,i.happened_at incident_at,i.reviewed_at incident_review,
  p.id proposal,p.reviewed_at,p.approved,p.happened_at,
  greatest(logs.latest,risk.observed_at,r.received_at,i.created_at,coverage.first_at) last_evidence,
  coverage.first_at is not null covered
from private.session_windows w join private.schedule_days d on d.id=w.original_day_id
left join lateral (
  select min(b.uploaded_at) first_at
  from private.p208_batches b join private.p208_machines m on m.id=b.machine_id
  where m.outlet_id=d.outlet_id and w.in_placement and b.coverage @> w.attendance_window
    and exists(select from private.p208_effective e where e.machine_id=m.id and e.placement_id=d.placement_id
      and e.starts_at<=lower(w.attendance_window) and (e.ends_at is null or e.ends_at>=upper(w.attendance_window)))
) coverage on true
left join private.active_sessions s on s.id=w.id
left join private.qr_receipts r on r.session_id=w.id
left join private.incidents i on i.session_id=w.id
left join lateral (
  select * from private.time_proposals where session_id=w.id order by proposed_at desc limit 1
) p on true
left join lateral (
  select reason,observed_at from private.qr_issues where session_id=w.id
    and reason in ('selfie_required','location_rejected') order by observed_at desc limit 1
) risk on true
left join lateral (
  select max(b.uploaded_at) latest,jsonb_agg(jsonb_build_object('machine',m.name,'logId',l.log_id,
    'occurredAt',l.occurred_at,'verification',l.verification,'clockOk',b.clock_ok,'uploadedAt',b.uploaded_at,
    'version',v.version) order by l.occurred_at,l.log_id) items
  from private.p208_logs l join private.p208_batches b on b.id=l.batch_id
    join private.p208_machines m on m.id=l.machine_id join private.schedule_days v on v.id=l.day_id
  where l.session_id=w.id
) logs on true
where d.status in ('published','replaced') and (s.id is not null or r.id is not null or logs.latest is not null
  or risk.reason is not null or i.id is not null or p.id is not null);

-- An independent, approved witness statement can be the only evidence.
-- Preserve the later-risk check whenever an electronic event exists.
create or replace view private.session_results as
select se.*,case when valid_at is not null then 'verified'
  when proposal is not null or incident_id is not null or risk is not null or uploaded_at is not null
    or (receipt_id is not null and covered) then 'review'
  when receipt_id is not null or starts_at>statement_timestamp() then 'pending' else 'missing' end state
from (
  -- The latest decision wins. Pending cases and later evidence still require review.
  select e.*,case when proposal is not null and (incident_id is null or reviewed_at>=incident_review) then
      case when approved and (last_evidence is null or reviewed_at>=last_evidence)
        then happened_at end
    when incident_approved and incident_review>=last_evidence
      and (proposal is null or incident_review>reviewed_at) then incident_at end valid_at
  from private.session_evidence e
) se;
