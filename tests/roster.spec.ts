import { test, expect, login } from './fixtures/accounts'

test.use({suite:'roster'})

test('tema tetap dari profil tidak menghapus formulir',async ({page})=>{
  await page.goto('/profil')
  await page.getByText('Ajukan perubahan profil').click()
  await page.getByLabel('Alamat').fill('Jalan Melati 7')
  await page.getByLabel('Tema aplikasi').selectOption('Senja')
  await expect(page.getByLabel('Alamat')).toHaveValue('Jalan Melati 7')
  await page.reload()
  await expect(page.getByLabel('Tema aplikasi')).toHaveValue('Senja')
  await page.getByRole('link',{name:'Beranda'}).click()
  await expect(page.getByText('Senja')).toBeVisible()
})

test('karyawan meminta kepastian pada Captain dan tidak dapat membuka jadwal tim',async ({page})=>{
  await page.goto('/jadwal')
  await expect(page.getByRole('status')).toContainText(/Jadwal belum terbit/)
  await page.getByRole('button',{name:'Hubungi Captain'}).click()
  await expect(page.getByText(/Permintaan terkirim/)).toBeVisible()
  await page.goto('/jadwal/tim')
  await expect(page.getByRole('heading',{name:'Akses dibatasi'})).toBeVisible()
})

