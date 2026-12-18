-- Preserve default operational access for existing accounts. Store only exceptions.
create table private.outlet_limits (
  person_id uuid references public.employees on delete cascade,
  site_id uuid references public.outlets on delete cascade,
  blocked text[] not null,
  primary key(person_id,site_id)
);
revoke all on private.outlet_limits from public,anon,authenticated;

-- Captain rights are scoped to their current placement. Split remains independent
-- of planning: an authorized manager can schedule a Captain who cannot plan.
create function private.outlet_rights(person uuid,site uuid) returns jsonb
language sql stable set search_path='' as $$
  select case
    when e.role in ('admin','owner') then jsonb_build_object(
      'hours',not ('hours'=any(coalesce(l.blocked,'{}'))),
      'approval',not ('approval'=any(coalesce(l.blocked,'{}'))),
      'attendance',not ('attendance'=any(coalesce(l.blocked,'{}'))))
    when e.role='captain' and e.outlet_id=o.id and lower(trim(o.name))<>'dapur produksi'
      then jsonb_strip_nulls(jsonb_build_object(
        'planning',not ('planning'=any(coalesce(l.blocked,'{}'))),
        'split',case when lower(trim(e.position))<>'kitchen spv' then exists(
          select from private.split_permissions sp where sp.person_id=e.id and sp.site_id=o.id) end))
    end
  from private.active_staff e join public.outlets o on o.business_id=e.business_id and o.id=site
  left join private.outlet_limits l on l.person_id=e.id and l.site_id=o.id
  where e.id=person
$$;

create function public.outlet_access() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
    'person',e.id,'site',o.id,'rights',private.outlet_rights(e.id,o.id)))
    from private.active_staff e join public.outlets o on o.business_id=e.business_id
    where e.business_id=actor.business_id and (e.role='admin' or
      (e.role='captain' and e.outlet_id=o.id and lower(trim(o.name))<>'dapur produksi'))),'[]');
end $$;

-- No direct Admin shortcut to change an Owner's Split decision.
alter function public.set_split_permission(uuid,uuid,boolean) set schema private;
revoke all on function private.set_split_permission(uuid,uuid,boolean) from public,anon,authenticated;
create function public.set_split_permission(site uuid,person uuid,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.manager(true);
  if not coalesce(private.outlet_rights(person,site) ? 'split',false) then raise insufficient_privilege; end if;
  perform private.set_split_permission(site,person,enabled);
end $$;

create function public.set_outlet_access(site uuid,person uuid,expected jsonb,rights jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager(true);
  prior jsonb;
  blocked_actions text[];
begin
  perform from public.outlets where id=site and business_id=actor.business_id for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.employees e where e.id=person and e.business_id=actor.business_id
    and e.active and e.role in ('admin','captain') for update;
  if not found then raise insufficient_privilege; end if;
  prior:=private.outlet_rights(person,site);
  if prior is null then raise insufficient_privilege; end if;
  if expected is distinct from prior then raise serialization_failure; end if;
  if jsonb_typeof(rights) is distinct from 'object' then raise invalid_parameter_value; end if;
  if (select count(*) from jsonb_object_keys(rights))<>(select count(*) from jsonb_object_keys(prior))
    or exists(select from jsonb_each(rights) x where not (prior ? x.key) or jsonb_typeof(x.value)<>'boolean')
    then raise invalid_parameter_value; end if;
  if rights=prior then return; end if;
  select array_agg(key order by key) into blocked_actions from jsonb_each(rights)
    where key<>'split' and value='false'::jsonb;
  if blocked_actions is null then
    delete from private.outlet_limits where person_id=person and site_id=site;
  else
    insert into private.outlet_limits values(person,site,blocked_actions)
      on conflict (person_id,site_id) do update set blocked=excluded.blocked;
  end if;
  if prior->'split' is distinct from rights->'split' then
    perform private.set_split_permission(site,person,(rights->>'split')::boolean);
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,person,'set_outlet_access',
      jsonb_build_object('site',site,'before',prior,'after',rights));
end $$;

-- Preserve role, tenant and approval checks in the existing operations.
create function private.require_operation(site uuid,capability text) returns void
language plpgsql set search_path='' as $$
declare actor public.employees:=private.schedule_manager(site);
begin
  if actor.role='owner' then return; end if;
  if actor.role='admin' and capability='planning' then return; end if;
  if actor.role='captain' and capability='approval' then capability:='planning'; end if;
  if (private.outlet_rights(actor.id,site)->>capability) is distinct from 'true'
    then raise insufficient_privilege; end if;
end $$;

revoke all on function private.require_operation(uuid,text),private.outlet_rights(uuid,uuid)
  from public,anon,authenticated;
revoke all on function public.outlet_access(),public.set_outlet_access(uuid,uuid,jsonb,jsonb),
  public.set_split_permission(uuid,uuid,boolean) from public,anon;
grant execute on function public.outlet_access(),public.set_outlet_access(uuid,uuid,jsonb,jsonb),
  public.set_split_permission(uuid,uuid,boolean) to authenticated;

alter function public.set_shift_hours(uuid,text,text,jsonb) set schema private;
revoke all on function private.set_shift_hours(uuid,text,text,jsonb) from public,anon,authenticated;
create function public.set_shift_hours(site uuid,job text,choice text,slots jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'hours');
  perform private.set_shift_hours(site,job,choice,slots);
end $$;
revoke all on function public.set_shift_hours(uuid,text,text,jsonb) from public,anon;
grant execute on function public.set_shift_hours(uuid,text,text,jsonb) to authenticated;

alter function public.configure_outlet(uuid,text,text,time,time,text,text) set schema private;
revoke all on function private.configure_outlet(uuid,text,text,time,time,text,text) from public,anon,authenticated;
create function public.configure_outlet(site uuid,label text,zone text,opening time,closing time,business_name text,prefix text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'hours');
  perform private.configure_outlet(site,label,zone,opening,closing,business_name,prefix);
end $$;
revoke all on function public.configure_outlet(uuid,text,text,time,time,text,text) from public,anon;
grant execute on function public.configure_outlet(uuid,text,text,time,time,text,text) to authenticated;

alter function public.save_schedule(uuid,jsonb) set schema private;
revoke all on function private.save_schedule(uuid,jsonb) from public,anon,authenticated;
create function public.save_schedule(site uuid,entries jsonb) returns integer
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'planning');
  return private.save_schedule(site,entries);
