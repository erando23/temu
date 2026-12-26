import { test, expect } from './fixtures/accounts'
import { clock, monday, offset } from '../src/features/schedule/pattern'
import { localDay } from '../src/features/schedule/session'

test.use({suite:'team',extraWorkers:30,viewport:{width:320,height:740}})
test.describe.configure({timeout:120000})

const zone='Asia/Jakarta',location={latitude:-6.2,longitude:106.8,accuracy:8}
let site:string,day:string
function noScanLabel(){
  // The fixture session still runs for three hours, even past the nightly cutoff.
  return 'Belum absen'
}
const slots=new Map<string,string>()
test.beforeAll(async ({accounts})=>{
  const {captain,admin}=accounts
  site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const start=new Date(Date.now()-3600000)
  day=localDay(start,zone)
  const first_day=monday(day)
  const sessions=[{start:clock(start.toISOString(),zone),end:clock(new Date(+start+4*3600000).toISOString(),zone),theme:'Rimbun'}]
  const staff=Object.entries(accounts).filter(([key])=>key.startsWith('extra')||['moving','other','worker'].includes(key))
  const entries=staff.map(([,u])=>({person:u.id,day,kind:'regular',reason:'Uji',sessions}))
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  const drafts=data.days.map((d:{id:string})=>d.id)
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  for (const d of data.days) slots.set(d.person,d.sessions[0].id)
})

test('Sesi mendatang tanpa QR belum menunjukkan kehadiran',async({accounts:{admin,captain,worker},page})=>{
  const future=localDay(new Date(Date.now()+7*86400000),zone)
  const first_day=monday(future)
  const entries=[{person:worker.id,day:future,kind:'regular',reason:'Uji',sessions:[{start:'08:00',end:'12:00',theme:'Rimbun'}]}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:entries[0].sessions})).error).toBeNull()
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts:[data.days[0].id]})).error).toBeNull()
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/profil/kehadiran')
  await page.getByLabel('Tanggal kerja').fill(future)
  await expect(page.getByText('1 sesi belum dimulai',{exact:true})).toBeVisible()
  await expect(page.locator('article').getByText('Sesi belum dimulai',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Belum absen 0'})).toBeVisible()
  await page.getByRole('button',{name:'Hari sebelumnya'}).click()
  await expect(page.getByLabel('Tanggal kerja')).toHaveValue(offset(future,-1))
  await page.getByRole('button',{name:'Hari berikutnya'}).click()
  await expect(page.getByLabel('Tanggal kerja')).toHaveValue(future)
  await page.getByRole('button',{name:'Hari ini',exact:true}).click()
  await expect(page.getByLabel('Tanggal kerja')).toHaveValue(localDay(new Date(),zone))
  await expect(page.getByText('Hadir sementara')).toHaveCount(0)
  await page.getByLabel('Tanggal kerja').fill(future)
  await page.getByRole('link',{name:'Tinjau dan koreksi jam'}).click()
  await expect(page.getByLabel('Tanggal kerja')).toHaveValue(future)
  await expect(page.locator('article')).toHaveCount(1)
  await page.getByRole('link',{name:/← Kehadiran tim/}).click()
  await expect(page.getByLabel('Tanggal kerja')).toHaveValue(future)
})


test('Captain hanya melihat Libur setelah ACC dan bisa memfilter hari tanpa sesi',async({accounts:{admin,captain,worker},page})=>{
  const date=offset(day,16),first_day=monday(date)
  const entries=[{person:worker.id,day:date,kind:'off',sessions:[]}]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/profil/kehadiran?tanggal='+date)
  await expect(page.getByText(/Belum ada jadwal kerja atau libur/)).toBeVisible()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  const drafts=data.days.map((d:{id:string})=>d.id)
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  await page.getByRole('button',{name:'Perbarui'}).click()
  await page.getByRole('button',{name:'Libur 1'}).click()
  await expect(page.getByText('Lina',{exact:true})).toBeVisible()
  await expect(page.locator('article')).toHaveCount(0)
  await page.getByRole('button',{name:'Belum absen 0'}).click()
  await expect(page.getByText('Lina',{exact:true})).toHaveCount(0)
  await expect(page.getByText('Tidak ada karyawan yang cocok.')).toBeVisible()
  await expect(page.evaluate(()=>document.body.scrollWidth)).resolves.toBe(320)
})

