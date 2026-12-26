import { test, expect } from './fixtures/accounts'

test.use({suite:'recap',viewport:{width:320,height:740}})

const start='2032-03-29'
let site:string
test.beforeAll(async({accounts:{admin,worker}})=>{
  site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const scheduled=['2032-03-31','2032-04-01']
  const entries=scheduled.map(day=>({person:worker.id,day,kind:'regular',sessions:[{start:'08:00',end:'12:00',theme:'Rimbun'}]}))
  expect((await admin.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const result=await admin.db.rpc('team_schedule',{site,first_day:start})
  const ids=result.data.days.map((d:{id:string})=>d.id)
  expect((await admin.db.rpc('publish_schedule',{site,first_day:start,drafts:ids})).error).toBeNull()
})

for(const role of ['admin','owner'] as const) test(role+' memeriksa rekap mingguan lintas bulan dan rincian bulanan per outlet',async({accounts,page})=>{
  const account=accounts[role]
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await account.db.auth.getSession()).data.session))
  await page.goto('/profil/rekonsiliasi?outlet='+site+'&tanggal='+start)
  await expect(page.getByRole('heading',{name:'Rekap absensi'})).toBeVisible()
  const recap=page.getByRole('region',{name:'Rekap per karyawan'})
  await expect(recap.getByRole('button',{name:/Lina 31 Mar.*Belum dimulai/})).toBeVisible()
  await expect(recap.getByRole('button',{name:/Lina 1 Apr.*Belum dimulai/})).toBeVisible()
  await expect(recap.getByText('Toni',{exact:true})).toBeVisible()
  await page.getByPlaceholder('Cari karyawan').fill('Lina')
  await expect(recap.getByText('Toni',{exact:true})).toHaveCount(0)
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await page.getByRole('button',{name:'Bulanan'}).click()
  await page.getByLabel('Bulan kerja').fill('2032-04')
  await recap.getByRole('button',{name:/Rincian Lina/}).click()
  await expect(recap.getByRole('button',{name:/Lina 31 Mar/})).toHaveCount(0)
  await expect(recap.getByRole('button',{name:/Lina 1 Apr/})).toBeInViewport()
  await recap.getByRole('button',{name:/Lina 1 Apr/}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('08.00–12.00')
  await dialog.getByRole('button',{name:'Tutup'}).click()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await page.getByRole('combobox',{name:'Outlet'}).selectOption({label:'Mawar'})
  await expect(page.getByText('Belum ada karyawan pada periode ini.')).toBeVisible()
  await expect(page.getByText('Lina',{exact:true})).toHaveCount(0)
})

test('Owner memeriksa usulan Captain dan total hari hadir berubah setelah disahkan',async({accounts:{admin,captain,worker,owner},page})=>{
  const first_day='2025-05-12',day='2025-05-13'
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const entries=[{person:worker.id,day,kind:'regular',sessions,reason:'Jadwal pengganti'}]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  const draft=data.days[0]
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts:[draft.id]})).error).toBeNull()
  expect((await captain.db.rpc('propose_time',{site,slot:draft.sessions[0].id,local_time:day+'T08:05',reason:'Konfirmasi Captain'})).error).toBeNull()
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/profil/rekonsiliasi?outlet='+site+'&tanggal='+day)
  const recap=page.getByRole('region',{name:'Rekap per karyawan'})
  await recap.getByRole('button',{name:/Periksa/}).first().click()
  await expect(recap.getByText('1 karyawan')).toBeVisible()
  await recap.getByRole('button',{name:/Lina 13 Mei.*Perlu diperiksa/}).click()
  await page.getByLabel('Alasan keputusan').fill('Bukti sudah diperiksa')
  await page.getByRole('button',{name:'Sahkan usulan'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(recap.getByRole('button',{name:/Lina 13 Mei.*Terlambat.*08.05/})).toBeVisible()
  await page.getByRole('button',{name:'Bulanan'}).click()
  await expect(recap.getByRole('button',{name:/Rincian Lina.*Hadir 1, Terlambat 1, Belum absen 0, Periksa 0/})).toBeVisible()
})
