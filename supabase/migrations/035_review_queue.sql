alter table private.schedule_days add column attendance_close timestamptz;
update private.schedule_days d set attendance_close=private.closing_at(d.work_date,o.opens_at,o.closes_at,d.zone)
 from public.outlets o where d.outlet_id=o.id and d.status in ('published','replaced');
create function private.capture_close() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status='published' and (tg_op='INSERT' or old.status is distinct from 'published') then
    select private.closing_at(new.work_date,o.opens_at,o.closes_at,new.zone) into new.attendance_close
      from public.outlets o where o.id=new.outlet_id;
  end if;
  return new;
end $$;
create trigger capture_close before insert or update of status on private.schedule_days
 for each row execute function private.capture_close();


create or replace view private.session_results as
select se.*,case when valid_at is not null then 'verified'
  when proposal is not null or incident_id is not null or risk is not null or uploaded_at is not null
    or (receipt_id is not null and covered) then 'review'
  when receipt_id is not null or starts_at>statement_timestamp() then 'pending'
  when not retired and statement_timestamp()>=greatest(d.attendance_close,se.ends_at)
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
) se join private.schedule_days d on d.id=se.day_id;

create function public.attendance_queue() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('site',o.id,'outlet',o.name,'day',s.work_date,
    'name',e.name,'incident',i.id is not null) order by s.work_date,e.name),'[]')
  from public.my_account() m join private.session_results s on s.business_id=m.business_id
  join public.employees e on e.id=s.employee_id join public.outlets o on o.id=s.outlet_id
  left join private.incidents i on i.id=s.incident_id and i.approved is null
  left join private.time_proposals p on p.id=s.proposal and p.approved is null
  left join private.absence_appeals a on a.session_id=s.id and s.state='absent'
  where m.role in ('admin','owner') and m.id<>s.employee_id and
   (a.session_id is not null or i.author_id<>m.id or p.author_id<>m.id)
$$;
revoke all on function public.attendance_queue() from public,anon;
grant execute on function public.attendance_queue() to authenticated;

-- Cancellation keeps a zero-length placement as history. Compare instants
-- before applying the partial last-day rule across different outlet zones.
create or replace view private.visible_days as
select d.* from private.schedule_days d join public.placements p on p.id=d.placement_id
where d.status in ('published','draft') and d.work_date>=p.starts_on
  and (p.ends_at is null or p.starts_at<p.ends_at)
  and (p.ends_on is null or d.work_date<p.ends_on or
    (d.work_date=p.ends_on and d.published_at<p.ends_at and p.ends_at>(p.ends_on::timestamp at time zone d.zone)));
