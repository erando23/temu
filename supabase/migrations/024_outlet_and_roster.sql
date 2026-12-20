-- An outlet starts without a shift template, kiosk credential or employee assignment.
create function public.create_outlet(label text, zone text, opening time, closing time)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager(true);
  outlet_name text:=trim(label);
  site uuid;
begin
  if outlet_name is null or length(outlet_name) not between 1 and 80 or outlet_name ~ '[[:cntrl:]]'
    or zone is null or zone not in ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')
    or opening is null or closing is null or opening=time '24:00' or opening=closing
    or extract(second from opening)<>0 or extract(second from closing)<>0
    then raise exception 'Periksa nama, zona waktu dan jam operasional outlet.'; end if;
  perform from public.businesses where id=actor.business_id for update;
  if exists(select from public.outlets o where o.business_id=actor.business_id and lower(trim(o.name))=lower(outlet_name))
    then raise exception 'Nama outlet sudah digunakan.'; end if;
  insert into public.outlets(business_id,name,time_zone,opens_at,closes_at)
    values (actor.business_id,outlet_name,zone,opening,closing) returning id into site;
  insert into public.audit_log(business_id,actor_id,action,details)
    values(actor.business_id,actor.id,'create_outlet',jsonb_build_object('site',site,'label',outlet_name,
      'zone',zone,'opening',opening,'closing',closing));
  return site;
end $$;
revoke all on function public.create_outlet(text,text,time,time) from public,anon;
grant execute on function public.create_outlet(text,text,time,time) to authenticated;

-- For choices made from the weekly board, reject stale hours under the same
-- outlet lock as set_shift_hours. Historical schedules and imports are unchanged.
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
