import { test, expect, login } from './fixtures/accounts'

test.use({suite:'monthly',saved:false,extraWorkers:1,viewport:{width:360,height:780}})
test('Manager menerbitkan Split pribadi dan mengatur libur Purchasing',async({page,accounts:{admin,extra0}})=>{
  await page.goto('/jadwal/bulanan')
  await login(page,admin.phone)
  await page.getByLabel('Bulan',{exact:true}).fill('2032-02')
  await expect(page.getByLabel('Mulai sesi 2')).toBeVisible()
  const save=page.getByRole('button',{name:'Terbitkan jadwal bulanan'})
  await page.getByRole('button',{name:'2032-02-29'}).click()
  await save.click()
  await expect(page.getByRole('status')).toContainText('Sari')
  await page.getByRole('combobox',{name:'Akun'}).selectOption(extra0.id)
  await expect(page.getByLabel('Mulai sesi 2')).toHaveCount(0)
  await page.getByRole('button',{name:'2032-02-20'}).click()
  await save.click()
  await expect(page.getByRole('status')).toContainText('Staf 0')
  await expect(page.getByRole('button',{name:'2032-02-20'})).toHaveAttribute('aria-pressed','true')
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(360)
  const week=await extra0.db.rpc('my_schedule',{first_day:'2032-02-16'})
  expect(week.data.days).toContainEqual(expect.objectContaining({kind:'off'}))
  expect((await extra0.db.rpc('manager_home')).error?.code).toBe('42501')
})

test('Purchasing hanya membuka absensi pribadi',async({page,accounts:{extra0}})=>{
  expect((await extra0.db.rpc('register_device',{device:extra0.device})).error).toBeNull()
  await page.addInitScript(({session,device})=>{
    localStorage.setItem('temu.session',session)
    localStorage.setItem('temu.browser',device)
  },{session:JSON.stringify((await extra0.db.auth.getSession()).data.session),device:extra0.device})
  await page.goto('/')
  await expect(page.getByText('Absen di outlet mana saja')).toBeVisible()
  for(const path of ['/jadwal/bulanan','/jadwal/tim','/profil/kehadiran','/profil/tim/akses']){
    await page.goto(path)
    await expect(page.getByRole('heading',{name:'Akses dibatasi'})).toBeVisible()
  }
})
