import {publishRest} from './fixtures/coverage'
import {test,expect} from './fixtures/accounts'
test.use({suite:'health',viewport:{width:320,height:740}})

test('Owner memeriksa hari kerja dan simulasi tanpa menyimpan nominal',async({page,accounts:{worker,owner,admin,captain}})=>{
  test.setTimeout(60000)
  const site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const day='2025-11-03'
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const entries=[{person:worker.id,day,kind:'regular',reason:'Uji kesehatan',sessions}]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day:day})
  expect((await admin.db.rpc('publish_schedule',{site,first_day:day,drafts:[data.days[0].id]})).error).toBeNull()
  const slot=data.days[0].sessions[0].id
  const report=await captain.db.rpc('report_incident',{site,slot,kind:'camera',local_time:day+'T08:00',reason:'Kamera',evidence:'Saksi'})
  expect(report.error).toBeNull()
  expect((await admin.db.rpc('decide_incident',{ref:report.data,accept:true,note:'Disaksikan'})).error).toBeNull()
  await publishRest(captain.db,admin.db,site,worker.id)
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/')
  await page.getByRole('link',{name:'Hari kerja dan bonus kesehatan'}).click()
  await page.getByLabel('Periode').fill('2025-11')
  const people=page.getByRole('combobox',{name:'Karyawan'})
  await people.selectOption(worker.id)
  await expect(page.getByText('100%',{exact:true})).toBeVisible()
  await expect(page.getByText('Periksa nominal bonus kesehatan')).toBeVisible()
  await page.getByLabel('Bonus kesehatan per orang').fill('150000')
  await expect(page.getByText('Rp 150.000 · Memenuhi syarat')).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await people.selectOption(admin.id)
  await expect(page.getByText('Belum ada hari kerja terjadwal')).toBeVisible()
  await expect(page.getByLabel('Bonus kesehatan per orang')).toHaveValue('')
  await expect(page.getByText(/Rp\s150\.000/)).toHaveCount(0)
  await page.getByLabel('Bonus kesehatan per orang').fill('75000')
  await page.route('**/rest/v1/rpc/work_days',route=>route.fulfill({
    status:403,json:{code:'42501',message:'Access revoked'}
  }))
  await expect(page.getByText(/Data tidak tersedia/)).toBeVisible({timeout:35000})
  await expect(page.getByLabel('Bonus kesehatan per orang')).toHaveCount(0)
})

test('Manager tidak bisa membuka pratinjau atau meminta data langsung',async({page,accounts:{admin}})=>{
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await admin.db.auth.getSession()).data.session))
  await page.goto('/profil/bonus-kesehatan')
  await expect(page.getByRole('heading',{name:'Akses dibatasi'})).toBeVisible()
  expect((await admin.db.rpc('work_days',{month_start:'2025-11-01',person_id:admin.id})).error?.code).toBe('42501')
})
