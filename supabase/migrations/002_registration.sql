-- Keep pending data, browser digests and private contact details out of public APIs.
create table private.registration (
  employee_id uuid primary key references public.employees on delete cascade,
  password_changed boolean not null default false,
  profile jsonb,
  pending_profile jsonb,
  profile_request uuid,
  documents text[] not null default '{}' check (documents <@ array['photo','identity','family','bpjs','agreement'] and array_position(documents,null) is null),
  device_hash bytea,
  registered_at timestamptz,
  pending_hash bytea,
  device_request uuid
);
alter table private.registration enable row level security;
insert into private.registration(employee_id) select id from public.employees;

create function private.init_registration() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    insert into private.registration(employee_id) values (new.id);
  elsif old.active and not new.active then
    update private.registration set device_hash=null, pending_hash=null, device_request=null,
      pending_profile=null, profile_request=null where employee_id=new.id;
  end if;
  return new;
end $$;
create trigger registration after insert or update of active on public.employees for each row execute function private.init_registration();

-- User-editable metadata never counts as a password change.
create function private.mark_password_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update private.registration set password_changed=true where employee_id=new.id;
  return new;
end $$;
create trigger registration_password after update of encrypted_password on auth.users for each row
  when (old.encrypted_password is distinct from new.encrypted_password and coalesce(old.encrypted_password,'')<>'' and coalesce(new.encrypted_password,'')<>'')
  execute function private.mark_password_change();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('dokumen','dokumen',false,5242880,array['image/jpeg','image/png','application/pdf']);

-- Session and active placement are required even during onboarding.
create function private.login_account() returns setof private.active_staff
language sql stable security definer set search_path='' as $$
  select s.* from private.active_staff s where s.id=auth.uid() and (s.sessions_after is null or exists (
    select 1 from auth.sessions se where se.user_id=s.id and se.id=(auth.jwt()->>'session_id')::uuid and se.created_at>s.sessions_after
  ))
$$;
create function private.missing_documents(r private.registration) returns text[]
language sql stable security definer set search_path='' as $$
  select array(select d from unnest(r.documents) d where not exists(
    select from storage.objects where bucket_id='dokumen' and name=r.employee_id::text||'/'||d and (metadata->>'size')::bigint>0))
$$;

-- Existing policies and management RPCs reference this function. No business
-- rights until setup completes. A management session does not imply attendance.
create or replace function public.my_account()
returns table(id uuid, business_id uuid, nik text, name text, "position" text, role text, active boolean,
              outlet_id uuid, outlet text, time_zone text)
language sql stable security definer set search_path='' as $$
  select s.id,s.business_id,s.nik,s.name,s.position,s.role,s.active,s.outlet_id,s.outlet,s.time_zone
  from private.login_account() s join private.registration r on r.employee_id=s.id
  where r.password_changed and r.profile is not null and cardinality(private.missing_documents(r))=0
$$;

create function public.registration_status(device uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',s.id,'name',s.name,'role',s.role,'nik',s.nik,'position',s.position,'outlet',s.outlet,
    'time_zone',s.time_zone,'outlet_id',s.outlet_id,'password_changed',r.password_changed,
    'profile',r.profile,'profile_pending',r.profile_request is not null,
    'documents',r.documents,'missing',private.missing_documents(r),
    'registered',coalesce(r.device_hash=extensions.digest(device::text,'sha256'),false),
    'first_device',r.registered_at is null,'pending',r.device_request is not null,
    'requested',coalesce(r.pending_hash=extensions.digest(device::text,'sha256'),false))
  from private.login_account() s join private.registration r on r.employee_id=s.id
$$;

create function public.submit_profile(address text, contact text, phone text) returns void
language plpgsql security definer set search_path='' as $$
declare
  details jsonb := jsonb_build_object('address',trim(address),'contact',trim(contact),'phone',phone);
  me private.active_staff;
  initial boolean;
begin
  select * into me from private.login_account();
  if length(trim(address)) not between 1 and 240 or length(trim(contact)) not between 1 and 80
    or phone !~ '^628[0-9]{8,11}$' or address is null or contact is null or phone is null
    then raise exception 'Data tidak valid'; end if;
  select profile is null into initial from private.registration where employee_id=me.id and password_changed for update;
  if not found then raise insufficient_privilege; end if;
  if initial then
    update private.registration set profile=details where employee_id=me.id;
  else
    update private.registration set pending_profile=details,profile_request=gen_random_uuid() where employee_id=me.id;
  end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(me.business_id,me.id,me.id,case when initial then 'activate_profile' else 'request_profile' end,'{}');
