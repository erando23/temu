-- A request alone never changes an employee's password or blocks their login.
create table private.password_resets (
 employee_id uuid primary key references public.employees on delete cascade,
 site uuid not null references public.outlets,
 ref uuid unique not null default gen_random_uuid(),
 requested_at timestamptz not null default clock_timestamp()
);
alter table private.password_resets enable row level security;
revoke all on private.password_resets from public,anon,authenticated;
alter table private.registration add column temporary_until timestamptz,
 add column temporary_session uuid;

create or replace function public.request_password_reset(employee_nik text,phone text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if length(employee_nik)>80 or phone !~ '^628[0-9]{8,11}$' then return; end if;
 -- All validly formed requests have the same response. One outstanding request
 -- per employee, with no renewal or replacement of an unexpired reference.
 insert into private.password_resets as prior(employee_id,site)
 select e.id,e.outlet_id from auth.users u join private.active_staff e on e.id=u.id
 where u.email=$2||'@temu.invalid' and u.deleted_at is null
   and e.role<>'owner' and upper(e.nik)=upper(trim(employee_nik))
 on conflict(employee_id) do update set site=excluded.site,ref=excluded.ref,requested_at=excluded.requested_at
 where prior.requested_at<=statement_timestamp()-interval '24 hours' or prior.site<>excluded.site;
end $$;
revoke all on function public.request_password_reset(text,text) from public;
grant execute on function public.request_password_reset(text,text) to anon,authenticated;

create or replace function public.account_inbox() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('person',s.id,'name',s.name,
    'position',s.position,'site',s.outlet_id,'outlet',s.outlet,
    'reset',q.ref,'nik',s.nik,'requestedAt',q.requested_at,
    'profile',r.profile_request is not null,'device',r.device_request is not null) order by s.name,s.id)
    from private.active_staff s join private.registration r on r.employee_id=s.id
    left join private.password_resets q on q.employee_id=s.id and q.site=s.outlet_id
      and q.requested_at>statement_timestamp()-interval '24 hours'
    where s.business_id=actor.business_id and s.id<>actor.id and s.role<>'owner'
      and (s.role<>'admin' or actor.role='owner')
      and (r.profile_request is not null or r.device_request is not null or q.ref is not null)
      and public.can_access('manage_people',s.outlet_id,s.id)), '[]'::jsonb);
end $$;

-- Keep the same access gate as initial activation. No secret is stored in the
-- queue or audit trail. Supabase Auth holds the bcrypt hash, as in seed.sql.
create function public.decide_password_reset(ref uuid,accept boolean) returns text
language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); target uuid; secret text;
begin
 select q.employee_id into target from private.password_resets q
 join private.active_staff e on e.id=q.employee_id and e.outlet_id=q.site
 where q.ref=$1 and q.requested_at>statement_timestamp()-interval '24 hours'
   and e.business_id=actor.business_id and e.role<>'owner' and e.id<>actor.id
   and (e.role<>'admin' or actor.role='owner') and public.can_access('manage_people',q.site,e.id);
 if not found or accept is null then raise insufficient_privilege; end if;
 perform from auth.users where id=target and deleted_at is null for update;
 if not found then raise insufficient_privilege; end if;
 perform from public.employees where id=target for update;
 delete from private.password_resets q where q.ref=$1 and q.employee_id=target
   and public.can_access('manage_people',q.site,target)
   and exists(select from private.active_staff e where e.id=target and e.role<>'owner' and e.outlet_id=q.site);
 if not found then raise insufficient_privilege; end if;
 if accept then
   secret:='T7!'||translate(encode(extensions.gen_random_bytes(15),'base64'),'+/','-_');
   update private.registration set temporary_until=null,temporary_session=null where employee_id=target;
   update auth.users set encrypted_password=extensions.crypt(secret,extensions.gen_salt('bf',10)),
     recovery_token='',recovery_sent_at=null,updated_at=clock_timestamp() where id=target;
   delete from auth.sessions where user_id=target;
   update public.employees set sessions_after=clock_timestamp() where id=target;
   update private.registration set password_changed=false,temporary_until=clock_timestamp()+interval '15 minutes'
     where employee_id=target;
   if not found then raise insufficient_privilege; end if;
 end if;
 insert into public.audit_log(business_id,actor_id,subject_id,action,details)
 values(actor.business_id,actor.id,target,'decide_password_reset',jsonb_build_object('request',$1,'accepted',accept));
 return secret;
end $$;
revoke all on function public.decide_password_reset(uuid,boolean) from public,anon;
grant execute on function public.decide_password_reset(uuid,boolean) to authenticated;

create function private.claim_temporary_session() returns trigger
language plpgsql security definer set search_path='' as $$
declare r private.registration;
begin
 select * into r from private.registration where employee_id=new.user_id and temporary_until is not null for update;
 if found then
   if r.temporary_until<=clock_timestamp() or r.temporary_session is not null then raise insufficient_privilege; end if;
   update private.registration set temporary_session=new.id where employee_id=new.user_id;
 end if;
 return new;
end $$;
revoke all on function private.claim_temporary_session() from public,anon,authenticated;
create trigger temu_temporary_session before insert on auth.sessions
 for each row execute function private.claim_temporary_session();

create or replace function private.mark_password_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from private.registration where employee_id=new.id and temporary_until<=clock_timestamp())
   then raise insufficient_privilege; end if;
 delete from private.password_resets where employee_id=new.id;
 update private.registration set password_changed=true,temporary_until=null,temporary_session=null where employee_id=new.id;
 return new;
end $$;
