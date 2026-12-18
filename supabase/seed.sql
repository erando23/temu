-- Fictional accounts for an isolated LOCAL stack only. Never push --include-seed.
insert into public.businesses (id, name, nik_prefix, next_number)
values ('00000000-0000-4000-8000-000000000010','Dapur Contoh','TM', 6);

insert into public.outlets(id, business_id, name, time_zone, opens_at, closes_at)
select ('00000000-0000-4000-8000-00000000000'||n)::uuid, '00000000-0000-4000-8000-000000000010', label, tz, '07:00', '21:00'
from (values (1,'Melati','Asia/Jakarta'),(7,'Mawar','Asia/Jakarta'),(8,'Anggrek','Asia/Makassar')) t(n,label,tz);

do $$
declare
  person record;
  uid uuid;
  alias_email text;
begin
  for person in select * from (values
    (2,'Rani','Kasir','employee',1),
    (3,'Bayu','Kepala shift','captain',1),
    (4,'Wulan','Staf SDM','admin',7),
    (5,'Dian','Pemilik','owner',1),
    (6,'Tia','Barista','employee',7)
  ) t(n,label,job,access_role,outlet) loop
    uid := ('00000000-0000-4000-8000-00000000000'||person.n)::uuid;
    alias_email := '628000000000'||person.n||'@temu.invalid';
    insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated',alias_email,
      extensions.crypt('TemuUji!2026',extensions.gen_salt('bf',10)),now(),
      '{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');
    insert into auth.identities(provider_id, user_id, identity_data, provider, created_at, updated_at)
    values(uid::text,uid,jsonb_build_object('sub',uid::text,'email',alias_email,'email_verified',true),'email',now(),now());
    insert into public.employees(id,business_id,nik,name,position,role,service_from)
    values(uid,'00000000-0000-4000-8000-000000000010','TM-000'||(person.n-1),person.label,person.job,person.access_role,'2025-01-01');
    insert into public.placements(business_id,employee_id,outlet_id,starts_on)
    values ('00000000-0000-4000-8000-000000000010',uid,('00000000-0000-4000-8000-00000000000'||person.outlet)::uuid,'2025-01-01');
  end loop;
end $$;
-- Tia starts at the initial password. Other demo users have not bound any browser.
update private.registration set password_changed=true,
  profile='{"address":"Jalan Contoh 1","contact":"Budi","phone":"6280000000001"}'
where employee_id in ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005');
update private.registration set documents='{agreement}' where employee_id='00000000-0000-4000-8000-000000000006';