test.describe('pengelola',()=>{
  test.use({saved:false})
  test('Admin mengatur jam jabatan dalam format 24 jam dan meninjau antrean',async({page,accounts})=>{
    await page.setViewportSize({width:360,height:780})
    await page.goto('/')
    await login(page,accounts.admin.phone)
    await page.getByRole('link',{name:'Jam shift',exact:true}).click({timeout:9000})
    await page.getByLabel('Berlaku untuk').selectOption({label:'Kasir'})
    await page.getByLabel('Jenis shift').selectOption('night')
    await page.getByLabel('Mulai sesi 1').fill('16.30')
    await page.getByLabel('Selesai sesi 1').fill('24.00')
    await page.getByRole('button',{name:'Simpan jam'}).click()
    await expect(page.getByRole('status')).toContainText('tersimpan')
    await page.reload()
    await page.getByLabel('Berlaku untuk').selectOption({label:'Kasir'})
    await expect(page.getByText('16.30–24.00').first()).toBeVisible()
    await page.getByRole('link',{name:'Persetujuan jadwal'}).click()
    await expect(page.getByRole('heading',{name:'Persetujuan jadwal'})).toBeVisible()
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(360)
  })
  test('Owner menerbitkan pengajuan Captain dari antrean dan melihat keputusan',async({accounts,page})=>{
    const {owner,captain}=accounts
    const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    const entries=[{person:captain.id,day:'2032-07-01',kind:'off',sessions:[],reason:'Jadwal pribadi Ayu'}]
    expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
    await page.goto('/jadwal/persetujuan')
    await login(page,owner.phone)
    const card=page.getByRole('article').filter({hasText:'Jadwal pribadi Ayu'})
    await card.getByRole('button',{name:'Setujui dan terbitkan'}).click()
    await expect(page.getByRole('status')).toContainText('disetujui')
    await page.getByRole('button',{name:'Selesai'}).click({timeout:5000})
    await expect(card).toContainText('Disetujui')
  })
  test('atur satu hari dari HP dan terbitkan untuk karyawan',async ({page,accounts})=>{
    const admin=accounts.admin.db
    const site=(await admin.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    expect((await admin.rpc('set_shift_hours',{site,job:'Kasir',choice:'night',slots:[{start:'16:30',end:'24:00'}]})).error).toBeNull()
    await page.setViewportSize({width:360,height:700})
    await page.goto('/jadwal/tim')
    await login(page,accounts.captain.phone)
    await page.getByLabel('Tanggal dalam pekan').fill('2031-03-03')
    const board=page.getByRole('region',{name:'Jadwal per orang'})
    await board.getByRole('button',{name:/5 Maret/}).click()
    await board.getByRole('button',{name:/Lina/}).click()
    await expect(page.getByRole('button',{name:/^Split/})).toHaveCount(0)
    await expect(page.getByLabel('Mulai sesi 1')).toHaveCount(0)
    await page.getByRole('button',{name:/Malam.*16.30–24.00/}).click()
    page.once('dialog',d=>d.dismiss())
    await page.getByRole('button',{name:'Pekan berikutnya'}).click()
    await expect(page.getByLabel('Tanggal dalam pekan')).toHaveValue('2031-03-03')
    await expect(page.getByRole('button',{name:/Malam.*16.30/})).toHaveAttribute('aria-pressed','true')
    await page.getByRole('button',{name:'Simpan draf'}).click()
    await expect(board.getByRole('button',{name:/Lina/})).toContainText('Draf')
    await page.getByRole('button',{name:/Terbitkan pekan/}).click()
    await expect(board.getByRole('button',{name:/Lina/})).toContainText('Terbit')
    const {data}=await accounts.worker.db.rpc('my_schedule',{first_day:'2031-03-03'})
    expect(data.days.map((d:{day:string})=>d.day)).toEqual(['2031-03-05'])
    expect(data.days[0].sessions[0].theme).toBe('Senja')
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(360)
  })
  test('galat draf terlihat di HP',async ({page,accounts})=>{
    await page.setViewportSize({width:360,height:700})
    await page.goto('/jadwal/tim')
    await login(page,accounts.captain.phone)
    await page.getByLabel('Tanggal dalam pekan').fill('2031-04-07')
    await page.getByRole('region',{name:'Jadwal per orang'}).getByRole('button',{name:/Lina/}).click()
    await page.getByRole('button',{name:'Libur',exact:true}).click()
    const db=accounts.admin.db
    const site=(await db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    expect((await db.rpc('save_schedule',{site,entries:[{person:accounts.worker.id,day:'2031-04-07',kind:'off',sessions:[]}]})).error).toBeNull()
    await page.getByRole('button',{name:'Simpan draf'}).click()
    await expect(page.getByRole('alert')).toBeFocused()
    await expect(page.getByRole('alert')).toBeInViewport()
  })
  test('Captain menyusun Split, Admin menyetujui, salinan perlu persetujuan lagi di HP',async ({page,accounts})=>{
    test.setTimeout(60000)
    const manager=accounts.admin.db
    const outlet=(await manager.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    expect((await manager.rpc('set_split_permission',{site:outlet,person:accounts.captain.id,enabled:true})).error).toBeNull()
    expect((await manager.rpc('set_shift_hours',{site:outlet,job:'',choice:'split',slots:[{start:'08:00',end:'12:00'},{start:'16:30',end:'20:00'}]})).error).toBeNull()
    await page.setViewportSize({width:320,height:760})
    await page.goto('/')
    await login(page,accounts.captain.phone)
    await page.getByRole('link',{name:'Kelola tim'}).click()
    await expect(page.getByRole('navigation').getByRole('link')).toHaveText(['Jadwal tim','Kehadiran tim','Karyawan'])
    await page.getByRole('button',{name:'Pekan berikutnya'}).click()
    await page.getByRole('region',{name:'Jadwal per orang'}).getByRole('button',{name:/Ayu/}).click()
    await page.getByRole('button',{name:/Split.*16.30/}).click()
    await expect(page.getByLabel('Mulai sesi 2')).toHaveCount(0)
    await page.getByRole('button',{name:'Ajukan jadwal'}).click()
    await expect(page.getByRole('status')).toContainText('tersimpan')
    await expect(page.getByText(/16.30/).first()).toBeVisible()
    await expect(page.getByRole('button',{name:/Terbitkan pekan/})).toHaveCount(0)
    const first_day=await page.getByLabel('Tanggal dalam pekan').inputValue()
    const {admin}=accounts
    const site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    const {data}=await admin.db.rpc('team_schedule',{site,first_day})
    expect(data.days[0].review).toBe(true)
    expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts:[data.days[0].id]})).error).toBeNull()
    await page.getByRole('button',{name:'Muat ulang'}).click()
    await page.getByRole('button',{name:'Salin ke pekan depan'}).click()
    await expect(page.getByRole('status')).toContainText('disalin')
    await page.getByRole('button',{name:'Pekan berikutnya'}).click()
    await expect(page.getByText(/16.30/).first()).toBeVisible()
    await expect(page.getByRole('button',{name:/Terbitkan pekan/})).toHaveCount(0)
    await expect(page.getByText(/Perlu persetujuan · v/)).toBeVisible()
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
    await expect(page.getByLabel(/Menit sebelum/)).toHaveCount(0)
  })
})

