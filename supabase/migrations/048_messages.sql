-- In-app delivery is pulled from live sources. Retired slots cannot leave queued reminders.
create table private.bulletins(
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses,
 site uuid references public.outlets, author uuid not null references public.employees,
 title text not null check(length(trim(title)) between 1 and 100),
 body text not null check(length(trim(body)) between 1 and 1200),
 revision int not null default 1, published timestamptz not null default clock_timestamp()
);
create table private.notice_reads(
 person uuid references public.employees, notice text, seen timestamptz not null default clock_timestamp(),
 primary key(person,notice)
);
create table private.notice_rules(
 business_id uuid primary key references public.businesses, enabled text[] not null, minutes int not null check(minutes between 1 and 180)
);
alter table private.bulletins enable row level security;
alter table private.notice_reads enable row level security;
alter table private.notice_rules enable row level security;
revoke all on private.bulletins,private.notice_reads,private.notice_rules from public,anon,authenticated;

create function public.publish_bulletin(title text,body text,site uuid default null,ref uuid default null,expected int default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager(); saved uuid;
begin
 if site is not null then perform private.schedule_manager(site); end if;
 if ref is null then
   insert into private.bulletins(business_id,site,author,title,body) values(actor.business_id,site,actor.id,trim(title),trim(body)) returning id into saved;
 else
   update private.bulletins b set title=trim(publish_bulletin.title),body=trim(publish_bulletin.body),
     author=actor.id,published=clock_timestamp(),revision=revision+1
     where b.id=ref and b.business_id=actor.business_id and b.revision=expected and b.site is not distinct from publish_bulletin.site
     returning b.id into saved;
   if not found then raise object_not_in_prerequisite_state; end if;
 end if;
 return saved;
end $$;

create function public.notice_settings(enabled text[],minutes integer)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.employees:=private.manager();
begin
 if not enabled<@array['schedule','before','missing','split','decision','evaluation','sop','daily'] then raise invalid_parameter_value; end if;
 insert into private.notice_rules values(actor.business_id,enabled,minutes)
 on conflict(business_id) do update set enabled=excluded.enabled,minutes=excluded.minutes;
end $$;

create function public.inbox()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me record; rules text[]; lead_time integer; t timestamptz:=statement_timestamp(); today date; manages boolean;
begin
 select * into me from public.my_account();
 if not found then raise insufficient_privilege; end if;
 manages:=me.role in ('owner','admin');
 today:=(t at time zone me.time_zone)::date;
 select enabled,minutes into rules,lead_time from private.notice_rules where business_id=me.business_id;
 rules:=coalesce(rules,array['schedule','before','missing','split','decision','evaluation','sop','daily']);
 lead_time:=coalesce(lead_time,30);
 return jsonb_build_object('items',(
 with slots as (
   select a.*,row_number() over(partition by a.day_id order by a.starts_at) seq
   from private.attendance_results a where a.employee_id=me.id and a.business_id=me.business_id
    and not a.retired and a.work_date between today-1 and today+1
 ), messages(k,kind,at_time,title,body,link) as (
   select b.id::text||':'||b.revision,'bulletin',b.published,b.title,b.body,null::text
   from private.bulletins b where b.business_id=me.business_id and (b.site is null or b.site=me.outlet_id)
   union all
   select d.id::text||':'||d.version,'schedule',d.published_at,'Jadwal terbit atau berubah',to_char(d.work_date,'DD/MM/YYYY'),'/jadwal?tanggal='||d.work_date
   from private.visible_days d where d.employee_id=me.id and d.business_id=me.business_id and d.status='published'
     and d.work_date between today-31 and today+62
   union all
   select a.day_id::text||':'||a.version||':'||a.id,
    case when t>=a.starts_at then 'missing' when a.seq=2 then 'split' else 'before' end,
    case when t>=a.starts_at then a.starts_at else a.starts_at-lead_time*interval '1 minute' end,
    case when t>=a.starts_at then 'Belum absen' else 'Bersiap masuk' end,
    case when a.seq=2 then 'Sesi kedua Split' else 'Sesi kerja' end||' · '||to_char(a.starts_at at time zone a.zone,'DD/MM HH24:MI'),'/hari-ini'
   from slots a where a.receipt_id is null and a.valid_at is null and a.state not in ('excused','verified','alfa','review')
    and t>=a.starts_at-lead_time*interval '1 minute' and t<a.ends_at
   union all
   select r.id::text,'decision',r.reviewed_at,'Keputusan pengajuan',
    case when r.status='approved' then 'Disetujui' else 'Periksa keputusan' end||' · '||r.first_day,'/jadwal/izin'
    from private.staff_requests r where r.employee_id=me.id and r.reviewed_at>=t-interval '90 days' and r.status<>'pending'
   union all
   select r.id::text,case when r.kind in ('sop','reverse') then 'sop' else 'evaluation' end,coalesce(r.decided,r.recorded),
     case when r.kind in ('sop','reverse') then 'Catatan SOP diperbarui' else 'Evaluasi disahkan' end,
     to_char(r.period,'MM/YYYY'),'/profil/evaluasi'
    from private.reviews r where r.person=me.id and (r.kind in ('sop','reverse','status') or r.kind='score' and r.approved)
      and coalesce(r.decided,r.recorded)>=t-interval '90 days'
   union all
   select today::text,'daily',today::timestamp at time zone me.time_zone,'Laporan operasional',to_char(today,'DD/MM/YYYY'),'/profil/laporan'
     where me.role='owner'
 ), live as (
   select distinct on (kind,k) kind||':'||k id,kind,at_time,title,body,link from messages
   where kind='bulletin' or kind=any(rules) order by kind,k,at_time desc
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'kind',m.kind,'at',m.at_time,'title',m.title,
   'body',m.body,'link',m.link,'read',r.seen) order by m.at_time desc,m.id),'[]')
 from live m left join private.notice_reads r on r.notice=m.id and r.person=me.id
 ))||case when manages then jsonb_build_object('enabled',rules,'minutes',lead_time,
 'sites',(select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name)) from public.outlets o where o.business_id=me.business_id),
 'posts',coalesce((select jsonb_agg(jsonb_build_object('ref',b.id,'title',b.title,'body',b.body,'site',b.site,'version',b.revision,
 'seen',(select count(*) from private.notice_reads n where n.notice='bulletin:'||b.id||':'||b.revision)) order by published desc)
 from private.bulletins b where b.business_id=me.business_id),'[]')) else '{}'::jsonb end;
end $$;

create function public.read_notice(ref text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from jsonb_array_elements(public.inbox()->'items') m where m->>'id'=ref) then raise insufficient_privilege; end if;
 insert into private.notice_reads(person,notice) values(auth.uid(),ref) on conflict do nothing;
end $$;
revoke all on function public.publish_bulletin(text,text,uuid,uuid,int),public.notice_settings(text[],int),public.inbox(),public.read_notice(text) from public,anon;
grant execute on function public.publish_bulletin(text,text,uuid,uuid,int),public.notice_settings(text[],int),public.inbox(),public.read_notice(text) to authenticated;
