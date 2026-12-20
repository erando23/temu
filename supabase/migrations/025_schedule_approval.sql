-- Retain the public wrapper from 022 (per-outlet approval permission).
-- Personal drafts go to another manager, including on the weekly board.

create or replace function private.day_json(d private.schedule_days, team boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'person',d.employee_id,'day',d.work_date,'kind',d.kind,'version',d.version,
    'zone',d.zone,'outlet',o.name,'status',d.status,'sessions',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'employeeId',d.employee_id,'outletId',d.outlet_id,'workDate',d.work_date,
        'zone',d.zone,'openMinutes',s.open_minutes,'theme',d.themes[array_position(d.session_ids,s.id)],'version',d.version,'start',s.starts_at,'end',s.ends_at) order by s.starts_at)
      from private.session_windows s where s.id=any(d.session_ids) and s.in_placement
    ),'[]'::jsonb)) || case when team then jsonb_build_object('author',d.author_id,'reason',d.reason,
      'ownerOnly',exists(select from public.employees e where e.id=d.employee_id and e.role in ('admin','captain')),
      'review',d.employee_id=d.author_id or d.requires_approval_at<=statement_timestamp()) else '{}'::jsonb end
  from public.outlets o where o.id=d.outlet_id
$$;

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
      if started and d.reason is null then raise exception 'Tuliskan alasan perubahan setelah mulai.'; end if;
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

create or replace function public.schedule_inbox() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return coalesce((
    select jsonb_agg(private.day_json(row(d.*)::private.schedule_days,true) ||
      jsonb_build_object('site',d.outlet_id,'name',e.name,'position',e.position,'by',a.name,
        'previous',case when old.id is not null then private.day_json(old,false) end,
        'started',d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id),
        'ownerOnly',e.role in ('captain','admin') and
          (d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id)))
      order by d.work_date,d.created_at)
    from private.visible_days d
    join public.employees e on e.id=d.employee_id and e.active
    join public.employees a on a.id=d.author_id
    left join private.schedule_days old on old.id=d.previous_id
    where d.business_id=actor.business_id and d.status='draft'
      and (e.role='captain' or d.employee_id=d.author_id or d.requires_approval_at<=statement_timestamp() or private.schedule_has_proof(d.previous_id))
  ),'[]'::jsonb);
end $$;

create or replace function public.manager_home() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return (
    with sites as materialized (
      select site_id as id,info from private.home_sites(actor.id,actor.business_id,null)
    ), approvals as (
      -- Show only requests this reviewer can approve.
      select o.id,count(*) pending,min((request->>'day')::date) earliest
      from jsonb_array_elements(public.schedule_inbox()) request
      join sites o on o.id=(request->>'site')::uuid
      where o.info->'rights'->>'approval'='true'
        and actor.id::text<>request->>'person'
        and (actor.id::text<>request->>'author' or not (request->>'started')::boolean)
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
