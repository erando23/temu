-- Technical operator records only measured checks. Never expose object paths or dumps.
create table private.recovery_checks(
 id bigint generated always as identity primary key,
 business_id uuid references public.businesses,
 kind text not null check(kind in ('drill','daily','before_lock')),
 checked timestamptz not null default clock_timestamp(),
 success boolean not null, objects int not null check(objects>=0),
 check(kind='drill' or business_id is not null)
);
alter table private.recovery_checks enable row level security;
revoke all on private.recovery_checks from public,anon,authenticated;
create function public.recovery_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
begin
 return jsonb_build_object('mfa',coalesce(auth.jwt()->>'aal','aal1')='aal2',
   'checks',coalesce((select jsonb_agg(to_jsonb(a)) from (
    select distinct on(kind) kind,checked,success,objects from private.recovery_checks
     where business_id=actor.business_id or (business_id is null and kind='drill')
     order by kind,checked desc,id desc) a),'[]'));
end $$;
revoke all on function public.recovery_status() from public,anon;
grant execute on function public.recovery_status() to authenticated;
