-- A job title controls scheduling. Login credentials and access roles are separate.
create function public.edit_employee(person uuid,expected_name text,expected_position text,full_name text,job text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.employees:=private.manager();
  target public.employees;
  new_name text:=trim(full_name);
  new_position text:=trim(job);
begin
  select * into target from public.employees e
    where e.id=person and e.business_id=actor.business_id and e.active
      and e.id<>actor.id and e.role<>'owner'
      and (actor.role='owner' or e.role in ('employee','captain')) for update;
  if not found then raise insufficient_privilege; end if;
  if target.name is distinct from expected_name or target.position is distinct from expected_position then
    raise serialization_failure;
  end if;
  if new_name is null or new_position is null or length(new_name) not between 1 and 80
    or length(new_position) not between 1 and 80 or new_name ~ '[[:cntrl:]]' or new_position ~ '[[:cntrl:]]'
    then raise invalid_parameter_value; end if;
  if target.name=new_name and target.position=new_position then return; end if;
  update public.employees set name=new_name,position=new_position where id=target.id;
  insert into public.audit_log(business_id,actor_id,subject_id,action,details)
    values(actor.business_id,actor.id,target.id,'edit_employee',jsonb_build_object(
      'name_changed',target.name<>new_name,'position_changed',target.position<>new_position));
end $$;

revoke all on function public.edit_employee(uuid,text,text,text,text) from public,anon;
grant execute on function public.edit_employee(uuid,text,text,text,text) to authenticated;
