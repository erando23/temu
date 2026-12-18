-- Every revision retains the source times and zone. Only the heads of the
-- published and draft chains are visible. Session IDs survive unchanged slots.
alter table public.outlets add column open_minutes integer not null default 30 check(open_minutes between 0 and 1440);

create table private.schedule_days (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  employee_id uuid not null references public.employees,
  outlet_id uuid not null references public.outlets,
  placement_id uuid not null references public.placements,
  work_date date not null,
  zone text not null,
  kind text not null check(kind in ('regular','long','split','off','leave')),
  version integer not null check(version>0),
  previous_id uuid references private.schedule_days,
  status text not null check(status in ('draft','published','replaced','discarded')),
  session_ids uuid[] not null default '{}',
  themes text[] not null default '{}',
  author_id uuid not null references public.employees,
  reason text check(length(reason)<=500),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references public.employees,
  requires_approval_at timestamptz not null
);
create unique index schedule_heads on private.schedule_days(placement_id, work_date, status)
  where status in ('draft','published');
create index schedule_week on private.schedule_days(outlet_id,work_date);
create index schedule_worker on private.schedule_days(employee_id,work_date);
create table private.work_sessions (
  id uuid primary key default gen_random_uuid(),
  original_day_id uuid not null references private.schedule_days,
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  theme text not null check(theme in ('Rimbun','Senja'))
);
create table private.schedule_questions (
  placement_id uuid not null references public.placements,
  work_date date not null,
  asked_at timestamptz not null default now(),
  primary key(placement_id,work_date)
);
alter table private.schedule_questions enable row level security;
alter table private.work_sessions enable row level security;
alter table private.schedule_days enable row level security;

-- Re-check the dated assignment after a future transfer or resignation.
create view private.visible_days as
select d.* from private.schedule_days d join public.placements p on p.id=d.placement_id
where d.status in ('published','draft') and d.work_date>=p.starts_on
  and (p.ends_on is null or d.work_date<p.ends_on or
    (d.work_date=p.ends_on and d.published_at<p.ends_at and p.ends_at>(p.ends_on::timestamp at time zone d.zone)));

create view private.active_sessions as
select s.id,d.id day_id,d.business_id,d.employee_id,d.outlet_id,d.placement_id,d.work_date,
  s.starts_at,s.ends_at,d.zone,d.themes[array_position(d.session_ids,s.id)] theme,d.version,o.open_minutes
from private.visible_days d join private.work_sessions s on s.id=any(d.session_ids)
join public.outlets o on o.id=d.outlet_id where d.status='published';

create function private.schedule_manager(site uuid) returns public.employees
language plpgsql stable set search_path='' as $$
declare actor public.employees;
begin
  select e.* into actor from public.my_account() m join public.employees e on e.id=m.id
    join public.outlets o on o.business_id=m.business_id and o.id=site
    where m.role in ('admin','owner') or (m.role='captain' and m.outlet_id=site);
  if not found then raise insufficient_privilege; end if;
  return actor;
end $$;

create function public.set_open_minutes(site uuid, minutes integer) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  update public.outlets set open_minutes=minutes where id=site and business_id=actor.business_id;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'set_open_minutes',jsonb_build_object('site',site,'minutes',minutes));
end $$;

create function public.ask_captain(work_day date) returns void
language plpgsql security definer set search_path='' as $$
declare assignment uuid;
begin
  select p.id into assignment from public.my_account() m join public.placements p on p.employee_id=m.id
    and p.outlet_id=m.outlet_id where m.role<>'owner' and p.starts_on<=work_day
    and (p.ends_on is null or p.ends_on>work_day)
    and not exists(select from private.visible_days d where d.placement_id=p.id and d.work_date=work_day and d.status='published');
  if not found then raise insufficient_privilege; end if;
  insert into private.schedule_questions values(assignment,work_day,now()) on conflict do nothing;
end $$;

create function private.day_json(d private.schedule_days, team boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'person',d.employee_id,'day',d.work_date,'kind',d.kind,'version',d.version,
    'zone',d.zone,'outlet',o.name,'status',d.status,'sessions',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'employeeId',d.employee_id,'outletId',d.outlet_id,'workDate',d.work_date,
        'zone',d.zone,'theme',d.themes[array_position(d.session_ids,s.id)],'version',d.version,'start',s.starts_at,'end',s.ends_at) order by s.starts_at)
      from private.work_sessions s where s.id=any(d.session_ids)
    ),'[]'::jsonb)) || case when team then jsonb_build_object('author',d.author_id,'reason',d.reason,
      'review',d.requires_approval_at<=statement_timestamp()) else '{}'::jsonb end
  from public.outlets o where o.id=d.outlet_id
$$;

