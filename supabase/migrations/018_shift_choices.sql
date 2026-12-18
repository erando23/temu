-- Permission is scoped to a Captain and outlet. No account is opted in by role alone.
create table private.split_permissions (
  site_id uuid references public.outlets on delete cascade,
  person_id uuid references public.employees on delete cascade,
  primary key(site_id,person_id)
);
revoke all on private.split_permissions from public,anon,authenticated;

create function public.set_split_permission(site uuid,person uuid,enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
begin
  if actor.role not in ('owner','admin') or enabled is null then raise insufficient_privilege; end if;
  perform from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.employees e where e.id=person and e.business_id=actor.business_id and e.role='captain'
    and e.active and exists(select from public.placements p where p.outlet_id=site and p.employee_id=e.id
      and (p.ends_on is null or p.ends_on>current_date)) for update;
  if not found then raise insufficient_privilege; end if;
  if enabled then
    insert into private.split_permissions values(site,person) on conflict do nothing;
  else
    delete from private.split_permissions where site_id=site and person_id=person;
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,person,'set_split_permission',jsonb_build_object('site',site,'enabled',enabled));
end $$;
revoke all on function public.set_split_permission(uuid,uuid,boolean) from public,anon;
grant execute on function public.set_split_permission(uuid,uuid,boolean) to authenticated;

create function private.schedule_has_proof(previous uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select from private.schedule_days prior where prior.id=previous and (
    exists(select from private.qr_receipts r where r.session_id=any(prior.session_ids))
    or exists(select from private.incidents i where i.session_id=any(prior.session_ids))
    or exists(select from private.time_proposals t where t.session_id=any(prior.session_ids))
  ))
$$;
revoke all on function private.schedule_has_proof(uuid) from public,anon,authenticated;

-- The same choices drive individual edits, rotations, copies and publication.
create or replace function private.shift_kinds(e public.employees, production boolean, site uuid)
returns text[] language sql stable set search_path='' as $$
  select case
    when production or lower(trim(e.position))='kitchen spv' then array['long','off']
    when e.role='captain' and exists(select from private.split_permissions
      where person_id=e.id and site_id=site) then array['regular','long','split','off']
    else array['regular','long','off']
  end
$$;

create or replace function private.check_shift(d private.schedule_days, actor public.employees)
returns void language plpgsql set search_path='' as $$
declare
  worker public.employees;
  production boolean;
begin
  select * into strict worker from public.employees where id=d.employee_id;
  select lower(trim(name))='dapur produksi' into strict production from public.outlets where id=d.outlet_id;
  if production and actor.role='captain' then raise insufficient_privilege; end if;
  if not (d.kind=any(private.shift_kinds(worker,production,d.outlet_id))) then
    raise exception 'Jenis shift tidak diizinkan untuk jabatan ini.';
  end if;
  if production and d.kind='long' and not exists (
    select from private.work_sessions s where s.id=d.session_ids[1]
    and s.starts_at=(d.work_date+time '08:30') at time zone d.zone
    and s.ends_at=(d.work_date+time '15:30') at time zone d.zone
  ) then raise exception 'Jam Full DAPUR Produksi harus 08.30–15.30.'; end if;
end $$;
revoke all on function private.shift_kinds(public.employees,boolean,uuid),
  private.check_shift(private.schedule_days,public.employees) from public,anon,authenticated;

create or replace function public.team_schedule(site uuid, first_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
  production boolean;
begin
  select lower(trim(name))='dapur produksi' into strict production from public.outlets where id=site;
  return jsonb_build_object(
    'production',production,
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'position',e.position,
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

create or replace function public.save_schedule(site uuid,entries jsonb) returns integer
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
    if d.reason is null and private.schedule_has_proof(d.previous_id) then
      raise exception 'Sudah ada bukti kehadiran. Tuliskan alasan perubahan.';
    end if;
  end loop;
  return n;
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
