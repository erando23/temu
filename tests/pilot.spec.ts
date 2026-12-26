import {test,expect,sql} from './fixtures/accounts'
import type {SupabaseClient} from '@supabase/supabase-js'
import {prepare} from '../supabase/functions/payroll/review'
import {settleDay,type DayInput} from '../supabase/functions/_shared/day'
import {summarize} from '../src/features/reporting/report'
import {reconcile} from '../scripts/reconcile-period'

test.use({suite:'pilot',extraWorkers:1})
async function rpc(db:SupabaseClient,name:string,args:Record<string,unknown>={}){
  const start=Date.now()
  const {error,data}=await db.rpc(name,args)
  if(Date.now()-start>1000)console.log(name,Date.now()-start)
  if(error)throw Error(name+' '+error.code+' '+error.message)
  return data
}
test('Melati November 2025 • rekonsiliasi seluruh hari, slip dan kas',async({accounts,page})=>{
  test.setTimeout(600000)
  const {owner,admin,captain,worker,other,extra0}=accounts
  const staff=[worker,other,captain,admin,extra0]
  const site=(await rpc(admin.db,'my_account'))[0].outlet_id
  const month_start='2025-11-01',period='2025-11'
  // Backdate published rosters and synthetic QR receipts only for these fixture IDs.
  sql(`
    update placements set starts_on='2026-01-01',starts_at='2026-01-01 00:00+07'
      where employee_id in ('${accounts.fresh.id}','${accounts.slow.id}','${accounts.moving.id}');
    create temp table roster as
    select p.*,d,n,gen_random_uuid() day_id,gen_random_uuid() am,gen_random_uuid() pm,
      case when d%7=rest then 'off'
        when n=3 or n=0 and d%2=0 then 'split'
        when n in (0,2) or n=1 and d%7 in (1,2) then 'long' else 'regular' end kind
    from placements p join (values ${staff.map(({id},i)=>`('${id}'::uuid,${i},${[0,5,4,3,2][i]})`).join(',')})
      as t(person,n,rest) on p.employee_id=person cross join generate_series(1,30) d;
    insert into private.schedule_days(id,business_id,employee_id,outlet_id,placement_id,work_date,zone,kind,version,
      status,session_ids,themes,author_id,requires_approval_at)
    select day_id,business_id,employee_id,outlet_id,id,date '2025-10-31'+d,'Asia/Jakarta',kind,1,'published',
      case kind when 'off' then '{}'::uuid[] when 'split' then array[am,pm] else array[am] end,
      case kind when 'off' then '{}'::text[] when 'split' then array['Rimbun','Senja'] else array['Rimbun'] end,
      '${admin.id}',now() from roster;
    insert into private.work_sessions
    select am,day_id,'2025-10-31 08:00+07'::timestamptz+d*interval '1 day',
      '2025-10-31 08:00+07'::timestamptz+d*interval '1 day'+
        (case kind when 'split' then 4 when 'long' then 10 else 8 end)*interval '1 hour','Rimbun'
      from roster where kind<>'off';
    insert into private.work_sessions
    select pm,day_id,'2025-10-31 16:00+07'::timestamptz+d*interval '1 day',
      '2025-10-31 20:00+07'::timestamptz+d*interval '1 day','Senja' from roster where kind='split';
    insert into private.qr_receipts(business_id,outlet_id,placement_id,employee_id,session_id,day_id,
      version,work_date,starts_at,ends_at,zone,received_at)
    select a.business_id,a.outlet_id,a.placement_id,a.employee_id,a.id,a.day_id,a.version,a.work_date,
      a.starts_at,a.ends_at,a.zone,a.starts_at+case when n=1 and d=22 then interval '20 minutes' else interval '0' end
    from private.active_sessions a join roster r using(day_id)
    where not (n=0 and d in (2,4,6) and a.id=pm or n=1 and d in (8,15));
  `)
  for(const [i,d,category] of [[0,1,'half'],[0,2,'half'],[0,3,'early'],[0,4,'early'],[1,8,'leave']] as const){
    const day='2025-11-0'+d
    const ref=await rpc(captain.db,'record_request',{site,person:staff[i].id,first_day:day,last_day:day,
      category,reason:'Keperluan keluarga',departure:category==='early'?day+'T11:00':null})
    await rpc(admin.db,'resolve_request',{ref,outcome:'approved',note:'Diperiksa'})
  }
  const attendance=await rpc(admin.db,'attendance_month',{site,month_start})
  const decisions=new Map<string,{revision:string,outcome:string}>()
  for(const {resolution:r} of attendance.sessions)if(r)decisions.set(r.dayId,r)
  expect([...decisions.values()].map(r=>r.outcome).sort()).toEqual(['alfa','half'])
  for(const [target,{revision}] of decisions)
    await rpc(admin.db,'finalize_attendance',{site,target,revision,reason:'Sudah dikonfirmasi'})
  const rules=await rpc(admin.db,'review_settings',{job_name:'Kasir',starts:month_start,minimum:80,
    indicators:[{name:'Mutu',weight:100}],bands:[{from:0,to:80,percent:70}]})
  const ref=await rpc(admin.db,'sop_category',{label:'Seragam',points:25})
  await rpc(captain.db,'record_review',{person_id:worker.id,month_start,action:'sop',note:'Apron',ref})
  const rows:{employeeId:string,component:string,legacy:number,temu:number}[]=[]
  const expected=[]
  for(const [i,{id:person_id}] of staff.entries()){
    const args={person_id,month_start}
    await rpc(owner.db,'record_review',{person_id,month_start:'2025-04-01',action:'status',note:'Lulus',stage:'passed',effective:'2025-04-01'})
    const score=await rpc(i===0?captain.db:owner.db,'record_review',{...args,action:'score',note:'Evaluasi',ref:rules,marks:[i===0?78:90]})
    if(i===0)await rpc(admin.db,'decide_review',{ref:score,accept:true,reason:'Sesuai'})
    const save=(category:string,amounts:Record<string,number|null>)=>rpc(owner.db,'save_pay_input',
      {...args,category,amounts,job_name:'Kasir',expected:null,reason:'Uji lokal'})
    if(i===0)await save('job',{salary:3000000,transport:null,position:null,fuel:null,meal:15000,sop:100000,performance:100000,discipline:50000})
    await save('person',{health:150000,bpjs:i<3?30000:null,employer:i<3?50000:null})
    await save('month',{thr:null,overtime:50000,extra:null,fine:null,adjustment:null})
    if(i===0)for(const [kind,principal,installment] of [['cash',250000,null],['goods',430000,200000]] as const)
      await rpc(owner.db,'create_loan',{person_id,ref:crypto.randomUUID(),kind,principal,installment,description:'Uji '+kind,actual_date:'2025-11-03',opening:true})
    const days:DayInput[]=(await rpc(owner.db,'work_days',args)).days
    expect(days.map(d=>d.workDate)).toEqual(Array.from({length:30},(_,j)=>period+'-'+String(j+1).padStart(2,'0')))
    const daily=days.map(d=>settleDay({...d,joined:'2025-01-01',salary:3000000,mealRecipient:true}))
    expect(daily.filter(d=>d.review)).toEqual([])
    if(i===0){
      expect(days.slice(0,6).map(d=>d.kind)).toEqual(['long','split','long','split','long','split'])
      expect(daily.slice(0,8).map(d=>d.meal)).toEqual([0,0,0,0,15000,0,0,15000])
      expect(daily.filter(d=>d.weight===0.5)).toHaveLength(5)
    }
    const meal=[315000,120000,390000,390000,0][i]
    expect(daily.reduce((sum,d)=>sum+d.meal,0)).toBe(meal)
    const lines={'Gaji pokok':3000000,'Uang makan':meal,'Bonus SOP':i===0?75000:100000,
      'Bonus performa':i===0?70000:100000,'Bonus disiplin':i<2?0:50000,'Bonus kesehatan':150000,
      'Potongan kehadiran':[-275000,-210000,0,0,0][i],...(i<3?{'BPJS karyawan':-30000}:{}),Lembur:50000}
    const net=Object.values(lines).reduce((a,b)=>a+b,0)-(i===0?350000:0)
    const capacity=i===0?350000:null
    const {source}=await rpc(owner.db,'close_board',args)
    const preview=prepare(period,person_id,source,capacity)
    expect(preview.blockers).toEqual([])
    expect(preview.result?.net).toBe(net)
    const values=(items:{label:string,value:number}[])=>Object.fromEntries(items.map(l=>[l.label,l.value]))
    expect(values(preview.draft.lines)).toEqual(lines)
    const {data,error}=await owner.db.functions.invoke('payroll',{body:{...args,sourceVersion:source.sourceVersion,capacity,key:crypto.randomUUID()}})
    expect(error?.context?.status).toBeUndefined()
    expect(data).toMatchObject({version:1,net})
    const {slip}=await rpc(owner.db,'close_board',args)
    expect(slip).toMatchObject({net,employer:i<3?50000:0})
    await rpc(owner.db,'cash_action',{ref:slip.id,operation:'hand',actual_date:'2025-12-01',expected:net,evidence:'Tanda terima uji'})
    expected.push({'BPJS karyawan':0,...lines,Neto:net,Kas:net,Kasbon:i===0?-250000:0,Cicilan:i===0?-100000:0,Saldo:i===0?330000:0,Pembulatan:0})
  }
  const data=await rpc(owner.db,'period_report',{month_start,site})
  const totals=summarize(data,site)
  for(const [i,{id:employeeId}] of staff.entries()){
    const slip=data.slips.find((s:{person:string,current:boolean})=>s.person===employeeId&&s.current)
    expect(slip.days).toHaveLength(30)
    const actual:Record<string,number>={'BPJS karyawan':0,...Object.fromEntries(slip.lines.map((l:{label:string,value:number})=>[l.label,l.value])),
      Neto:slip.net,Kas:slip.events.find((e:{kind:string})=>e.kind==='hand').amount,Kasbon:-slip.plan.cash,
      Cicilan:-slip.plan.goods,Saldo:slip.plan.remaining,Pembulatan:slip.plan.rounding}
    for(const [component,legacy] of Object.entries(expected[i]))rows.push({employeeId,component,legacy,temu:actual[component]})
  }
  const net=expected.reduce((sum,r)=>sum+r.Neto,0)
  expect(totals.outlets[0]).toMatchObject({people:5,net,paid:net,balance:330000,sessions:168,present:163,late:1})
  expect(reconcile({period,outlet:site,roster:staff.map(s=>s.id),components:Object.keys(expected[0]),rows,
    rightsReviewed:true,deductionsReviewed:true,restorePassed:false,ownerApproval:''})).toEqual({open:[],missing:[],extra:0,ready:false})
  console.log({net,amounts:expected.map(e=>e.Neto),rows:rows.length,present:totals.present,sessions:totals.sessions.length})
  await page.addInitScript(session=>{
    localStorage.setItem('temu.session',session)
    window.print=()=>{
      const print=document.querySelector('.cash-paper')!.cloneNode(true) as HTMLElement
      print.id='pilot-print'
      document.body.append(print)
    }
  },JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/profil/kas')
  await page.getByLabel('Periode').fill(period)
  await page.getByRole('button',{name:'Pilih semua'}).click()
  await page.getByRole('button',{name:'Cetak atau simpan sebagai PDF'}).click()
  const tickets=page.locator('#pilot-print .cash-ticket')
  await expect(tickets).toHaveCount(5)
  for(const [i,nik] of [0,3,6,4,8].entries())
    await expect(tickets.filter({hasText:'E2E-'+nik})).toContainText(expected[i].Neto.toLocaleString('id-ID'))
  await page.emulateMedia({media:'print'})
  const pdf=await page.pdf({preferCSSPageSize:true})
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBe(2)
})
