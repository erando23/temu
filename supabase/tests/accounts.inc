-- Isolated per transaction, independent of the editable demo business.
insert into businesses (id,name,next_number) values ('10000000-0000-4000-8000-000000000010','Usaha uji',6);
insert into outlets(id,business_id,name,time_zone)
select ('10000000-0000-4000-8000-00000000000'||n)::uuid,'10000000-0000-4000-8000-000000000010',label,zone
from (values (1,'Melati','Asia/Jakarta'),(7,'Mawar','Asia/Jakarta'),(8,'Anggrek','Asia/Makassar')) t(n,label,zone);

do $$
declare
  person record;
  uid uuid;
begin
  for person in select * from (values
    (2,'Rani','employee',1), (3,'Bayu','captain',1), (4,'Wulan','admin',1),
    (5,'Dian','owner',1), (6,'Tia','employee',7)
  ) t(n,label,access_role,outlet) loop
    uid := ('10000000-0000-4000-8000-00000000000'||person.n)::uuid;
    insert into auth.users(id) values (uid);
    insert into employees(id,business_id,nik,name,position,role,service_from)
      values (uid,'10000000-0000-4000-8000-000000000010','TM-000'||(person.n-1),person.label,'Kasir',person.access_role,'2025-01-01');
    insert into placements(business_id,employee_id,outlet_id,starts_on)
      values ('10000000-0000-4000-8000-000000000010',uid,('10000000-0000-4000-8000-00000000000'||person.outlet)::uuid,'2025-01-01');
    update private.registration set password_changed=true,profile='{"address":"Jalan 1","contact":"Tia","phone":"6280000000001"}'
      where employee_id=uid;
    insert into auth.sessions(id,user_id,created_at) values (uid,uid,now()-interval '1 minute');
  end loop;
end $$;
