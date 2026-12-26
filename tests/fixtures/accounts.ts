import { test as base, expect, type Page } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID, randomInt } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { loadEnv } from 'vite'

const {VITE_SUPABASE_URL:url,VITE_SUPABASE_KEY:key} = loadEnv('test',process.cwd())
if (url !== 'http://127.0.0.1:55321' || !key.startsWith('sb_publishable_')) throw Error('Gunakan Supabase lokal Temu.')
const client = () => createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
const password = 'TemuTes!2026'
export const token = () => randomUUID()
export function sql(input:string) {
  execFileSync('docker',['exec','-i','supabase_db_temu-fondasi','psql','-U','postgres','-v','ON_ERROR_STOP=1','-1','-q'],{input})
}
export async function login(page:Page,phone:string,secret=password) {
  await page.getByLabel('Nomor HP').fill(phone)
  await page.getByLabel('Kata sandi',{exact:true}).fill(secret)
  await page.getByRole('button',{name:'Masuk',exact:true}).click()
}

type User = { id:string, phone:string, db:SupabaseClient, device:string }
type Accounts = Record<'worker'|'moving'|'slow'|'fresh'|'other'|'admin'|'owner'|'captain'|`extra${number}`,User>

// Distinct worker options prevent Playwright from reusing a business across suites.
const fixture = base.extend<{}, {accounts:Accounts,extraWorkers:number,suite:string}>({
  suite:['',{scope:'worker',option:true}],
  extraWorkers:[0,{scope:'worker',option:true}],
  accounts:[async ({extraWorkers,suite},use) => {
    const business = randomUUID(), site = randomUUID()
    const accounts = {} as Accounts
    const prefix = '0801'+randomInt(1000000,9999999)
    const records = [
      ['worker','Lina','employee'],['slow','Toni','employee'],['fresh','Luna','employee'],['other','Rudi','employee'],
      ['admin','Sari','admin'],['owner','Adi','owner'],['captain','Ayu','captain'],['moving','Rio','employee'],
      ...Array.from({length:extraWorkers},(_,i)=>[`extra${i}`,`Staf ${i}`,['monthly','pilot','recovery','password'].includes(suite)?'purchasing':'employee'] as const),
    ] as const
    sql(`insert into businesses (id,name) values ('${business}','Temu E2E');
      insert into outlets(id,business_id,name) values ('${site}','${business}','Melati');
      insert into outlets(business_id,name,time_zone) values ('${business}','Mawar','Asia/Makassar');
      ${records.map(([name,label,role],index)=>{
        const id = randomUUID(), phone = prefix+index, email = '62'+phone.slice(1)+'@temu.invalid'
        accounts[name] = {id,phone,device:token(),db:client()}
        return `insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
          raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
          values ('00000000-0000-0000-0000-000000000000','${id}','authenticated','authenticated','${email}',
          extensions.crypt('${password}',extensions.gen_salt('bf',8)),now(),
          '{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');
        insert into employees(id,business_id,nik,name,position,role,service_from)
          values ('${id}','${business}','E2E-${index}','${label}','Kasir','${role}','2025-01-01');
        insert into placements(business_id,employee_id,outlet_id,starts_on)
          values ('${business}','${id}','${site}','2025-01-01');`
      }).join('\n')}`)
    const {worker,fresh} = accounts
    try {
      sql(`update private.registration set password_changed=true,
        profile='{"address":"Jalan 1","contact":"Tia","phone":"6280000000001"}'
        where employee_id in (select id from employees where business_id='${business}') and employee_id not in ('${fresh.id}','${accounts.slow.id}');`)
      for (const user of Object.values(accounts)) {
        const {error} = await user.db.auth.signInWithPassword({email:'62'+user.phone.slice(1)+'@temu.invalid',password})
        if (error) throw error
      }
      const {error} = await worker.db.rpc('register_device',{device:worker.device})
      if (error) throw error
      await use(accounts)
    } finally {
      const ids = Object.values(accounts).map(u=>"'"+u.id+"'").join(',')
      // Password changes can invalidate the fixture's session before teardown.
      const local = JSON.parse(execFileSync(process.execPath,['node_modules/supabase/dist/supabase.js','status','-o','json'],{encoding:'utf8'}))
      const cleanup = createClient(url,local.SECRET_KEY,{auth:{persistSession:false}}).storage.from('dokumen')
      const files = await cleanup.list(fresh.id)
      if (files.error) throw files.error
      if (files.data.length) {
        const result = await cleanup.remove(files.data.map(f=>fresh.id+'/'+f.name))
        if (result.error) throw result.error
      }
      sql(`create temporary table fixture_users on commit drop as
          select id from employees where business_id='${business}';
        delete from private.loan_entries where loan_id in (select id from private.loans where business_id='${business}');
        delete from private.cash_events where slip in (select id from private.payslips where business_id='${business}');
        delete from private.report_times where person in (${ids});
        delete from private.notice_reads where person in (${ids});
        delete from private.notice_rules where business_id='${business}';
        delete from private.bulletins where business_id='${business}';
        delete from private.payslips where business_id='${business}';
        delete from private.loans where business_id='${business}';
        delete from private.debt_period_locks where person in (${ids});
        delete from private.pay_inputs where business_id='${business}';
        delete from private.reviews where business_id='${business}';
        delete from private.sop_types where business_id='${business}';
        delete from private.review_rules where business_id='${business}';
        delete from private.day_decisions where reviewer in (${ids});
        delete from private.staff_requests where business_id='${business}';
        delete from private.absence_appeals where employee_id in (${ids});
        delete from private.attendance_locks where employee_id in (${ids});
        delete from private.time_proposals where author_id in (${ids});
        delete from private.p208_logs where employee_id in (${ids});
        delete from private.p208_batches where imported_by in (${ids});
        delete from private.p208_mappings where machine_id in (select id from private.p208_machines where business_id='${business}');
        delete from private.p208_machines where business_id='${business}';
        delete from private.incidents where business_id='${business}';
        delete from private.qr_receipts where business_id='${business}';
        delete from private.qr_issues where business_id='${business}';
        delete from private.qr_settings where outlet_id in (select id from outlets where business_id='${business}');
        delete from private.schedule_questions where placement_id in (select id from placements where business_id='${business}');
        delete from private.work_sessions where original_day_id in (select id from private.schedule_days where business_id='${business}');
        delete from private.schedule_days where business_id='${business}';
        delete from audit_log where business_id='${business}';
        delete from placements where business_id='${business}';
        delete from employees where business_id='${business}';
        delete from outlets where business_id='${business}';
        delete from businesses where id='${business}';
        delete from auth.users where id in (select id from fixture_users);`)
    }
  },{scope:'worker',timeout:120000}],
})
export const test = fixture.extend<{saved:boolean}>({
  saved:[true,{option:true}],
  storageState:async ({saved,accounts,baseURL},use)=>{
    const {db,device} = accounts.worker
    const session = (await db.auth.getSession()).data.session!
    await use({cookies:[],origins:saved ? [{origin:baseURL!,localStorage:[
      {name:'temu.session',value:JSON.stringify(session)},{name:'temu.browser',value:device},
    ]}] : []})
  },
})
export { expect }
