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
    -- Consecutive local IDs can cover one window. Ignore mappings clipped away by a transfer.
    and (select range_agg(tstzrange(e.starts_at,e.ends_at)) from private.p208_effective e
      where e.machine_id=m.id and e.placement_id=d.placement_id
        and (e.ends_at is null or e.starts_at<e.ends_at)) @> w.attendance_window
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
