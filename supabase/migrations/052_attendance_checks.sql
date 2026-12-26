-- Both submission and approval must check adjoining requests, including across months.
create function private.check_sick_series() returns trigger language plpgsql set search_path='' as $$
begin
 if new.category='sick' and new.status in ('pending','approved') and new.certificate is null then
   perform pg_advisory_xact_lock(hashtextextended(new.employee_id::text,52));
   if new.first_day<>new.last_day or exists(
     select from private.staff_requests r where r.employee_id=new.employee_id and r.id<>new.id
      and r.status in ('pending','approved') and r.category='sick' and r.certificate is null
      and (r.last_day=new.first_day-1 or r.first_day=new.last_day+1))
   then raise exception using errcode='22023',message='sick_certificate_required'; end if;
 end if;
 return new;
end $$;
create trigger check_sick_series before insert or update of status on private.staff_requests
 for each row execute function private.check_sick_series();

create or replace function public.period_report(month_start date,site uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me record; result jsonb; until_day date:=(month_start+interval '1 month')::date;
begin
 select * into me from public.my_account();
 if not found or me.role not in ('admin','captain','owner') then raise insufficient_privilege; end if;
 if month_start is null or extract(day from month_start)<>1 or extract(year from month_start) not between 2000 and 2099
 then raise invalid_parameter_value; end if;
 if site is not null then perform private.schedule_manager(site); end if;
 if me.role='captain' then site:=me.outlet_id; end if;
 select jsonb_build_object('sites',coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) order by o.name),'[]'))
 into result from public.outlets o where o.business_id=me.business_id and (me.role<>'captain' or o.id=me.outlet_id);
 result:=result||jsonb_build_object('sessions',coalesce((
   select jsonb_agg(jsonb_build_object('person',a.employee_id,'name',e.name,'job',e.position,'site',a.outlet_id,
    'day',a.work_date,'start',a.starts_at,'zone',a.zone,'late',a.late,
    'status',case when a.state='verified' then 'Hadir'
      when a.receipt_id is not null then 'QR diterima'
      when private.display_state(a.day_id,a.state)='alfa' then 'Alfa'
      when private.display_state(a.day_id,a.state)='half' then 'Split final 0,5'
      when a.state='excused' then 'Dikecualikan'
      when a.state='review' then 'Periksa' else 'Belum absen' end)
    order by a.starts_at,e.name,a.id)
   from private.attendance_results a join public.employees e on e.id=a.employee_id
   where not a.retired and a.business_id=me.business_id and (site is null or a.outlet_id=site)
    and a.work_date>=month_start and a.work_date<until_day),'[]'));
 if me.role<>'owner' then return result; end if;
 return result||jsonb_build_object(
   'slips',coalesce((select jsonb_agg(x||jsonb_build_object('days',p.snapshot->'days',
        'joined',p.snapshot->'joined','rates',(p.snapshot#>'{job,values}')||(p.snapshot#>'{person,values}'),
        'lastSite',coalesce((select l.outlet_id from public.placements l where l.employee_id=p.person
          and l.starts_on<until_day and (l.ends_on is null or l.ends_on>=until_day)
          order by l.starts_at desc limit 1)::text,x->>'site')))
     from jsonb_array_elements(public.cash_board(month_start)) x join private.payslips p on p.id=(x->>'id')::uuid),'[]'),
   'audit',coalesce((select jsonb_agg(jsonb_build_object('at',l.at_time,'action',l.action,'actor',e.name,'subject',t.name)
      order by l.at_time desc) from public.audit_log l left join public.employees e on e.id=l.actor_id
      left join public.employees t on t.id=l.subject_id where l.business_id=me.business_id
      and (l.at_time at time zone me.time_zone)::date>=month_start and (l.at_time at time zone me.time_zone)::date<until_day),'[]'));
end $$;
revoke all on function public.period_report(date,uuid) from public,anon;
grant execute on function public.period_report(date,uuid) to authenticated;