for(const role of ['admin','owner'] as const){
  test(role+' memantau libur dan kehadiran per outlet di HP',async({accounts,page})=>{
    const date=offset(day,role==='admin'?23:30),first_day=monday(date)
    const {admin,captain,worker}=accounts
    const entries=[{person:worker.id,day:date,kind:'off',sessions:[]}]
    expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
    const {data}=await admin.db.rpc('team_schedule',{site,first_day})
    const drafts=data.days.filter((d:{day:string})=>d.day===date).map((d:{id:string})=>d.id)
    expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
    await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await accounts[role].db.auth.getSession()).data.session))
    await page.goto('/profil/kehadiran?outlet='+site+'&tanggal='+date)
    const outlet=page.getByRole('combobox',{name:'Outlet',exact:true})
    const off=page.getByRole('button',{name:'Libur 1'})
    await off.click()
    await expect(page.getByText('Lina',{exact:true})).toBeVisible()
    await expect(page.locator('article')).toHaveCount(0)
    await outlet.selectOption({label:'Mawar'})
    await expect(page.getByText(/Belum ada jadwal kerja atau libur/)).toBeVisible()
    await expect(page.getByText('Lina',{exact:true})).toHaveCount(0)
    await expect(page.getByRole('link',{name:'Rekap absensi'})).toHaveAttribute('href','/profil/rekonsiliasi?outlet='+await outlet.inputValue()+'&tanggal='+date)
    await page.getByRole('button',{name:'Outlet berikutnya'}).click()
    await expect(outlet).toHaveValue(site)
    await expect(off).toHaveAttribute('aria-pressed','true')
    await page.getByRole('button',{name:'Semua'}).click()
    await page.getByLabel('Tanggal kerja').fill(day)
    await page.getByRole('button',{name:noScanLabel()+' 33'}).click()
    await page.getByLabel('Cari nama atau jabatan').fill('lina')
    await expect(page.locator('article:visible')).toHaveCount(1)
    await expect(page.locator('article:visible')).toContainText('Kasir')
    await expect(page.getByRole('button',{name:'Terlambat 0'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Sudah absen 0'})).toBeVisible()
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  })
}

test('Formulir bertahan saat koneksi terganggu dan hilang saat akses dicabut',async({accounts:{captain},page})=>{
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/profil/kehadiran')
  await page.getByLabel('Tanggal kerja').fill(day)
  const row=page.locator('article').filter({has:page.getByText('Lina',{exact:true})})
  await row.locator('summary').first().click()
  await expect(row.getByLabel('Tanggal masuk')).toHaveValue(day)
  const time=row.getByLabel('Jam masuk')
  await time.fill('2400')
  await expect(time).toHaveValue('24.00')
  expect(await time.evaluate((el:HTMLInputElement)=>el.checkValidity())).toBe(false)
  await time.fill('1735')
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await expect(time).toHaveValue('17.35')
  expect(await time.evaluate((el:HTMLInputElement)=>el.checkValidity())).toBe(true)
  await row.getByLabel('Alasan').fill('Kamera rusak')
  let status=503
  await page.route('**/functions/v1/team-status',route=>route.fulfill({status,json:{error:'gagal'}}))
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(row.getByLabel('Alasan')).toHaveValue('Kamera rusak')
  status=403
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await expect(row).toHaveCount(0)
  await expect(page.getByRole('alert')).toBeVisible()
})

test('Dashboard Captain memperlihatkan 30 QR berbeda melalui pembaruan otomatis',async({accounts,page})=>{
  const {captain,admin}=accounts
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/')
  await expect(page.getByRole('link',{name:/Kehadiran tim/})).toContainText('0 dari 33 orang hadir')
  await page.getByRole('link',{name:new RegExp(noScanLabel())}).click()
  await expect(page.getByRole('button',{name:noScanLabel()+' 33'})).toHaveAttribute('aria-pressed','true')
  await expect(page.getByRole('link',{name:'Karyawan'})).toBeVisible()
  await page.getByLabel('Tanggal kerja').fill(day)
  const rows=page.locator('[data-receipt]')
  await expect(page.locator('article:visible').getByText(noScanLabel(),{exact:true})).toHaveCount(33)
  await page.getByLabel('Cari nama atau jabatan').fill('lina')
  await expect(page.locator('article:visible')).toHaveCount(1)
  await page.getByLabel('Cari nama atau jabatan').fill('')
  await page.getByRole('button',{name:'Semua'}).click()
  const workers=Object.entries(accounts).filter(([key])=>key.startsWith('extra')).map(([,u])=>u)
  for (const u of workers) expect((await u.db.rpc('register_device',{device:u.device})).error).toBeNull()
  const {data:credential}=await admin.db.rpc('configure_qr',{site,lat:-6.2,lng:106.8,radius:80,seconds:120,rotate:true})
  const {data}=await admin.db.functions.invoke('issue-qr',{body:{credential}})
  const receipts=[]
  for (const u of workers) {
    const sessionId=slots.get(u.id)
    const response=await u.db.functions.invoke('check-in',{body:{sessionId,deviceId:u.device,qr:data.qr,location}})
    expect(response.data).toMatchObject({sessionId,status:'recorded'})
    receipts.push(response.data)
  }
  expect(new Set(receipts.map(r=>r.id)).size).toBe(30)
  await expect(rows).toHaveCount(30,{timeout:70000})
  await expect(page.getByRole('button',{name:'Sudah absen 30'})).toBeVisible()
  await page.getByRole('button',{name:'Sudah absen 30'}).click()
  await expect(page.locator('article:visible')).toHaveCount(30)
  await page.getByRole('button',{name:'Terlambat 30'}).click()
  await expect(page.locator('article:visible')).toHaveCount(30)
  await expect(page.locator('article:visible').getByText('Terlambat',{exact:true})).toHaveCount(30)
  const visible=await rows.evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().height>0).map(n=>n.getAttribute('data-receipt')))
  const now=Date.now()
  const delays=receipts.map(r=>{
    expect(visible).toContain(r.id)
    return now-Date.parse(r.receivedAt)
  })
  console.log('Batas atas jeda server ke tampilan dalam ms',JSON.stringify(delays))
  expect(delays.filter(d=>d>=0&&d<=300000).length).toBeGreaterThanOrEqual(29)
  await expect(page.getByText(/30 dari 33 orang hadir/)).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
})

