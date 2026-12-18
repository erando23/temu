-- An independent, approved witness statement can be the only evidence.
-- Preserve the later-risk check whenever an electronic event exists.
create or replace view private.session_results as
select se.*,case when valid_at is not null then 'verified'
  when proposal is not null or incident_id is not null or risk is not null or uploaded_at is not null
    or (receipt_id is not null and covered) then 'review'
  when receipt_id is not null or starts_at>statement_timestamp() then 'pending' else 'missing' end state
from (
  select e.*,case when proposal is not null then
      case when approved and (last_evidence is null or reviewed_at>=last_evidence) and (incident_id is null or incident_review<=reviewed_at)
        then happened_at end
    when incident_approved and incident_review>=last_evidence then incident_at end valid_at
  from private.session_evidence e
) se;
