import {publishRest} from './coverage'
import {summarize,type Data} from '../../src/features/reporting/report'
import {reconcile} from '../../scripts/reconcile-period'
import {test,expect} from './accounts'

export function checkClose(mode:'serentak'|'layar'){
test('Owner menyimpan tarif, simulasi berulang dan mengunci tanpa pembayaran',async({page,accounts:{owner,worker,admin,captain}})=>{
  test.setTimeout(90000)
  const day='2025-11-03',month_start='2025-11-01'
  const site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const entries=[{person:worker.id,day,kind:'regular',reason:'Simulasi',sessions}]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day:day})
  expect((await admin.db.rpc('publish_schedule',{site,first_day:day,drafts:[data.days[0].id]})).error).toBeNull()
  const slot=data.days[0].sessions[0].id
  const report=await captain.db.rpc('report_incident',{site,slot,kind:'camera',local_time:day+'T08:00',reason:'Kamera',evidence:'Saksi'})
  expect((await admin.db.rpc('decide_incident',{ref:report.data,accept:true,note:'Disaksikan'})).error).toBeNull()
  expect((await owner.db.rpc('record_review',{person_id:worker.id,month_start:'2025-04-01',action:'status',
    note:'Disahkan',stage:'passed',effective:'2025-04-01'})).error).toBeNull()
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/')
  await page.getByRole('link',{name:'Simulasi gaji'}).click()
  await page.getByLabel('Periode').fill('2025-11')
  const people=page.getByRole('combobox',{name:'Karyawan'})
  await people.selectOption(worker.id)
  await expect(page.getByText('Simulasi belum dapat dilanjutkan')).toBeVisible()
  async function save(){
    await page.getByRole('button',{name:/Tandai kolom kosong/}).click()
    await page.getByLabel('Alasan perubahan').fill('Uji lokal')
    await page.getByRole('button',{name:'Sahkan dan simpan'}).click()
    await expect(page.getByText('Versi baru tersimpan.')).toBeVisible()
  }
  await page.getByRole('button',{name:'Standar jabatan'}).click()
  await page.getByLabel('Gaji pokok (Rp)').fill('3000000')
  await save()
  await page.getByRole('button',{name:'Gaji dan tunjangan'}).click()
  await page.getByLabel('Bonus kesehatan (Rp)').fill('150000')
  await expect(page.getByLabel('Iuran BPJS karyawan (Rp)')).toHaveCount(0)
  await page.getByLabel('Aktifkan iuran BPJS karyawan').check()
  await page.getByLabel('Iuran BPJS karyawan (Rp)').fill('15001')
  await page.getByLabel('Aktifkan iuran BPJS pemberi kerja').check()
  await page.getByLabel('Iuran BPJS pemberi kerja (Rp)').fill('50000')
  await save()
  await expect(page.getByLabel('Iuran BPJS karyawan (Rp)')).toHaveValue('15001')
  await people.selectOption(admin.id)
  await expect(page.getByLabel('Aktifkan iuran BPJS karyawan')).not.toBeChecked()
  await expect(page.getByLabel('Aktifkan iuran BPJS pemberi kerja')).not.toBeChecked()
  await people.selectOption(worker.id)
  await expect(page.getByLabel('Iuran BPJS pemberi kerja (Rp)')).toHaveValue('50000')
  await page.getByRole('button',{name:'Komponen bulanan'}).click()
  await expect(page.getByText(/Pajak|BPJS/)).toHaveCount(0)
  await save()
  await page.getByRole('button',{name:'Simulasi',exact:true}).click()
  await expect(page.getByText(/Jadwal untuk 29 tanggal belum terbit/).first()).toBeVisible()
  const incomplete=(await owner.db.rpc('close_board',{month_start,person_id:worker.id})).data.source
  expect(incomplete.missing).toHaveLength(29)
  const blocked=await owner.db.functions.invoke('payroll',{body:{month_start,person_id:worker.id,
    sourceVersion:incomplete.sourceVersion,capacity:null,key:crypto.randomUUID()}})
  expect(blocked.error?.context?.status).toBe(422)
  await publishRest(captain.db,admin.db,site,worker.id)
  await page.getByRole('button',{name:'Muat ulang'}).click()
  await expect(page.getByText('Rp 3.135.000',{exact:true})).toBeVisible()
  await expect(page.getByText('Rp 3.134.999',{exact:true})).toBeVisible()
  await expect(page.getByText('Rp 1',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  const snapshot=()=>owner.db.rpc('payroll_board',{person_id:worker.id,month_start})
  const before=await snapshot()
  await page.getByRole('button',{name:'Muat ulang'}).click()
  await expect(page.getByText('Rp 3.135.000',{exact:true})).toBeVisible()
  expect((await snapshot()).data.sourceVersion).toBe(before.data.sourceVersion)
  for(const [kind,principal,installment] of [['cash',250000,null],['goods',430000,200000]] as const){
    expect((await owner.db.rpc('create_loan',{person_id:worker.id,ref:crypto.randomUUID(),kind,principal,
      installment,description:'Uji '+kind,actual_date:day,opening:true})).error).toBeNull()
  }
  const updated=await snapshot()
  expect(updated.data.sourceVersion).not.toBe(before.data.sourceVersion)
  await page.getByRole('button',{name:'Muat ulang'}).click()
  await page.getByLabel('Batas potongan (Rp)').fill('350000')
  await expect(page.getByText(/Periksa batas potongan/)).toBeVisible()
  await page.getByLabel('Saya sudah memeriksa batas potongan').check()
  await expect(page.getByText('Rp 2.785.000',{exact:true})).toBeVisible()
  await expect(page.getByText(/Tunggakan yang diteruskan Rp\s100\.000/)).toBeVisible()
  await page.getByRole('button',{name:'Muat ulang'}).click()
  await expect(page.getByText(/Periksa batas potongan/)).toBeVisible()
  expect((await snapshot()).data.debts).toEqual(updated.data.debts)
  await people.selectOption(admin.id)
  await expect(page.getByText('Simulasi belum dapat dilanjutkan')).toBeVisible()
  await expect(page.getByText('Rp 3.135.000')).toHaveCount(0)
  await page.getByRole('button',{name:'Aturan penggajian'}).click()
  await page.getByRole('checkbox',{name:'Tugas tambahan'}).check()
  await page.getByLabel('Alasan perubahan').fill('Input tugas saja')
  await page.getByRole('button',{name:'Simpan izin'}).click()
  await expect(page.getByText('Versi baru tersimpan.')).toBeVisible()
  expect((await admin.db.rpc('payroll_board',{month_start})).data.allowed).toEqual({extra:true})
  const args={month_start,person_id:worker.id}
  const closing=()=>owner.db.rpc('close_board',args)
  const sourceVersion=(await closing()).data.source.sourceVersion
  const key=crypto.randomUUID()
  const finalize=(request=key,version=sourceVersion)=>owner.db.functions.invoke('payroll',{
    body:{...args,sourceVersion:version,capacity:350000,key:request,net:1}})
  for(const user of [captain,admin,worker]){
    expect((await user.db.rpc('close_board',args)).error?.code).toBe('42501')
  }
  expect((await finalize(key,'lama')).error?.context?.status).toBe(409)
  await page.goto('/')
  await page.getByRole('link',{name:'Penutupan periode'}).click()
  await page.getByLabel('Periode').fill('2025-11')
  await people.selectOption(admin.id)
  await expect(page.getByText('Slip belum dapat dikunci')).toBeVisible()
  await people.selectOption(worker.id)
  await page.getByLabel(/Batas potongan yang sudah diperiksa/).fill('350000')
  await expect(page.getByRole('button',{name:'Kunci slip'})).toBeDisabled()
  await page.getByLabel(/Saya sudah memeriksa/).check()
  const requests=mode==='serentak'?await Promise.all([finalize(),finalize(),finalize(crypto.randomUUID())]):[]
  if(mode==='layar')await page.getByRole('button',{name:'Kunci slip'}).click()
  else await page.getByRole('button',{name:'Muat ulang'}).click()
  await expect(page.getByText(/Slip terkunci · Versi 1/)).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  const locked=(await closing()).data.slip
  expect(locked).toMatchObject({net:2785000,version:1,snapshot:{sourceVersion}})
  for(const r of requests){
    if(r.data)expect(r.data.id).toBe(locked.id)
    else expect(r.error?.context?.status).toBe(409)
  }
  expect((await finalize(locked.key)).data.id).toBe(locked.id)
  const loans=(await owner.db.rpc('loan_board',{person_id:worker.id})).data.loans
  for(const loan of loans){
    expect(loan.entries.filter((e:{action:string})=>e.action==='payroll')).toHaveLength(1)
  }
  expect((await snapshot()).data.debts).toMatchObject([{balance:330000,due:100000}])
  expect((await owner.db.rpc('save_pay_input',{...args,category:'month',amounts:{...updated.data.month.values,adjustment:50000},
    reason:'Setelah tutup',expected:updated.data.month.id,job_name:'Kasir'})).error).toBeNull()
  expect((await closing()).data.slip).toEqual(locked)
  await page.goto('/profil/payroll')
  await page.getByLabel('Periode').fill('2025-11')
  await people.selectOption(worker.id)
  await expect(page.getByText(/Slip terkunci · Versi 1/)).toBeVisible()
  if(mode==='layar'){
    for(const user of [captain,admin,worker]){
      expect((await user.db.rpc('cash_board',{month_start})).error?.code).toBe('42501')
    }
    await page.goto('/')
    await page.getByRole('link',{name:'Kas dan slip gaji'}).click()
    await page.getByLabel('Periode').fill('2025-11')
    await page.getByText('Catat atau revisi').click()
    await page.getByLabel('Nominal transaksi (Rp)').fill('2785000')
    await page.getByLabel('Tanggal transaksi').fill('2025-12-01')
    await page.getByLabel(/Saya sudah memeriksa/).check()
    await page.getByRole('button',{name:'Simpan penyerahan uang tunai'}).click()
    await expect(page.getByText(/Selesai · Tunai/)).toBeVisible()
    await page.getByText('Catat atau revisi').click()
    await page.getByRole('combobox',{name:'Tindakan'}).selectOption('reopen')
    await page.getByLabel('Alasan revisi').fill('Insentif disetujui')
    await page.getByLabel(/Saya sudah memeriksa/).check()
    await page.getByRole('button',{name:'Simpan buka kembali'}).click()
    await expect(page.getByText(/Revisi terbuka/)).toBeVisible()
    await page.getByLabel('Alasan pembatalan revisi').fill('Periksa ulang')
    await page.getByLabel(/Slip terkunci dan transaksi sebelumnya tetap berlaku/).check()
    await page.getByRole('button',{name:'Batalkan revisi'}).click()
    await expect(page.getByText(/Selesai · Tunai/)).toBeVisible()
    expect((await closing()).data.slip).toEqual(locked)
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta'}).format(new Date())
    expect((await owner.db.rpc('change_employment',{person:worker.id,operation:'resign',effective:today})).error).toBeNull()
    const tomorrow=new Date(Date.parse(today)+86400000).toISOString().slice(0,10)
    expect((await owner.db.rpc('change_employment',{person:worker.id,operation:'rehire',effective:tomorrow,site,credited_from:tomorrow})).error).toBeNull()
    expect((await owner.db.rpc('cash_action',{ref:locked.id,operation:'reopen',evidence:'Insentif'})).error).toBeNull()
    const revision=(await closing()).data.source
    expect(revision.joined).toBe('2025-01-01')
    const second=await finalize(crypto.randomUUID(),revision.sourceVersion)
    expect(second.data).toMatchObject({version:2,net:2835000})
    expect((await finalize(second.data.key,revision.sourceVersion)).data.id).toBe(second.data.id)
    const after=(await owner.db.rpc('loan_board',{person_id:worker.id})).data.loans
    for(const loan of after){
      expect(loan.entries.filter((e:{action:string})=>e.action==='payroll')).toHaveLength(2)
      expect(loan.entries.filter((e:{action:string})=>e.action==='undo')).toHaveLength(1)
    }
    expect((await snapshot()).data.debts).toMatchObject([{balance:330000,due:100000}])
    await page.getByRole('button',{name:'Muat ulang'}).click()
    await expect(page.getByText(/Sisa yang harus dibayar .*50.000/)).toBeVisible()
    const hand={ref:second.data.id,operation:'hand',actual_date:'2025-12-02',evidence:'Kwitansi 2',expected:50000}
    const replies=await Promise.all([owner.db.rpc('cash_action',hand),owner.db.rpc('cash_action',hand)])
    expect(replies.filter(r=>!r.error)).toHaveLength(1)
    expect((await owner.db.rpc('cash_board',{month_start})).data[1].events[0].amount).toBe(50000)
    const {data:report,error}=await owner.db.rpc('period_report',{month_start,site})
    expect(error).toBeNull()
    const totals=summarize(report as Data,site)
    expect(totals).toMatchObject({people:1,present:1,net:2835000})
    const periodSlip=report.slips.find((s:{current:boolean})=>s.current)
    const legacy:Record<string,number>={'Gaji pokok':3000000,'Bonus kesehatan':150000,'BPJS karyawan':-15001,
      'Penyesuaian Owner':50000,'Potongan kehadiran':0,Kasbon:-250000,Cicilan:-100000,Pembulatan:1,Neto:2835000,Kas:2835000,Saldo:330000}
    const actual={...Object.fromEntries(periodSlip.lines.map((l:{label:string,value:number})=>[l.label,l.value])),
      Kasbon:-periodSlip.plan.cash,Cicilan:-periodSlip.plan.goods,Pembulatan:periodSlip.plan.rounding,
      Neto:totals.net,Kas:totals.outlets[0].paid,Saldo:totals.outlets[0].balance} as Record<string,number>
    const rows=Object.keys(actual).map(component=>({employeeId:worker.id,component,legacy:legacy[component],temu:actual[component]}))
    expect(reconcile({period:'2025-11',outlet:site,roster:[worker.id],components:Object.keys(legacy),rows,
      rightsReviewed:true,deductionsReviewed:true,restorePassed:true,ownerApproval:''}))
      .toEqual({open:[],missing:[],extra:0,ready:false})
  }
})
}
