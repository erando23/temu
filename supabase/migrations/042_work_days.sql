-- Owner-only simulation inputs. Read current decisions without copying proofs or payroll amounts.
create function public.work_days(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
 people jsonb;
 joined date;
 next_month date:=(month_start+interval '1 month')::date;
begin
 if month_start is null or extract(day from month_start)<>1 then raise invalid_parameter_value; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'nik',e.nik,'joined',e.service_from)
   order by e.name,e.id),'[]') into people
 from public.employees e where e.business_id=actor.business_id and e.role<>'owner' and e.service_from<next_month
   and exists(select from public.placements p join public.outlets o on o.id=p.outlet_id
     where p.employee_id=e.id and p.starts_on<next_month
     and (p.ends_at is null or (p.starts_at<p.ends_at and p.ends_at>month_start::timestamp at time zone o.time_zone)));
 if person_id is null then return jsonb_build_object('people',people,'days','[]'::jsonb); end if;
 select (item->>'joined')::date into joined from jsonb_array_elements(people) item where item->>'id'=person_id::text;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object('people',people,'days',(
   with dates as (
     select d.*,o.name outlet_name from private.visible_days d join public.outlets o on o.id=d.outlet_id
     where d.employee_id=person_id and d.business_id=actor.business_id and d.work_date>=greatest(joined,month_start)
       and d.work_date<next_month
   ), slots as (
     select a.day_id,jsonb_agg(jsonb_build_object(
       'id',a.id,'start',a.starts_at,'verifiedAt',a.valid_at,'forgotNumber',a.forgot_number,
       'lateAfter',a.starts_at+private.grace_at(a.outlet_id,a.starts_at)*interval '1 minute',
       'status',private.display_state(a.day_id,a.state)) order by a.starts_at,a.id) items
     from private.attendance_results a where a.employee_id=person_id and a.business_id=actor.business_id
       and not a.retired and a.work_date>=month_start and a.work_date<next_month group by a.day_id
   )
   select coalesce(jsonb_agg(jsonb_build_object(
     'employeeId',person_id,'outletId',d.outlet_id,'outlet',d.outlet_name,'workDate',d.work_date,
     'kind',case when d.kind='long' and lower(trim(d.outlet_name))='dapur produksi' then 'kitchen' else d.kind end,
     'pending',exists(select from private.staff_requests p where p.employee_id=person_id
        and p.status='pending' and d.work_date between p.first_day and p.last_day),
     'exception',case when r.category='sick' and r.certificate is null then 'leave' else r.category end,
     'sessions',coalesce(s.items,'[]'::jsonb)) order by d.work_date),'[]')
   from dates d left join slots s on s.day_id=d.id
   left join private.staff_requests r on r.employee_id=person_id and r.status='approved' and d.id=any(r.day_ids)
   where d.status='published'
 ),'drafts',exists(select from private.visible_days d where d.employee_id=person_id and d.status='draft'
   and d.work_date>=greatest(joined,month_start) and d.work_date<next_month));
end $$;
revoke all on function public.work_days(date,uuid) from public,anon;
grant execute on function public.work_days(date,uuid) to authenticated;
