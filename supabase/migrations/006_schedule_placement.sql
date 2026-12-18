-- Cancellation keeps a zero-length placement as history. Compare instants
-- before applying the partial last-day rule across different outlet zones.
create or replace view private.visible_days as
select d.* from private.schedule_days d join public.placements p on p.id=d.placement_id
where d.status in ('published','draft') and d.work_date>=p.starts_on
  and (p.ends_at is null or p.starts_at<p.ends_at)
  and (p.ends_on is null or d.work_date<p.ends_on or
    (d.work_date=p.ends_on and d.published_at<p.ends_at and p.ends_at>(p.ends_on::timestamp at time zone d.zone)));
