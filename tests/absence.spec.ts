import { test, expect } from './fixtures/accounts'
import { monday, offset } from '../src/features/schedule/pattern'
import { localDay } from '../src/features/schedule/session'

test.use({suite:'absence',viewport:{width:320,height:740}})
test('Sanggahan dari Jadwal saya sampai ke Captain tanpa mengesahkan jam',async({page,accounts})=>{
  const {worker,admin,captain}=accounts
  const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const day=offset(localDay(new Date(),'Asia/Jakarta'),-2)
  const first_day=monday(day)
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const entries=[{person:worker.id,day,kind:'regular',reason:'Uji sanggahan',sessions}]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts:[data.days[0].id]})).error).toBeNull()
  await page.goto('/jadwal?tanggal='+day)
  await expect(page.locator('.calendar > :last-child')).toContainText('Riwayat hadir dan bukti masuk')
  await page.getByRole('link',{name:/Tidak absen/}).click()
  await page.getByText('Ajukan sanggahan kepada Captain').click()
  await page.getByLabel('Jenis sanggahan').selectOption('forgot')
  await page.getByLabel('Alasan sanggahan').fill('Masuk jam delapan')
  await page.getByRole('button',{name:'Kirim ke Captain'}).click()
  await expect(page.getByText('Sanggahan dikirim ke Captain')).toBeVisible()
  await expect(page.getByText('Tidak absen',{exact:true})).toBeVisible()
  await page.evaluate(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/')
  await expect(page.getByText('Belum lengkap')).toBeVisible()
  await page.getByRole('link',{name:/Sanggahan kehadiran/}).click()
  await expect(page.getByText(/Masuk jam delapan/)).toBeVisible()
  await expect(page.getByText('Lupa absen',{exact:true})).toBeVisible()
  await expect(page.getByText('Usulkan koreksi jam masuk')).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await page.evaluate(s=>localStorage.setItem('temu.session',s),JSON.stringify((await admin.db.auth.getSession()).data.session))

  await page.goto('/profil/rekonsiliasi?outlet='+site+'&tanggal='+day)
  await page.getByRole('button',{name:/Lina .*Tidak absen/}).click()
  await page.getByLabel('Alasan keputusan').fill('Sanggahan diperiksa, tidak ada bukti')
  await page.getByRole('button',{name:'Tetapkan Alfa'}).click()
  await expect(page.getByRole('button',{name:/Lina .*Alfa/})).toBeVisible()
})

test('Hanya satu pemeriksa dapat menetapkan Alfa untuk versi yang sama',async({accounts:{admin,owner,captain,worker}})=>{
  const site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const day='2025-08-04'
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  expect((await captain.db.rpc('save_schedule',{site,entries:[{person:worker.id,day,kind:'regular',reason:'Uji Alfa',sessions}]})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day:day})
  expect((await admin.db.rpc('publish_schedule',{site,first_day:day,drafts:[data.days[0].id]})).error).toBeNull()
  const month=await admin.db.rpc('attendance_month',{site,month_start:'2025-08-01'})
  const {dayId:target,revision}=month.data.sessions[0].resolution
  const decisions=await Promise.all([admin,owner].map(actor=>actor.db.rpc('finalize_attendance',{site,target,revision,reason:'Diperiksa'})))
  expect(decisions.filter(d=>!d.error)).toHaveLength(1)
  expect(decisions.find(d=>d.error)?.error?.code).toBe('55000')
})

test('Captain memilih Lupa absen dan sesi ketiga tepat waktu masuk filter terlambat',async({page,accounts})=>{
  const {worker,admin,captain,owner}=accounts
  const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const first_day='2025-09-08'
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const entries=[0,1,2].map(i=>({person:worker.id,day:offset(first_day,i),kind:'regular',reason:'Uji lupa',sessions}))
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts:data.days.map((d:{id:string})=>d.id)})).error).toBeNull()
  for(const entry of entries.slice(0,2)){
    const slot=data.days.find((d:{day:string})=>d.day===entry.day).sessions[0].id
    const report=await captain.db.rpc('report_incident',{site,slot,kind:'forgot',local_time:entry.day+'T08:00',reason:'Lupa',evidence:''})
    expect(report.error).toBeNull()
    expect((await owner.db.rpc('decide_incident',{ref:report.data,accept:true,note:'Disaksikan'})).error).toBeNull()
  }
  const day=entries[2].day
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.goto('/profil/kehadiran?tanggal='+day)
  await page.locator('article summary').first().click()
  await page.getByLabel('Gangguan atau lupa absen').selectOption('forgot')
  await expect(page.getByText(/Mulai kejadian ketiga/)).toBeVisible()
  await page.getByLabel('Jam masuk').fill('08.00')
  await page.getByLabel('Alasan').fill('Lupa')
  await page.getByRole('button',{name:'Kirim ke Manager'}).click()
  await expect(page.getByText('Menunggu persetujuan')).toBeVisible()
  const board=await owner.db.rpc('team_status',{site,work_day:day})
  const decisions=await Promise.all([admin,owner].map(actor=>actor.db.rpc('decide_incident',{
    ref:board.data.rows[0].incident.id,accept:true,note:'Disaksikan'
  })))
  expect(decisions.filter(d=>!d.error)).toHaveLength(1)
  expect(decisions.find(d=>d.error)?.error?.code).toBe('42501')
  await page.reload()
  await page.getByRole('button',{name:'Terlambat 1'}).click()
  await page.locator('article summary').first().click()
  await expect(page.getByText('Lupa absen ke-3 bulan ini · Dihitung terlambat')).toBeVisible()
  await expect(page.locator('article summary').first()).toContainText('08.00')
})
