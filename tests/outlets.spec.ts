import { test, expect, login } from './fixtures/accounts'

test.use({suite:'outlets',saved:false,viewport:{width:320,height:720}})

test('Owner menukar Pagi dan Malam lewat editor untuk dua karyawan',async({page,accounts:{owner,worker,other}})=>{
  test.setTimeout(60000)
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const first_day='2032-08-23'
  for(const [choice,start,end] of [['regular','08:00','15:00'],['night','16:30','24:00']])
    expect((await owner.db.rpc('set_shift_hours',{site,job:'Kasir',choice,slots:[{start,end}]})).error).toBeNull()
  await page.goto('/jadwal/tim?outlet='+site+'&tanggal='+first_day)
  await login(page,owner.phone)
  const lina=page.getByRole('button',{name:/Lina 23 Agu/}),rudi=page.getByRole('button',{name:/Rudi 23 Agu/})
  const themes=async()=>Promise.all([worker,other].map(async user=>
    (await user.db.rpc('my_schedule',{first_day})).data.days[0].sessions[0].theme))
  for(const swap of [false,true]){
    for(const [cell,choice] of [[lina,swap?/Malam.*16.30/:/Pagi.*08.00/],[rudi,swap?/Pagi.*08.00/:/Malam.*16.30/]] as const){
      await cell.click()
      await page.getByRole('dialog').getByRole('button',{name:choice}).click()
    }
    await page.getByRole('button',{name:/Simpan draf/}).click()
    await expect(lina).toHaveAccessibleName(/Draf/)
    if(swap)expect(await themes()).toEqual(['Rimbun','Senja'])
    await page.getByRole('button',{name:/Setujui dan terbitkan jadwal sepekan/}).click()
    await expect(lina).toHaveAccessibleName(/Terbit/)
    await expect(rudi).toHaveAccessibleName(/Terbit/)
    expect(await themes()).toEqual(swap?['Senja','Rimbun']:['Rimbun','Senja'])
  }
})

test('Owner membuka outlet baru dengan jam shift kosong di HP',async({page,accounts:{owner}})=>{
  await page.goto('/jadwal/jam')
  await login(page,owner.phone)
  await page.getByRole('button',{name:'Tambah outlet'}).click()
  const form=page.getByRole('dialog')
  await form.getByLabel('Nama outlet').fill('Zaitun')
  await form.getByLabel('Zona waktu').selectOption('Asia/Makassar')
  await form.getByLabel('Buka',{exact:true}).fill('0700')
  await form.getByLabel('Tutup',{exact:true}).fill('2400')
  await form.getByRole('button',{name:'Simpan outlet'}).click()
  await expect(page.getByText(/07.00–24.00 · WITA/)).toBeVisible()
  await expect(page.getByRole('button',{name:/Pagi.*Belum diatur/})).toBeVisible()
  await expect(page.getByRole('button',{name:/Malam.*Belum diatur/})).toBeVisible()
  await page.getByRole('link',{name:'Jadwal tim'}).click()
  await expect(page.getByText('Belum ada anggota tim pekan ini.')).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
})

test('Owner memakai jam jabatan untuk revisi satu tanggal tanpa mengubah pekan berikutnya',async({page,accounts:{owner,worker}})=>{
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const first_day='2032-08-02'
  for(const [job,start] of [['','07:00'],['Kasir','07:45']]){
    expect((await owner.db.rpc('set_shift_hours',{site,job,choice:'regular',slots:[{start,end:'15:00'}]})).error).toBeNull()
  }
  await page.setViewportSize({width:360,height:740})
  await page.goto('/jadwal/tim?outlet='+site+'&tanggal='+first_day)
  await login(page,owner.phone)
  const monday=page.getByRole('button',{name:/Lina 2 Agu/})
  await monday.click()
  await page.getByRole('button',{name:/Pagi.*07.45/}).click()
  await page.getByRole('button',{name:/Simpan draf/}).click()
  await page.getByRole('button',{name:/Setujui dan terbitkan jadwal sepekan/}).click()
  await expect(monday).toHaveAccessibleName(/Terbit/)
  await expect(page.locator('.week-key')).toContainText('Terbit 1')
  await monday.click()
  await expect(page.getByRole('dialog')).toContainText('07.45–15.00')
  await page.getByRole('button',{name:'Libur',exact:true}).click()
  await page.getByRole('button',{name:/Simpan draf/}).click()
  await expect(monday).toHaveAccessibleName(/libur.*Draf/i)
  await expect(page.getByRole('button',{name:/Lina.*Atur/})).toHaveCount(6)
  expect((await worker.db.rpc('my_schedule',{first_day})).data.days[0].kind).toBe('regular')
  await page.getByRole('button',{name:'Pekan berikutnya'}).click()
  await expect(page.getByRole('button',{name:/Lina.*Atur/})).toHaveCount(7)
})

test('Captain dengan izin lihat dapat membaca jam tanpa mengedit',async({page,accounts:{owner,captain,worker}})=>{
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const first_day='2032-08-16'
  const entries=[{person:worker.id,day:first_day,kind:'regular',sessions:[{start:'07:45',end:'15:00',theme:'Rimbun'}]}]
  expect((await owner.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const current=(await owner.db.rpc('outlet_access')).data.find((r:{site:string,person:string})=>r.site===site&&r.person===captain.id)
  const args={person:captain.id,site,expected:current.rights,rights:{...current.rights,planning:false}}
  expect((await owner.db.rpc('set_outlet_access',args)).error).toBeNull()
  await page.goto('/jadwal/tim?outlet='+site+'&tanggal='+first_day)
  await login(page,captain.phone)
  await page.getByRole('button',{name:/Lina 16 Agu/}).click()
  await expect(page.getByRole('dialog')).toContainText('07.45–15.00')
  await expect(page.getByRole('group',{name:'Pilih shift'})).toHaveCount(0)
  await expect(page.getByRole('button',{name:/Terbitkan|Batalkan/})).toHaveCount(0)
})
