-- Store only overrides. An empty job identifies the outlet-wide default.
create table if not exists private.shift_hours (
  outlet_id uuid references public.outlets on delete cascade,
  job text not null,
  choice text not null check (choice in ('regular','night','long','split')),
  slots jsonb not null,
  primary key(outlet_id,job,choice)
);
revoke all on private.shift_hours from public,anon,authenticated;

create or replace function private.shift_job(label text) returns text
language sql immutable set search_path='' as $$
  select case lower(trim(label)) when 'kitchen' then 'staff kitchen' else lower(trim(label)) end
$$;
revoke all on function private.shift_job(text) from public,anon,authenticated;

create or replace function public.set_shift_hours(site uuid,job text,choice text,slots jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  outlet public.outlets;
  key text:=private.shift_job(job);
  slot jsonb;
  normalized jsonb:='[]';
  previous time;
  a time;
  b time;
begin
  select * into outlet from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  if lower(trim(outlet.name))='dapur produksi' then raise exception 'Jam DAPUR Produksi tetap 08.30–15.30.'; end if;
  if key is null or length(key)>80 or choice is null or choice not in ('regular','night','long','split')
    or (key='kitchen spv' and choice<>'long') or (choice='split' and key not in ('','captain'))
    then raise exception 'Periksa jabatan dan jenis shift.'; end if;
  if slots is null then
    delete from private.shift_hours h where h.outlet_id=site and h.job=key and h.choice=set_shift_hours.choice;
    normalized:=null;
  else
    if jsonb_typeof(slots)<>'array' or jsonb_array_length(slots)<>(case when choice='split' then 2 else 1 end)
      then raise exception 'Periksa jumlah sesi.'; end if;
    for slot in select value from jsonb_array_elements(slots) loop
      if not coalesce((slot->>'start')~'^([01][0-9]|2[0-3]):[0-5][0-9]$' and
        (slot->>'end')~'^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$',false)
        then raise exception 'Gunakan jam 00.00 sampai 24.00.'; end if;
      a:=(slot->>'start')::time;
      b:=(slot->>'end')::time;
      if a=b then raise exception 'Jam mulai dan selesai sama.'; end if;
      if b=time '00:00' then b:=time '24:00'; end if;
      if a=b or previous>a or (choice='split' and previous is null and b<a)
        then raise exception 'Jam sesi kosong atau bertabrakan.'; end if;
      normalized:=normalized||jsonb_build_array(jsonb_build_object(
        'start',slot->>'start','end',left(b::text,5),
        'theme',case when choice='night' or previous is not null then 'Senja' else 'Rimbun' end));
      previous:=b;
    end loop;
    insert into private.shift_hours values(site,key,choice,normalized)
      on conflict on constraint shift_hours_pkey do update set slots=excluded.slots;
  end if;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'set_shift_hours',jsonb_build_object('site',site,'job',key,'choice',choice,'slots',normalized));
end $$;

create or replace function private.save_day(actor public.employees, site public.outlets, entry jsonb) returns integer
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
      (slot->>'end')~'^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' and slot->>'theme' in ('Rimbun','Senja'),false)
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

create or replace function private.check_shift(d private.schedule_days, actor public.employees)
returns void language plpgsql set search_path='' as $$
declare
  worker public.employees;
  production boolean;
  selected text;
  profile text;
  configured jsonb;
  actual jsonb;