create function public.my_schedule(first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('openMinutes',o.open_minutes,'days',coalesce((
    select jsonb_agg(private.day_json(row(d.*)::private.schedule_days,false) order by d.work_date)
    from private.visible_days d where d.employee_id=m.id and d.status='published'
      and d.work_date between first_day-1 and first_day+7
  ),'[]'::jsonb),'asked',array(select q.work_date from private.schedule_questions q
      join public.placements p on p.id=q.placement_id where p.employee_id=m.id and q.work_date between first_day and first_day+6))
    from public.my_account() m join public.outlets o on o.id=m.outlet_id
$$;

create function public.team_schedule(site uuid, first_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
begin
  return jsonb_build_object(
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'position',e.position) order by e.name,e.id)
      from public.employees e where e.active and e.role<>'owner' and exists(
        select from public.placements p where p.employee_id=e.id and p.outlet_id=site
        and daterange(p.starts_on,p.ends_on) && daterange(first_day,first_day+7)
      )),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(private.day_json(row(d.*)::private.schedule_days,true) order by d.work_date,d.version)
      from private.visible_days d where d.outlet_id=site and d.work_date between first_day and first_day+6),'[]'::jsonb),
    'requests',coalesce((select jsonb_agg(jsonb_build_object('person',p.employee_id,'day',q.work_date,'name',e.name)
      order by q.work_date) from private.schedule_questions q join public.placements p on p.id=q.placement_id
      join public.employees e on e.id=p.employee_id
      where p.outlet_id=site and q.work_date>=p.starts_on and (p.ends_on is null or q.work_date<p.ends_on)
      and not exists(select from private.visible_days d where d.placement_id=p.id and d.work_date=q.work_date and d.status='published')
    ),'[]'::jsonb)
  );
end $$;


create function private.check_slots(d private.schedule_days, include_drafts boolean) returns void
language plpgsql set search_path='' as $$
begin
  if exists(
    select from private.visible_days other
    join private.work_sessions occupied on occupied.id=any(other.session_ids)
    join private.work_sessions proposed on proposed.id=any(d.session_ids)
    where other.employee_id=d.employee_id and other.work_date between d.work_date-1 and d.work_date+1
      and other.work_date<>d.work_date and (include_drafts or other.status='published')
      and occupied.starts_at<proposed.ends_at and occupied.ends_at>proposed.starts_at
  ) then raise exception 'Jam bentrok dengan jadwal hari lain.'; end if;
end $$;

create function private.save_day(actor public.employees, site public.outlets, entry jsonb) returns integer
language plpgsql set search_path='' as $$
declare
  person uuid:=(entry->>'person')::uuid;
  work_day date:=(entry->>'day')::date;
  slots jsonb:=entry->'sessions';
  category text:=entry->>'kind';
  note text:=nullif(trim(entry->>'reason'),'');
  assignment public.placements;
  prev private.schedule_days;
  draft private.schedule_days;
  d private.schedule_days;
  slot jsonb;
  sid uuid;
  start_time timestamptz;
  end_time timestamptz;
  first_start timestamptz;
  deadline timestamptz;
  previous_end timestamptz;
  starts timestamptz[]:='{}';
  ends timestamptz[]:='{}';
  themes_list text[]:='{}';
  ids uuid[]:='{}';
begin
  perform from public.employees e where e.id=person and e.active and e.role<>'owner' and e.business_id=site.business_id for update;
  if not found then raise insufficient_privilege; end if;
  select * into assignment from public.placements p where p.employee_id=person and p.outlet_id=site.id
    and p.starts_on<=work_day and (p.ends_on is null or work_day<p.ends_on);
  if not found then raise exception 'Periksa penempatan pada tanggal yang dipilih.'; end if;
  select * into prev from private.schedule_days where placement_id=assignment.id and work_date=work_day and status='published';
  select * into draft from private.schedule_days where placement_id=assignment.id and work_date=work_day and status='draft';
  if coalesce(draft.id,prev.id) is distinct from (entry->>'expected')::uuid
    then raise exception 'Jadwal sudah berubah. Muat ulang sebelum menyimpan.'; end if;
  if jsonb_typeof(slots) is distinct from 'array' or jsonb_array_length(slots) <>
    (case when category in ('leave','off') then 0 when category='split' then 2
          when category in ('long','regular') then 1 else -1 end)
    then raise exception 'Periksa jumlah sesi.'; end if;

  -- Always compare against the published start, even if the proposed edit
  -- moves an already-started shift to a future time or changes it to a day off.
  select min(starts_at) into deadline from private.work_sessions where id=any(prev.session_ids);
  if prev.id is not null and deadline is null then deadline:=work_day::timestamp at time zone prev.zone; end if;
  for slot in select value from jsonb_array_elements(slots) loop
    if not coalesce((slot->>'start')~'^([01][0-9]|2[0-3]):[0-5][0-9]$' and
      (slot->>'end')~'^([01][0-9]|2[0-3]):[0-5][0-9]$' and slot->>'theme' in ('Rimbun','Senja'),false)
      then raise exception 'Jam atau tema sesi tidak valid.'; end if;
    start_time:=(work_day+(slot->>'start')::time) at time zone site.time_zone;
    end_time:=(work_day+(slot->>'end')::time) at time zone site.time_zone;
    if end_time<start_time then end_time:=end_time+interval '24 hours'; end if;
    if start_time=end_time or start_time<previous_end then raise exception 'Jam sesi kosong atau bentrok.'; end if;
    if start_time<assignment.starts_at or start_time>=assignment.ends_at then raise exception 'Periksa waktu penempatan.'; end if;
    first_start:=coalesce(first_start,start_time);
    previous_end:=end_time;
    starts:=array_append(starts,start_time);
    ends:=array_append(ends,end_time);
    themes_list:=array_append(themes_list,slot->>'theme');
  end loop;
  deadline:=least(deadline,coalesce(first_start,work_day::timestamp at time zone site.time_zone));
  if deadline<=clock_timestamp() and note is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
  if draft.id is not null then update private.schedule_days set status='discarded' where id=draft.id; end if;
  insert into private.schedule_days(business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
    previous_id,status,author_id,reason,requires_approval_at)
    values(site.business_id,person,site.id,assignment.id,work_day,site.time_zone,category,coalesce(prev.version,0)+1,
      prev.id,'draft',actor.id,note,deadline) returning * into d;
  for i in 1..cardinality(starts) loop
    start_time:=starts[i];
    end_time:=ends[i];
    select id into sid from private.work_sessions where id=any(prev.session_ids)
      and starts_at=start_time and ends_at=end_time;
    if sid is null then
      insert into private.work_sessions(original_day_id,starts_at,ends_at,theme)
        values(d.id,start_time,end_time,themes_list[i]) returning id into sid;
    end if;
    ids:=array_append(ids,sid);
  end loop;
  update private.schedule_days set session_ids=ids,themes=themes_list where id=d.id returning * into d;
  perform private.check_slots(d,true);
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(site.business_id,actor.id,person,'save_schedule',jsonb_build_object('id',d.id,'site',site.id,'day',work_day,
      'reason',note,'prior',prev.id,'replacedDraft',draft.id,'version',d.version));
  return 1;
