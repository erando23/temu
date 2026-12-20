-- Libur never requires a typed explanation. Keep the existing approval
-- deadlines, attendance evidence checks, audit trail and outlet permissions.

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
  if category<>'off' and deadline<=clock_timestamp() and note is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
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

create or replace function private.save_schedule(site uuid,entries jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  o public.outlets;
  entry jsonb;
  d private.schedule_days;
  n integer:=0;
begin
  select * into strict o from public.outlets where id=site for update;
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 2000
    then raise exception 'Periksa pilihan jadwal.'; end if;
  for entry in select value from jsonb_array_elements(entries) order by value->>'person',value->>'day' loop
    n:=n+private.save_day(actor,o,entry);
    select * into strict d from private.schedule_days where employee_id=(entry->>'person')::uuid
      and outlet_id=site and work_date=(entry->>'day')::date and status='draft';
    perform private.check_shift(d,actor);
    if d.kind<>'off' and d.reason is null and private.schedule_has_proof(d.previous_id) then
      raise exception 'Sudah ada bukti kehadiran. Tuliskan alasan perubahan.';
    end if;
  end loop;
  return n;
end $$;

create or replace function private.publish_schedule(site uuid,first_day date,drafts uuid[],approve boolean default true) returns integer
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
    review:=started or target_role='captain' or d.employee_id=d.author_id;
    if approve then
      perform private.check_shift(d,actor);
      if started and d.kind<>'off' and d.reason is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
      -- A manager may sign their own proposal for someone else until the
      -- earlier of the old/new start times, provided there is no proof.
      if actor.id=d.employee_id or (review and actor.role not in ('admin','owner'))
        or (started and (actor.id=d.author_id or (actor.role<>'owner' and target_role in ('admin','captain'))))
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

create or replace function public.manager_home() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return (
    with sites as materialized (
      select site_id as id,info from private.home_sites(actor.id,actor.business_id,null)
    ), approvals as (
      -- All actionable drafts count, including ordinary shifts that do not
      -- require a separate reviewer. Keep the personal and correction rules.
      select o.id,count(*) pending,min(d.work_date) earliest
      from sites o
      join private.visible_days d on d.outlet_id=o.id and d.business_id=actor.business_id
      join public.employees e on e.id=d.employee_id and e.active
      where o.info->'rights'->>'approval'='true' and d.status='draft'
        and actor.id<>d.employee_id
        and ((d.requires_approval_at>statement_timestamp() and not private.schedule_has_proof(d.previous_id))
          or (actor.id<>d.author_id and (d.kind='off' or d.reason is not null)
            and (actor.role='owner' or e.role not in ('admin','captain'))))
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