begin
  select * into strict worker from public.employees where id=d.employee_id;
  select lower(trim(name))='dapur produksi' into strict production from public.outlets where id=d.outlet_id;
  if d.zone is distinct from (select time_zone from public.outlets where id=d.outlet_id) then
    raise exception 'Zona waktu outlet berubah. Buat ulang draf dengan waktu setempat.';
  end if;
  if production and actor.role='captain' then raise insufficient_privilege; end if;
  if not (d.kind=any(private.shift_kinds(worker,production,d.outlet_id))) then
    raise exception 'Jenis shift tidak diizinkan untuk jabatan ini.';
  end if;
  if production and d.kind='long' and not exists (
    select from private.work_sessions s where s.id=d.session_ids[1]
    and s.starts_at=(d.work_date+time '08:30') at time zone d.zone
    and s.ends_at=(d.work_date+time '15:30') at time zone d.zone
  ) then raise exception 'Jam Full DAPUR Produksi harus 08.30–15.30.'; end if;
  if d.kind='off' or production then return; end if;
  -- Validate at save and again at publication, even when a manager approves.
  if actor.role='captain' or exists(select from public.employees where id=d.author_id and role='captain') then
    profile:=case when worker.role='captain' then 'captain' else private.shift_job(worker.position) end;
    selected:=case when d.kind='regular' and d.themes[1]='Senja' then 'night' else d.kind end;
    select h.slots into configured from private.shift_hours h
      where h.outlet_id=d.outlet_id and h.job in ('',profile) and h.choice=selected
      order by (h.job=profile) desc limit 1;
    if configured is null then raise exception 'Jam shift belum diatur. Hubungi Admin.'; end if;
    select jsonb_agg(jsonb_build_object(
      'start',to_char(s.starts_at at time zone d.zone,'HH24:MI'),
      'end',case when (s.ends_at at time zone d.zone)::time=time '00:00' then '24:00'
        else to_char(s.ends_at at time zone d.zone,'HH24:MI') end,
      'theme',d.themes[array_position(d.session_ids,s.id)]) order by s.starts_at)
      into actual from private.work_sessions s where s.id=any(d.session_ids);
    if actual is distinct from configured then
      raise exception 'Jam shift berbeda dari aturan saat ini. Muat ulang dan pilih kembali jenis shift.';
    end if;
  end if;
end $$;

create or replace function public.team_schedule(site uuid, first_day date) returns jsonb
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
      from public.employees e where e.active and e.role<>'owner' and exists(
        select from public.placements p where p.employee_id=e.id and p.outlet_id=site
        and daterange(p.starts_on,p.ends_on) && daterange(first_day,first_day+7)
      )),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(private.day_json(row(d.*)::private.schedule_days,true)
      || case when e.role='captain' or private.schedule_has_proof(d.previous_id) then jsonb_build_object(
        'review',true,'ownerOnly',e.role='admin' or (e.role='captain' and
          (d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id)))) else '{}'::jsonb end
      order by d.work_date,d.version)
      from private.visible_days d join public.employees e on e.id=d.employee_id where d.outlet_id=site and d.work_date between first_day and first_day+6),'[]'::jsonb),
    'requests',coalesce((select jsonb_agg(jsonb_build_object('person',p.employee_id,'day',q.work_date,'name',e.name)
      order by q.work_date) from private.schedule_questions q join public.placements p on p.id=q.placement_id
      join public.employees e on e.id=p.employee_id
      where p.outlet_id=site and q.work_date>=p.starts_on and (p.ends_on is null or q.work_date<p.ends_on)
      and not exists(select from private.visible_days d where d.placement_id=p.id and d.work_date=q.work_date and d.status='published')
    ),'[]'::jsonb)
  );
end $$;

create or replace function public.publish_schedule(site uuid,first_day date,drafts uuid[],approve boolean default true) returns integer
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  d private.schedule_days;
  n integer:=0;
  review boolean;
  target_role text;
  started boolean;
begin
  perform from public.outlets where id=site for update;
  if extract(isodow from first_day)<>1 or coalesce(cardinality(drafts),0)=0 or approve is null
    then raise exception 'Pilih draf dalam satu pekan mulai Senin.'; end if;
  for d in select * from private.schedule_days where outlet_id=site and status='draft'
    and work_date between first_day and first_day+6 and id=any(drafts) order by employee_id,work_date for update loop
    select e.role into target_role from public.employees e where e.id=d.employee_id and e.active for update;
    if not found or not exists(select from private.visible_days where id=d.id)
      then raise exception 'Penempatan sudah berubah. Muat ulang jadwal.'; end if;
    started:=d.requires_approval_at<=clock_timestamp() or private.schedule_has_proof(d.previous_id);
    review:=started or target_role='captain';
    if approve then
      perform private.check_shift(d,actor);
      if started and d.reason is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
      if review and (actor.role not in ('admin','owner') or actor.id in (d.employee_id,d.author_id)
        or (started and actor.role<>'owner' and target_role in ('admin','captain')))
        then raise insufficient_privilege; end if;
      perform private.check_slots(d,false);
      update private.schedule_days set status='replaced' where id=d.previous_id;
      update private.schedule_days set status='published',published_at=clock_timestamp(),published_by=actor.id where id=d.id;
    else
      if actor.id<>d.author_id and (actor.role='captain' or review)
        then raise insufficient_privilege; end if;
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