end $$;
revoke all on function public.save_schedule(uuid,jsonb) from public,anon;
grant execute on function public.save_schedule(uuid,jsonb) to authenticated;

alter function public.publish_schedule(uuid,date,uuid[],boolean) set schema private;
revoke all on function private.publish_schedule(uuid,date,uuid[],boolean) from public,anon,authenticated;
create function public.publish_schedule(site uuid,first_day date,drafts uuid[],approve boolean default true) returns integer
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'approval');
  return private.publish_schedule(site,first_day,drafts,approve);
end $$;
revoke all on function public.publish_schedule(uuid,date,uuid[],boolean) from public,anon;
grant execute on function public.publish_schedule(uuid,date,uuid[],boolean) to authenticated;

alter function public.reject_schedule(uuid,uuid,text) set schema private;
revoke all on function private.reject_schedule(uuid,uuid,text) from public,anon,authenticated;
create function public.reject_schedule(site uuid,draft uuid,note text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'approval');
  perform private.reject_schedule(site,draft,note);
end $$;
revoke all on function public.reject_schedule(uuid,uuid,text) from public,anon;
grant execute on function public.reject_schedule(uuid,uuid,text) to authenticated;

alter function public.set_open_minutes(uuid,integer) set schema private;
revoke all on function private.set_open_minutes(uuid,integer) from public,anon,authenticated;
create function public.set_open_minutes(site uuid,minutes integer) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'attendance');
  perform private.set_open_minutes(site,minutes);
end $$;
revoke all on function public.set_open_minutes(uuid,integer) from public,anon;
grant execute on function public.set_open_minutes(uuid,integer) to authenticated;

alter function public.set_attendance_time(uuid,integer,integer) set schema private;
revoke all on function private.set_attendance_time(uuid,integer,integer) from public,anon,authenticated;
create function public.set_attendance_time(site uuid,minutes integer,grace integer) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'attendance');
  perform private.set_attendance_time(site,minutes,grace);
