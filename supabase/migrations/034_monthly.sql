create or replace function public.save_schedule(site uuid,entries jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
  n integer;
  entry jsonb;
  selected text;
  profile text;
  expected jsonb;
begin
  perform private.require_operation(site,'planning');
  if exists(select from jsonb_array_elements(entries) x join public.employees e on e.id=(x->>'person')::uuid
    where e.role in ('admin','purchasing')) then raise insufficient_privilege; end if;
  n:=private.save_schedule(site,entries);
  for entry in select value from jsonb_array_elements(entries) where value ? 'choice' loop
    selected:=entry->>'choice';
    if selected='off' and entry->>'kind'='off' then continue; end if;
    if selected is null or selected not in ('regular','night','long','split') or
      (entry->>'kind') is distinct from (case when selected='night' then 'regular' else selected end)
      then raise exception 'Periksa jenis shift.'; end if;
    if exists(select from public.outlets where id=site and lower(trim(name))='dapur produksi') then
      expected:='[{"start":"08:30","end":"15:30","theme":"Rimbun"}]'::jsonb;
    else
      select case when e.role='captain' then 'captain' else private.shift_job(e.position) end into strict profile
        from public.employees e where e.id=(entry->>'person')::uuid;
      select h.slots into expected from private.shift_hours h
        where h.outlet_id=site and h.choice=selected and h.job in ('',profile)
        order by (h.job=profile) desc limit 1;
    end if;
    if expected is null or expected is distinct from (entry->'sessions') then
      raise exception 'Jam shift berubah atau belum diatur. Muat ulang dan pilih shift kembali.';
    end if;
  end loop;
  return n;
end $$;

create or replace function private.team_schedule(site uuid, first_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  production boolean;
begin
  select lower(trim(name))='dapur produksi' into strict production from public.outlets where id=site;
  return jsonb_build_object(
    'production',production,
    'templates',coalesce((select jsonb_agg(jsonb_build_object('job',h.job,'choice',h.choice,'slots',h.slots)
      order by h.job,h.choice) from private.shift_hours h where h.outlet_id=site),'[]'::jsonb),
    'declined',coalesce((select jsonb_agg(jsonb_build_object('note',a.details->>'note','day',d.work_date,'person',d.employee_id)
      order by a.at_time desc) from public.audit_log a join private.schedule_days d on a.details->>'id'=d.id::text
      where a.action='reject_schedule' and a.business_id=actor.business_id and d.outlet_id=site
      and d.author_id=actor.id and d.work_date between first_day and first_day+6 and not exists(
        select from private.schedule_days newer where newer.employee_id=d.employee_id
          and newer.work_date=d.work_date and newer.created_at>d.created_at)),'[]'::jsonb),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'position',e.position,
      'job',case when e.role='captain' then 'captain' else private.shift_job(e.position) end,
      'kinds',private.shift_kinds(e,production,site),'captain',e.role='captain') order by e.name,e.id)
      from public.employees e where e.active and e.role in ('employee','captain') and exists(
        select from public.placements p where p.employee_id=e.id and p.outlet_id=site
        and daterange(p.starts_on,p.ends_on) && daterange(first_day,first_day+7)
      )),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(private.day_json(row(d.*)::private.schedule_days,true)
      || case when e.role='captain' or private.schedule_has_proof(d.previous_id) then jsonb_build_object(
        'review',true,'ownerOnly',e.role='admin' or (e.role='captain' and
          (d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id)))) else '{}'::jsonb end
      order by d.work_date,d.version)
      from private.visible_days d join public.employees e on e.id=d.employee_id and e.role in ('employee','captain') where d.outlet_id=site and d.work_date between first_day and first_day+6),'[]'::jsonb),
    'requests',coalesce((select jsonb_agg(jsonb_build_object('person',p.employee_id,'day',q.work_date,'name',e.name)
      order by q.work_date) from private.schedule_questions q join public.placements p on p.id=q.placement_id
      join public.employees e on e.id=p.employee_id
      where p.outlet_id=site and q.work_date>=p.starts_on and (p.ends_on is null or q.work_date<p.ends_on)
      and not exists(select from private.visible_days d where d.placement_id=p.id and d.work_date=q.work_date and d.status='published')
    ),'[]'::jsonb)
  );
end $$;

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
          where s.outlet_id=o.id and not s.retired and s.state='absent'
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

