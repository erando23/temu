-- Keep historical proofs intact. A receipt records a scan, the session determines attendance.
alter table private.qr_receipts
  drop constraint qr_receipts_status_check,
  add constraint qr_receipts_status_check check(status in ('pending','recorded')),
  alter column status set default 'recorded';

-- Suspend machine setup and imports without deleting prior records.
revoke execute on function public.p208_setup(),public.p208_machine(uuid,text),public.p208_map(uuid,uuid,text,date,date),
  public.p208_end(uuid,date),public.p208_context(),public.p208_history(uuid) from authenticated;
revoke execute on function public.p208_import(uuid,uuid,uuid,jsonb,jsonb,text,boolean,timestamp,timestamp,int) from service_role;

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
      and (proposal is null or incident_review>reviewed_at) then incident_at
    when receipt->>'status'='recorded' and not retired and risk is null
      and proposal is null and incident_id is null
      then (receipt->>'receivedAt')::timestamptz end valid_at
  from private.session_evidence e
) se;