end $$;
revoke all on function public.set_attendance_time(uuid,integer,integer) from public,anon;
grant execute on function public.set_attendance_time(uuid,integer,integer) to authenticated;

alter function public.configure_qr(uuid,float8,float8,integer,integer,boolean) set schema private;
revoke all on function private.configure_qr(uuid,float8,float8,integer,integer,boolean) from public,anon,authenticated;
create function public.configure_qr(site uuid,lat float8,lng float8,radius integer,seconds integer,rotate boolean) returns text
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'attendance');
  return private.configure_qr(site,lat,lng,radius,seconds,rotate);
end $$;
revoke all on function public.configure_qr(uuid,float8,float8,integer,integer,boolean) from public,anon;
grant execute on function public.configure_qr(uuid,float8,float8,integer,integer,boolean) to authenticated;

alter function public.manager_qr(uuid) set schema private;
revoke all on function private.manager_qr(uuid) from public,anon,authenticated;
create function public.manager_qr(site uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'attendance');
  return private.manager_qr(site);
end $$;
revoke all on function public.manager_qr(uuid) from public,anon;
grant execute on function public.manager_qr(uuid) to authenticated;

alter function public.rotate_screen(uuid) set schema private;
revoke all on function private.rotate_screen(uuid) from public,anon,authenticated;
create function public.rotate_screen(site uuid) returns text
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_operation(site,'attendance');
  return private.rotate_screen(site);
end $$;
revoke all on function public.rotate_screen(uuid) from public,anon;
grant execute on function public.rotate_screen(uuid) to authenticated;

alter function public.team_schedule(uuid,date) set schema private;
revoke all on function private.team_schedule(uuid,date) from public,anon,authenticated;
create function public.team_schedule(site uuid,first_day date) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.team_schedule(site,first_day) ||
    jsonb_build_object('rights',private.outlet_rights(auth.uid(),site))
$$;
revoke all on function public.team_schedule(uuid,date) from public,anon;
grant execute on function public.team_schedule(uuid,date) to authenticated;

-- Keep the outlet in the selector but do not disclose a restricted GPS point.
create or replace function public.qr_outlets() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) ||
    case when private.outlet_rights(auth.uid(),o.id)->>'attendance'='true' then
      jsonb_build_object('lat',q.latitude,'lng',q.longitude,'radius',q.radius_m,
        'seconds',q.ttl_seconds,'minutes',o.open_minutes,'grace',private.grace_at(o.id,statement_timestamp()))
    else jsonb_build_object('restricted',true) end order by o.name)
  from public.outlets o left join private.qr_settings q on o.id=q.outlet_id
    where o.business_id=(private.manager()).business_id
$$;

-- Prior pay grants no longer confer access. Keep them revocable for audit.
create or replace function public.can_access(action text,outlet_id uuid,subject_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.my_account() me
    join public.outlets o on o.business_id=me.business_id and o.id=$2
    join private.active_staff person on person.business_id=me.business_id and person.id=$3 and person.outlet_id=o.id
    where case
      when $1='own_profile' then me.id=person.id
      when $1='own_slip' then me.role='owner' and me.id=person.id
      when $1='team_pay' then me.role='owner'
      when $1='manage_people' then me.id<>person.id and
        (me.role='owner' or (me.role='admin' and person.role in ('employee','captain')))
      when $1='team_roster' then me.role in ('owner','admin') or (me.outlet_id=o.id and (
        me.role='captain' or exists (select from public.permissions g where g.employee_id=me.id and g.outlet_id=o.id and g.action=$1)))
      else false
    end
  )
$$;

alter function public.set_permission(uuid,uuid,text,text,boolean) set schema private;
revoke all on function private.set_permission(uuid,uuid,text,text,boolean) from public,anon,authenticated;
create function public.set_permission(person uuid,site uuid,label text,capability text,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.manager(true);
  if enabled is null or (enabled and (capability is distinct from 'team_roster' or not exists(
    select from private.active_staff where id=person and outlet_id=site and role='employee')))
    then raise insufficient_privilege; end if;
  perform private.set_permission(person,site,label,capability,enabled);
end $$;
revoke all on function public.set_permission(uuid,uuid,text,text,boolean) from public,anon;
grant execute on function public.set_permission(uuid,uuid,text,text,boolean) to authenticated;