-- The assignment defines the work date and timezone, not the kiosk used to clock in.
create function public.monthly_schedule(month_start date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  if month_start is null or extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'role',e.role,
    'outlet',o.name,'zone',o.time_zone,'days',(
      select jsonb_agg(jsonb_build_object('day',dt,'id',d.id,'off',d.kind='off',
        'locked',dt<(statement_timestamp() at time zone o.time_zone)::date or
          dt<p.starts_on or (p.ends_on is not null and p.ends_on<=dt) or
          coalesce(d.status='draft' or d.kind='leave' or private.schedule_has_proof(d.id)
            or (dt=(statement_timestamp() at time zone o.time_zone)::date and
              (d.kind='off' or exists(select from private.work_sessions w where w.id=any(d.session_ids)
                and w.starts_at<=statement_timestamp()))),false),
        'sessions',coalesce((select jsonb_agg(jsonb_build_object('start',to_char(w.starts_at at time zone d.zone,'HH24:MI'),
           'end',to_char(w.ends_at at time zone d.zone,'HH24:MI')) order by w.starts_at)
          from private.work_sessions w where w.id=any(d.session_ids)),'[]')) order by dt)
      from generate_series(0,30) n cross join lateral (select month_start+n dt) k
      left join lateral (select * from private.visible_days x where x.placement_id=p.id and x.work_date=dt
        order by x.status limit 1) d on true
      where dt<month_start+interval '1 month'))
    order by (e.id=actor.id) desc,e.name,e.id)
    from public.employees e join public.placements p on p.employee_id=e.id
    join public.outlets o on o.id=p.outlet_id
    where e.business_id=actor.business_id and e.active and (e.role='purchasing' or
      (e.role='admin' and (e.id=actor.id or actor.role='owner')))
      and p.starts_at<=statement_timestamp() and (p.ends_at is null or p.ends_at>statement_timestamp())), '[]');
end $$;

create function public.save_monthly_schedule(person uuid,month_start date,slots jsonb,days_off date[],expected jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); target jsonb; site public.outlets; item jsonb; dt date;
  off_day boolean; d private.schedule_days; total int:=0; sessions jsonb; role_key text;
begin
  select o.* into site from public.placements p join public.outlets o on o.id=p.outlet_id
    where p.employee_id=person and p.starts_at<=statement_timestamp() and (p.ends_at is null or p.ends_at>statement_timestamp())
    and o.business_id=actor.business_id for update of o;
  if not found then raise insufficient_privilege; end if;
  perform from public.employees where id=person for update;
  select obj into target from jsonb_array_elements(public.monthly_schedule(month_start)) obj where obj->>'id'=person::text;
  if target is null then raise insufficient_privilege; end if;
  role_key:=target->>'role';
  if expected is distinct from target->'days' then raise exception 'Jadwal berubah. Muat ulang.'; end if;
  if jsonb_typeof(slots) is distinct from 'array' or jsonb_array_length(slots) not between 1 and 2
    or (role_key='admin' and jsonb_array_length(slots)<>2)
    or days_off is null or exists(select from unnest(days_off) x where x is null or x<month_start or x>=month_start+interval '1 month')
    then raise invalid_parameter_value; end if;
  select jsonb_agg(jsonb_build_object('start',v->>'start','end',v->>'end',
     'theme',case when ord=2 or v->>'start'>='15:00' then 'Senja' else 'Rimbun' end) order by ord)
    into sessions from jsonb_array_elements(slots) with ordinality a(v,ord);
  for item in select value from jsonb_array_elements(expected) loop
    dt:=(item->>'day')::date;
    off_day:=dt=any(days_off);
    if (item->>'locked')::boolean or (dt=(clock_timestamp() at time zone site.time_zone)::date and
       (off_day or (dt+(sessions->0->>'start')::time) at time zone site.time_zone<=clock_timestamp())) then continue; end if;
    if (off_day and (item->>'off')::boolean) or (not off_day and item->'sessions'=slots) then continue; end if;
    perform private.save_day(actor,site,jsonb_build_object('person',person,'day',dt,'expected',item->>'id',
      'kind',case when off_day then 'off' when jsonb_array_length(slots)=2 then 'split' else 'regular' end,
      'sessions',case when off_day then '[]'::jsonb else sessions end));
    select * into strict d from private.schedule_days where employee_id=person and work_date=dt and status='draft' and outlet_id=site.id;
    if private.schedule_has_proof(d.previous_id) then raise exception 'Sudah ada bukti kehadiran.'; end if;
    update private.schedule_days set status='replaced' where id=d.previous_id;
    update private.schedule_days set status='published',published_by=actor.id,published_at=clock_timestamp() where id=d.id;
    total:=total+1;
  end loop;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,person,'monthly_schedule',jsonb_build_object('month',month_start,'days',total));
  return total;
end $$;
revoke all on function public.monthly_schedule(date),public.save_monthly_schedule(uuid,date,jsonb,date[],jsonb) from public,anon;
grant execute on function public.monthly_schedule(date),public.save_monthly_schedule(uuid,date,jsonb,date[],jsonb) to authenticated;
