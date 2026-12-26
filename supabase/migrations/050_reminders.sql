-- Personal time for Owner reports. All dates use the active account's timezone.
create table private.report_times(
 person uuid primary key references public.employees,
 send_at time not null check(send_at<time '24:00')
);
alter table private.report_times enable row level security;
revoke all on private.report_times from public,anon,authenticated;

create function public.set_report_time(at_hour time)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(true);
begin
 insert into private.report_times values(actor.id,at_hour)
 on conflict(person) do update set send_at=excluded.send_at;
end $$;

alter function public.inbox() set schema private;
revoke all on function private.inbox() from public,anon,authenticated;
create function public.inbox()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb:=private.inbox(); me record; local_time timestamp;
 delivery time; at_report timestamptz; items jsonb;
begin
 select * into strict me from public.my_account();
 local_time:=statement_timestamp() at time zone me.time_zone;
 delivery:=coalesce((select send_at from private.report_times where person=me.id),time '08:00');
 at_report:=(local_time::date+delivery) at time zone me.time_zone;
 if me.role='owner' then base:=base||jsonb_build_object('reportTime',to_char(delivery,'HH24:MI')); end if;
 -- Replace the start reminder when grace expires. A valid receipt removes both.
 with notices as (
   select case when x->>'kind'='daily' then x||jsonb_build_object('at',at_report)
     when a.id is not null and statement_timestamp()>=a.deadline then
       x||jsonb_build_object('id',(x->>'id')||':grace','at',a.deadline,'title','Toleransi berakhir · Belum absen',
         'read',(select seen from private.notice_reads where person=me.id and notice=(x->>'id')||':grace'))
     else x end as item
   from jsonb_array_elements(base->'items') x
   left join lateral (
      select s.id,s.starts_at+private.grace_at(s.outlet_id,s.starts_at)*interval '1 minute' deadline
      from private.active_sessions s
      where s.employee_id=me.id and s.id=case when x->>'kind'='missing' then split_part(x->>'id',':',4)::uuid end
   ) a on true
   where x->>'kind'<>'daily' or statement_timestamp()>=at_report
 )
 select coalesce(jsonb_agg(item order by (item->>'at')::timestamptz desc nulls last,item->>'id'),'[]') into items from notices;
 return base||jsonb_build_object('items',items);
end $$;
revoke all on function public.set_report_time(time),public.inbox() from public,anon;
grant execute on function public.set_report_time(time),public.inbox() to authenticated;
