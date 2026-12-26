-- Reopening with the same reason must invalidate calculations from a cancelled attempt.
create or replace function public.close_board(month_start date,person_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
 board jsonb:=public.payroll_board(month_start);
 saved private.payslips;
 src jsonb;
 next_month date:=(month_start+interval '1 month')::date;
begin
 board:=board||jsonb_build_object('actor',actor.id,'login',auth.jwt()->>'session_id',
   'locked',coalesce((select jsonb_agg(person) from private.payslips
    where business_id=actor.business_id and period=month_start and current_version and reopen_reason is null),'[]'));
 if person_id is null then return board; end if;
 select * into saved from private.payslips where person=person_id and period=month_start and business_id=actor.business_id and current_version;
 if found and saved.reopen_reason is null then
   return board||jsonb_build_object('slip',saved.result||jsonb_build_object('id',saved.id,'employeeId',saved.person,
     'period',saved.period,'version',saved.version,'lockedAt',saved.locked_at,'actor',saved.actor,
     'snapshot',saved.snapshot,'key',saved.request_id));
 end if;
 src:=(public.payroll_board(month_start,person_id)-'people'-'allowed'-'access')||
   jsonb_build_object('rules','T15.2',
   'revisionAttempt',(select e.id from private.cash_events e where e.slip=saved.id and e.kind='reopen'
     order by e.recorded desc limit 1),
   'previous',saved.id,'revision',saved.reopen_reason,'employee',(select p from jsonb_array_elements(board->'people') p where p->>'id'=person_id::text),
   'unfinished',exists(select from public.placements p join public.outlets o on o.id=p.outlet_id
     where p.employee_id=person_id and p.starts_on<next_month and (p.ends_on is null or p.ends_on>month_start)
       and (statement_timestamp() at time zone o.time_zone)::date<next_month)
     or exists(select from private.attendance_results a where a.employee_id=person_id and not a.retired
       and a.work_date>=month_start and a.work_date<next_month and a.ends_at>statement_timestamp()),
   'later',((saved.id is null and exists(select from private.debt_period_locks where person=person_id and period>month_start)) or exists(select from private.payslips where person=person_id and period<month_start and current_version and reopen_reason is not null)),
   'pending',exists(select from private.staff_requests r where r.employee_id=person_id and r.status='pending'
     and r.last_day>=month_start and r.first_day<next_month)
     or exists(select from private.incidents i join private.schedule_days d on d.id=i.day_id
       where i.employee_id=person_id and i.approved is null and d.work_date>=month_start and d.work_date<next_month));
 return board||jsonb_build_object('source',src||jsonb_build_object('sourceVersion',md5(src::text)));
end $$;