test('Laporan kamera, internet dan layar QR ke Owner tanpa alpa',async({accounts:{captain,owner,admin,moving,other,worker},page})=>{
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/profil/kehadiran')
  await page.getByLabel('Tanggal kerja').fill(day,{timeout:8000})
  for (const [name,kind] of [['Lina','camera'],['Rudi','internet'],['Rio','qr']]) {
    const row=page.locator('article').filter({has:page.getByText(name,{exact:true})})
    await row.locator('summary').first().click()
    await row.getByLabel('Gangguan').selectOption(kind)
    await row.getByLabel('Tanggal masuk').fill(localDay(new Date(),zone))
    await row.getByLabel('Jam masuk').fill(clock(new Date().toISOString(),zone))
    await row.getByLabel('Alasan').fill('Alat mati')
    await row.getByText('Tambah bukti').click()
    await row.getByLabel('Bukti').fill('Saksi Ayu')
    await row.getByRole('button',{name:'Kirim ke Manager'}).click()
    await expect(page.getByText(name+' · Absen manual terkirim')).toBeVisible()
    await expect(row.getByText('Menunggu persetujuan')).toBeVisible()
  }
  await expect(page.getByText(/alpa/i)).toHaveCount(0)
  await page.getByRole('button',{name:'Perlu diperiksa · 3'}).click()
  await expect(page.locator('article:visible')).toHaveCount(3)
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/profil/kehadiran')
  await page.getByLabel('Tanggal kerja').fill(day)
  const row=page.locator('article').filter({has:page.getByText('Lina',{exact:true})})
  await row.locator('summary').first().click()
  await row.getByLabel('Alasan keputusan').fill('Kehadiran disaksikan')
  await row.getByRole('button',{name:'Sahkan jam masuk'}).click()
  await expect(row.getByText('Terlambat',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:/Sudah absen [1-9]/})).toBeVisible()
  await expect(row.getByText(/Jam disahkan/)).toBeVisible()
  // An approval does not clear a later rejection.
  const {data:credential}=await admin.db.rpc('configure_qr',{site,lat:-6.2,lng:106.8,radius:80,seconds:120,rotate:true})
  const slot=slots.get(worker.id)
  let token=''
  for(let i=0;i<2;i++) {
    token=(await admin.db.functions.invoke('issue-qr',{body:{credential}})).data.qr
    const {data}=await worker.db.rpc('check_in',{slot,token,device:worker.device,lat:0,lng:106.8,accuracy:8})
    expect(data.error).toBe('outside_radius')
  }
  const result=await worker.db.rpc('check_in',{slot,token,device:worker.device,lat:-6.2,lng:106.8,accuracy:8})
  expect(result.data.error).toBe('location_rejected')
  await page.getByRole('button',{name:'Perbarui'}).click()
  await expect.soft(page.getByRole('alert')).toContainText('Lina')
  await expect.soft(row.getByText('Perlu diperiksa',{exact:true})).toBeVisible()

  // Retire both an incident-only session and a session with a receipt.
  expect((await other.db.rpc('register_device',{device:other.device})).error).toBeNull()
  const proof=await other.db.rpc('check_in',{slot:slots.get(other.id),token,device:other.device,lat:-6.2,lng:106.8,accuracy:8})
  expect(proof.data.status).toBe('recorded')
  const first_day=monday(day)
  const schedule=await captain.db.rpc('team_schedule',{site,first_day})
  const entries=[moving,other].map(({id:person})=>({person,day,kind:'off',reason:'Perubahan jadwal',sessions:[],
    expected:schedule.data.days.find((d:{person:string})=>d.person===person).id}))
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const revised=await admin.db.rpc('team_schedule',{site,first_day})
  const drafts=revised.data.days.filter((d:{status:string})=>d.status==='draft').map((d:{id:string})=>d.id)
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  await page.getByRole('button',{name:'Perbarui'}).click()
  await expect(page.getByText(/dari 31 orang hadir/)).toBeVisible()
  await expect(page.getByRole('button',{name:'Libur 2'})).toBeVisible()
  const history=page.getByRole('region',{name:'Bukti sesi yang diganti'})
  await expect(history.locator('[data-receipt="'+proof.data.id+'"]')).toBeVisible()
  const previous=history.locator('article').filter({hasText:'Rio'})
  await previous.locator('summary').first().click()
  await previous.getByLabel('Alasan keputusan').fill('Sudah dikonfirmasi')
  await expect(previous.getByRole('button',{name:'Sahkan jam masuk'})).toBeDisabled()
  await previous.getByRole('button',{name:'Tolak catatan'}).click()
  await expect(previous.getByText('Ditolak',{exact:true})).toBeVisible()
})