end $$;

create function public.save_schedule(site uuid,entries jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  o public.outlets;
  entry jsonb;
  n integer:=0;
begin
  select * into strict o from public.outlets where id=site for update;
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 2000
    then raise exception 'Periksa pilihan jadwal.'; end if;
  for entry in select value from jsonb_array_elements(entries) order by value->>'person',value->>'day' loop
    n:=n+private.save_day(actor,o,entry);
  end loop;
  return n;
end $$;

create function public.publish_schedule(site uuid,first_day date,drafts uuid[],approve boolean default true) returns integer
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  d private.schedule_days;
  n integer:=0;
  review boolean;
begin
  perform from public.outlets where id=site for update;
  if extract(isodow from first_day)<>1 or coalesce(cardinality(drafts),0)=0 or approve is null
    then raise exception 'Pilih draf dalam satu pekan mulai Senin.'; end if;
  for d in select * from private.schedule_days where outlet_id=site and status='draft'
    and work_date between first_day and first_day+6 and id=any(drafts) order by employee_id,work_date for update loop
    perform from public.employees e where e.id=d.employee_id and e.active for update;
    if not found or not exists(select from private.visible_days where id=d.id)
      then raise exception 'Penempatan sudah berubah. Muat ulang jadwal.'; end if;
    review:=d.requires_approval_at<=clock_timestamp();
    if approve then
      if review and d.reason is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
      if review and (actor.role not in ('admin','owner') or actor.id in (d.employee_id,d.author_id)
        or (actor.role<>'owner' and exists(select from public.employees e where e.id=d.employee_id and e.role in ('admin','captain'))))
        then raise insufficient_privilege; end if;
      perform private.check_slots(d,false);
      update private.schedule_days set status='replaced' where id=d.previous_id;
      update private.schedule_days set status='published',published_at=clock_timestamp(),published_by=actor.id where id=d.id;
    else
      if actor.id<>d.author_id and actor.role='captain' then raise insufficient_privilege; end if;
      update private.schedule_days set status='discarded' where id=d.id;
    end if;
    insert into public.audit_log(business_id,actor_id,subject_id,action,details)
      values(d.business_id,actor.id,d.employee_id,case when approve then 'publish_schedule' else 'discard_schedule' end,
        jsonb_build_object('site',site,'day',d.work_date,'id',d.id,'version',d.version,'prior',d.previous_id,
          'author',d.author_id,'review',review,'reason',d.reason,'sessions',d.session_ids));
    n:=n+1;
  end loop;
  if n<>cardinality(drafts) then raise exception 'Draf sudah berubah. Muat ulang jadwal.'; end if;
  return n;
end $$;

revoke all on all functions in schema private from public,anon,authenticated;
revoke all on function public.set_open_minutes(uuid,integer),public.ask_captain(date),public.my_schedule(date),
  public.team_schedule(uuid,date),public.save_schedule(uuid,jsonb),public.publish_schedule(uuid,date,uuid[],boolean)
  from public,anon,authenticated;
grant execute on function public.set_open_minutes(uuid,integer),public.ask_captain(date),public.my_schedule(date),
  public.team_schedule(uuid,date),public.save_schedule(uuid,jsonb),public.publish_schedule(uuid,date,uuid[],boolean)
  to authenticated;