end $$;

create function public.can_attend(device uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.my_account() me join private.registration r on r.employee_id=me.id
    where me.role<>'owner' and r.device_hash=extensions.digest(device::text,'sha256'))
$$;

create function public.register_device(device uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  -- Never clear registered_at, even when a lost browser is revoked.
  update private.registration r set registered_at=now(),device_hash=extensions.digest(device::text,'sha256')
    from public.my_account() me where me.id=r.employee_id and me.role<>'owner' and r.registered_at is null and device is not null;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    select business_id,id,id,'register_device','{}' from public.my_account();
end $$;
create function public.request_device(device uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update private.registration r set pending_hash=extensions.digest(device::text,'sha256'),device_request=gen_random_uuid()
    from public.my_account() me where me.id=r.employee_id and me.role<>'owner' and r.registered_at is not null
    and device is not null and r.device_hash is distinct from extensions.digest(device::text,'sha256');
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    select business_id,id,id,'request_device','{}' from public.my_account();
end $$;

create function private.require_manager(person uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from private.active_staff s where s.id=person and public.can_access('manage_people',s.outlet_id,s.id))
    then raise insufficient_privilege; end if;
end $$;
create function public.review_status(person uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_manager(person);
  return (select jsonb_build_object('profile',r.profile,'pending_profile',r.pending_profile,'profile_request',r.profile_request,
    'device_request',r.device_request,'active',r.device_hash is not null,'documents',r.documents,'missing',private.missing_documents(r))
    from private.registration r where employee_id=person);
end $$;
create function public.set_documents(person uuid, required text[]) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_manager(person);
  update private.registration set documents=array(select distinct d from unnest(required) d) where employee_id=person;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    select business_id,id,person,'set_documents',jsonb_build_object('count',cardinality(required)) from public.my_account();
end $$;
create function public.review_registration(person uuid, kind text, approve boolean, request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_manager(person);
  if kind='device' then
    update private.registration set device_hash=case when approve then pending_hash else device_hash end,
      pending_hash=null,device_request=null where employee_id=person and device_request=request_id;
  elsif kind='profile' then
    update private.registration set profile=case when approve then pending_profile else profile end,
      pending_profile=null,profile_request=null where employee_id=person and profile_request=request_id;
  else raise insufficient_privilege;
  end if;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    select business_id,id,person,'review_'||kind,jsonb_build_object('approved',approve,'request',request_id) from public.my_account();
end $$;
create function public.revoke_device(person uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_manager(person);
  update private.registration set device_hash=null,pending_hash=null,device_request=null
    where employee_id=person and device_hash is not null;
  if not found then raise insufficient_privilege; end if;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    select business_id,id,person,'revoke_device','{}' from public.my_account();
end $$;

-- Only an exact, required path is writable. No overwrite, delete or public link.
create function public.document_allowed(path text, writing boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from private.active_staff s join private.registration r on r.employee_id=s.id
    where s.id::text=split_part(path,'/',1) and path=s.id::text||'/'||split_part(path,'/',2)
    and split_part(path,'/',2)=any(r.documents) and (
      (s.id in (select id from private.login_account()) and r.password_changed and r.profile is not null)
      or (not writing and public.can_access('manage_people',s.outlet_id,s.id))))
$$;
create policy upload_document on storage.objects for insert to authenticated
  with check(bucket_id='dokumen' and public.document_allowed(name,true));
create policy read_document on storage.objects for select to authenticated
  using(bucket_id='dokumen' and public.document_allowed(name,false));

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.registration_status(uuid),public.submit_profile(text,text,text),public.can_attend(uuid),
  public.register_device(uuid),public.request_device(uuid),public.review_status(uuid),public.set_documents(uuid,text[]),
  public.review_registration(uuid,text,boolean,uuid),public.revoke_device(uuid),public.document_allowed(text,boolean) from public,anon,authenticated;
grant execute on function public.registration_status(uuid),public.submit_profile(text,text,text),public.can_attend(uuid),
  public.register_device(uuid),public.request_device(uuid),public.review_status(uuid),public.set_documents(uuid,text[]),
  public.review_registration(uuid,text,boolean,uuid),public.revoke_device(uuid),public.document_allowed(text,boolean) to authenticated;
