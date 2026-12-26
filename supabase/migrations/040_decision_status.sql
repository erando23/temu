-- Only change the missing session. Keep actual check-in time and lateness on the other half.
create function private.display_state(target uuid,original text) returns text
language sql stable set search_path='' as $$
 select case when original in ('absent','review') and exists(
   select from private.day_decisions where day_id=target
 ) then coalesce((select r->>'outcome' from private.day_review(target) r where r->>'final'='true'),original)
 else original end
$$;
revoke all on function private.display_state(uuid,text) from public,anon,authenticated;

create or replace view private.team_outcomes as
 select id session_id,private.display_state(day_id,state) state,valid_at verified_at,forgot_number,late
 from private.attendance_results;

create or replace function public.my_schedule(first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.my_schedule(first_day) || jsonb_build_object('receipts',coalesce((
    select jsonb_agg(private.receipt_json(r) order by r.received_at) from private.qr_receipts r
      where r.employee_id=auth.uid() and r.work_date between first_day-1 and first_day+7
  ),'[]'::jsonb),'outcomes',coalesce((
    select jsonb_agg(jsonb_build_object('sessionId',id,'exception',private.exception_label(id),'state',private.display_state(day_id,state),'at',valid_at,'forgotNumber',forgot_number,'late',late) order by starts_at)
    from private.attendance_results where employee_id=auth.uid() and work_date between first_day-1 and first_day+7
  ),'[]'::jsonb)) where exists(select from public.my_account())
$$;
create or replace function private.home_sites(person_id uuid,business_key uuid,only_site uuid)
returns table(site_id uuid,info jsonb)
language sql stable set search_path='' as $$
  with sites as materialized (
    select o.id,o.name,o.time_zone,(statement_timestamp() at time zone o.time_zone)::date today,
      coalesce(private.outlet_rights(person_id,o.id),'{}'::jsonb) rights
    from public.outlets o where o.business_id=business_key and (only_site is null or o.id=only_site)
  ), sessions as (
    -- Match the daily monitor, including active overnight shifts.
    select s.outlet_id,s.employee_id,v.late,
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
      count(*) filter(where state='verified' and late) late
    from sessions group by outlet_id
  ), week_counts as (
    select d.outlet_id,count(*) filter(where d.status='published') published,
      count(*) filter(where d.status='draft') drafts
    from sites o join private.visible_days d on d.outlet_id=o.id and d.business_id=business_key
    join public.employees staff on staff.id=d.employee_id and staff.role in ('employee','captain')
    where d.work_date between o.today-extract(isodow from o.today)::int+1
      and o.today-extract(isodow from o.today)::int+7
    group by d.outlet_id
  )
  select o.id,jsonb_build_object('id',o.id,'name',o.name,'zone',o.time_zone,'day',o.today,'rights',o.rights,
        'scheduled',coalesce(a.scheduled,0),'present',coalesce(a.present,0),
        'absent',coalesce(a.absent,0),'missing',coalesce(a.missing,0),'review',coalesce(a.review,0),'late',coalesce(a.late,0),
        'appealDay',(select min(s.work_date) from private.absence_appeals q
          join private.session_results s on s.id=q.session_id
          where s.outlet_id=o.id and not s.retired and s.state='absent' and private.display_state(s.day_id,s.state)='absent'
            and exists(select from public.employees e where e.id=person_id and e.role='captain')
            and private.can_record('captain',s.employee_id,o.id)),
        'weekComplete',coalesce(w.published>0 and w.drafts=0 and not exists(
          select from public.placements p join public.employees e on e.id=p.employee_id
          cross join generate_series(0,6) i
          cross join lateral (select o.today-extract(isodow from o.today)::int+1+i as day) date_key
          where p.outlet_id=o.id and e.active and e.role in ('employee','captain')
            and p.starts_on<=date_key.day and (p.ends_on is null or p.ends_on>date_key.day)
            and not exists(select from private.visible_days d where d.placement_id=p.id
              and d.work_date=date_key.day and d.status='published')
        ),false),
        'published',coalesce(w.published,0),'drafts',coalesce(w.drafts,0))
  from sites o left join attendance a on a.outlet_id=o.id
    left join week_counts w on w.outlet_id=o.id
$$;