-- Only pending schedule changes are exposed, across this business's outlets.
create or replace function public.schedule_inbox() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return coalesce((
    select jsonb_agg(private.day_json(row(d.*)::private.schedule_days,true) ||
      jsonb_build_object('site',d.outlet_id,'name',e.name,'position',e.position,'by',a.name,
        'previous',case when old.id is not null then private.day_json(old,false) end,
        'ownerOnly',e.role in ('captain','admin') and
          (d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id)))
      order by d.work_date,d.created_at)
    from private.visible_days d
    join public.employees e on e.id=d.employee_id and e.active
    join public.employees a on a.id=d.author_id
    left join private.schedule_days old on old.id=d.previous_id
    where d.business_id=actor.business_id and d.status='draft'
      and (e.role='captain' or d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id))
  ),'[]'::jsonb);
end $$;

create or replace function public.reject_schedule(site uuid,draft uuid,note text) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
  item jsonb;
begin
  if nullif(trim(note),'') is null or length(note)>500 then raise exception 'Tuliskan alasan penolakan.'; end if;
  perform from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  select value into item from jsonb_array_elements(public.schedule_inbox())
    where value->>'id'=draft::text and value->>'site'=site::text;
  if item is null or actor.id::text in (item->>'author',item->>'person')
    or ((item->>'ownerOnly')::boolean and actor.role<>'owner') then raise insufficient_privilege; end if;
  update private.schedule_days set status='discarded'
    where id=draft and outlet_id=site and business_id=actor.business_id and status='draft';
  if not found then raise exception 'Draf sudah berubah. Muat ulang pengajuan.'; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,(item->>'person')::uuid,'reject_schedule',
      jsonb_build_object('id',draft,'note',trim(note),'day',item->>'day','site',site));
end $$;
revoke all on function public.schedule_inbox(), public.reject_schedule(uuid,uuid,text),
  public.set_shift_hours(uuid,text,text,jsonb) from public,anon;
grant execute on function public.schedule_inbox(), public.reject_schedule(uuid,uuid,text),
  public.set_shift_hours(uuid,text,text,jsonb) to authenticated;

-- Show decisions, excluding withdrawn drafts and routine publication.
create or replace function public.schedule_decisions() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return coalesce((select jsonb_agg(item order by decided desc) from (
    select a.at_time decided,private.day_json(d,true)||jsonb_build_object(
      'site',d.outlet_id,'name',e.name,'position',e.position,'by',author.name,
      'reviewer',reviewer.name,'accepted',a.action='publish_schedule','note',a.details->>'note',
      'decided',a.at_time) item
    from public.audit_log a
    join private.schedule_days d on d.business_id=a.business_id and d.id::text=a.details->>'id'
    join public.employees e on e.id=d.employee_id
    join public.employees author on author.id=d.author_id
    join public.employees reviewer on reviewer.id=a.actor_id
    where a.business_id=actor.business_id and
      (a.action='reject_schedule' or (a.action='publish_schedule' and a.details->>'review'='true'))
    order by a.at_time desc limit 50
  ) decisions),'[]'::jsonb);
end $$;
revoke all on function public.schedule_decisions() from public,anon;
grant execute on function public.schedule_decisions() to authenticated;

-- List only the type of request. Private data stays behind review_status.
create or replace function public.account_inbox() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('person',s.id,'name',s.name,
    'position',s.position,'site',s.outlet_id,'outlet',s.outlet,
    'profile',r.profile_request is not null,'device',r.device_request is not null) order by s.name,s.id)
    from private.active_staff s join private.registration r on r.employee_id=s.id
    where s.business_id=actor.business_id and s.id<>actor.id and s.role<>'owner'
      and (s.role<>'admin' or actor.role='owner')
      and (r.profile_request is not null or r.device_request is not null)
      and public.can_access('manage_people',s.outlet_id,s.id)), '[]'::jsonb);
end $$;
revoke all on function public.account_inbox() from public,anon;
grant execute on function public.account_inbox() to authenticated;
