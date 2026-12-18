-- Shared aggregates, without employee, proof or GPS details. Only the wrappers choose the scope.
create function private.home_sites(person_id uuid,business_key uuid,only_site uuid)
returns table(site_id uuid,info jsonb)
language sql stable set search_path='' as $$
  with sites as materialized (
    select o.id,o.name,o.time_zone,(statement_timestamp() at time zone o.time_zone)::date today,
      coalesce(private.outlet_rights(person_id,o.id),'{}'::jsonb) rights
    from public.outlets o where o.business_id=business_key and (only_site is null or o.id=only_site)
  ), sessions as (
    -- Match the daily monitor, including active overnight shifts.
    select s.outlet_id,s.employee_id,s.starts_at,v.verified_at,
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
      count(*) filter(where state='review') review,
      count(*) filter(where state='verified' and verified_at>starts_at+
        private.grace_at(outlet_id,starts_at)*interval '1 minute') late
    from sessions group by outlet_id
  ), week_counts as (
    select d.outlet_id,count(*) filter(where d.status='published') published,
      count(*) filter(where d.status='draft') drafts
    from sites o join private.visible_days d on d.outlet_id=o.id and d.business_id=business_key
    where d.work_date between o.today-extract(isodow from o.today)::int+1
      and o.today-extract(isodow from o.today)::int+7
    group by d.outlet_id
  )
  select o.id,jsonb_build_object('id',o.id,'name',o.name,'zone',o.time_zone,'day',o.today,'rights',o.rights,
        'scheduled',coalesce(a.scheduled,0),'present',coalesce(a.present,0),
        'missing',coalesce(a.missing,0),'review',coalesce(a.review,0),'late',coalesce(a.late,0),
        'published',coalesce(w.published,0),'drafts',coalesce(w.drafts,0))
  from sites o left join attendance a on a.outlet_id=o.id
    left join week_counts w on w.outlet_id=o.id
$$;
revoke all on function private.home_sites(uuid,uuid,uuid) from public,anon,authenticated;

-- The Captain cannot select an outlet, see approval queues or query another business.
create function public.captain_home() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor record;
begin
  select id,business_id,outlet_id into actor from public.my_account()
    where role='captain' and outlet_id is not null;
  if not found then raise insufficient_privilege; end if;
  return (
    select jsonb_build_object('asOf',statement_timestamp(),'sites',jsonb_build_array(info))
    from private.home_sites(actor.id,actor.business_id,actor.outlet_id)
  );
end $$;

revoke all on function public.captain_home() from public,anon;
grant execute on function public.captain_home() to authenticated;

create function public.manager_home() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return (
    with sites as materialized (
      select site_id as id,info from private.home_sites(actor.id,actor.business_id,null)
    ), approvals as (
      -- Count requests awaiting this reviewer, not their own submissions.
      select o.id,count(*) pending,min((request->>'day')::date) earliest
      from jsonb_array_elements(public.schedule_inbox()) request
      join sites o on o.id=(request->>'site')::uuid
      where o.info->'rights'->>'approval'='true'
        and actor.id::text not in (request->>'author',request->>'person')
        and (actor.role='owner' or not (request->>'ownerOnly')::boolean)
      group by o.id
    ), accounts as (
      select (request->>'site')::uuid id,count(*) pending
      from jsonb_array_elements(public.account_inbox()) request group by 1
    )
    select jsonb_build_object('asOf',statement_timestamp(),'sites',coalesce(jsonb_agg(
      o.info || jsonb_build_object(
        'pending',coalesce(p.pending,0),'earliest',p.earliest,'accounts',coalesce(c.pending,0))
      order by o.info->>'name',o.id),'[]'::jsonb))
    from sites o left join approvals p on p.id=o.id
      left join accounts c on c.id=o.id
  );
end $$;

revoke all on function public.manager_home() from public,anon;
grant execute on function public.manager_home() to authenticated;