test('tema otomatis mengikuti sesi terbit ketika memilih tanggal lain dan formulir tetap utuh',async ({page,accounts})=>{
  const {captain,owner}=accounts
  const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  expect((await owner.db.rpc('set_split_permission',{site,person:captain.id,enabled:true})).error).toBeNull()
  const first_day='2025-12-29'
  const entries=[
    {person:captain.id,day:'2025-12-31',kind:'split',reason:'Uji',sessions:[
      {start:'08:00',end:'12:00',theme:'Rimbun'},{start:'16:00',end:'20:00',theme:'Senja'},
    ]},
    {person:captain.id,day:'2026-01-01',kind:'off',reason:'Libur',sessions:[]},
  ]
  expect((await owner.db.rpc('set_shift_hours',{site,job:'',choice:'split',slots:entries[0].sessions})).error).toBeNull()
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await owner.db.rpc('team_schedule',{site,first_day})
  const drafts=data.days.map((d:{id:string})=>d.id)
  expect((await owner.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  await page.addInitScript(session=>localStorage.setItem('temu.session',JSON.stringify(session)),(await captain.db.auth.getSession()).data.session!)
  await page.clock.install({time:new Date('2025-12-31T15:29:05+07:00')})
  await page.goto('/')
  await expect(page.getByText('Rimbun')).toBeVisible()
  await page.getByRole('button',{name:/1 Januari 2026/}).click()
  await expect(page.getByRole('status')).toContainText('Hari libur')
  await expect(page.getByText('Rimbun')).toBeVisible()
  await page.getByRole('link',{name:'Profil'}).click()
  await page.getByText('Ajukan perubahan profil').click()
  await page.getByLabel('Alamat').fill('Jalan Melati 8')
  await page.clock.fastForward(60000)
  await expect(page.locator('.temu')).toHaveAttribute('data-theme','senja')
  await expect(page.getByLabel('Alamat')).toHaveValue('Jalan Melati 8')
  await page.getByRole('link',{name:'Beranda'}).click()
  await expect(page.getByRole('heading',{name:/16.00–20.00/})).toBeVisible()
})

test.describe('dua pengelola',()=>{
  test.use({saved:false})
  test('Admin tidak dapat menyetujui revisi Captain',async ({page,accounts:{captain,admin}})=>{
    const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    const day='2025-04-07'
    const entries=[{person:captain.id,day,kind:'off',sessions:[],reason:'Perubahan hari libur'}]
    expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
    await page.goto('/jadwal/tim')
    await login(page,admin.phone)
    await page.getByLabel('Tanggal dalam pekan').fill(day)
    await expect(page.getByText('Perubahan hari libur')).toBeVisible()
    await expect(page.getByRole('button',{name:'Setujui dan terbitkan'})).toHaveCount(0)
  })
  test('muat ulang mengambil jam draf terbaru saat pengelola lain memperbarui jadwal',async ({page,accounts})=>{
    const {worker,captain,admin}=accounts
    const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
    const first_day='2030-12-30'
    const entry={person:worker.id,day:first_day,kind:'regular'}
    const draft=(start:string,expected?:string)=>({...entry,expected,sessions:[{start,end:'16:00',theme:'Rimbun'}]})
    expect((await admin.db.rpc('save_schedule',{site,entries:[draft('07:00')]})).error).toBeNull()
    await page.goto('/jadwal/tim')
    await login(page,admin.phone)
    await page.getByLabel('Tanggal dalam pekan').fill(first_day)
    await page.getByRole('button',{name:'Atur',exact:true}).click()
    await expect(page.getByLabel('Mulai sesi 1')).toHaveValue('07.00')
    await page.getByLabel('Mulai sesi 1').fill('07.30')
    const {data}=await admin.db.rpc('team_schedule',{site,first_day})
    expect((await admin.db.rpc('save_schedule',{site,entries:[draft('09:00',data.days[0].id)]})).error).toBeNull()
    const reload=page.getByRole('button',{name:'Muat ulang'})
    await Promise.all([page.waitForEvent('dialog').then(d=>d.dismiss()),reload.click()])
    await expect(page.getByLabel('Mulai sesi 1')).toHaveValue('07.30')
    await expect(page.getByText(/09.00–16.00/)).toHaveCount(0)
    await Promise.all([page.waitForEvent('dialog').then(d=>d.accept()),reload.click()])
    await expect(page.getByText(/09.00–16.00/)).toBeVisible()
    await expect(page.getByLabel('Mulai sesi 1')).toHaveValue('09.00')
  })
})
