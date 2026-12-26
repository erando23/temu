import { test, expect, login } from './fixtures/accounts'

test.use({suite:'approval-flow',viewport:{width:360,height:740}})

test('draf tersembunyi sampai ACC, lalu karyawan bisa membuka pemindai dari beranda',async({page,accounts,browser,baseURL})=>{
  test.setTimeout(60000)
  const {captain,worker,admin,other}=accounts
  const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const day='2025-06-02'
  const sessions=[{start:'07:00',end:'15:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const entries=[
    {person:worker.id,day,kind:'regular',choice:'regular',sessions,reason:'Perbaikan jam'},
    {person:other.id,day,kind:'off',choice:'off',sessions:[]}
  ]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  await page.clock.install({time:new Date(day+'T07:15:00+07:00')})
  await page.goto('/hari-ini')
  await expect(page.getByRole('heading',{name:'Jadwal belum terbit'})).toBeVisible()
  const manager=await browser.newPage({baseURL,viewport:{width:320,height:720},storageState:{cookies:[],origins:[]}})
  try {
    await manager.goto('/')
    await login(manager,admin.phone)
    const link=manager.getByRole('link',{name:/Setujui jadwal/})
    await expect(link).toContainText('2 jadwal')
    await link.click()
    await expect(manager.getByLabel('Tanggal dalam pekan')).toHaveValue(day)
    await manager.getByRole('button',{name:/Setujui jadwal sepekan.*2/}).click()
    await manager.getByRole('button',{name:/Setujui dan terbitkan.*2/}).click()
    await expect(manager.getByRole('status')).toContainText('2 draf')
  } finally {await manager.close()}
  await page.clock.fastForward(61000)
  await expect(page.getByRole('heading',{name:'07.00–15.00'})).toBeVisible()
  await expect(page.getByRole('button',{name:'Pindai QR untuk absen'})).toBeEnabled()
  const {data}=await other.db.rpc('my_schedule',{first_day:day})
  expect(data.days[0].kind).toBe('off')
})
