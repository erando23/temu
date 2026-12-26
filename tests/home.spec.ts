import { test, expect, login } from './fixtures/accounts'

test.use({suite:'home',saved:false,viewport:{width:320,height:740}})

test('Owner berpindah outlet lalu membuka pekan pengajuan dari beranda',async({page,accounts:{owner,captain}})=>{
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const entries=[{person:captain.id,day:'2032-07-01',kind:'off',sessions:[],reason:'Jadwal pribadi Ayu'}]
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  await page.goto('/')
  await login(page,owner.phone)
  await expect(page.getByRole('link',{name:/Setujui jadwal|Persetujuan akun/})).toContainText('1 jadwal')
  await expect(page.getByRole('link',{name:'Karyawan'})).toHaveCount(0)
  await page.getByRole('button',{name:'Melati',exact:true}).click()
  const picker=page.getByRole('dialog',{name:'Pilih outlet'})
  await picker.getByRole('button',{name:/Mawar/}).click()
  await expect(page.getByText('1 menunggu di outlet lain')).toBeVisible()
  await expect(page.getByRole('link',{name:/Setujui jadwal|Persetujuan akun/})).toContainText('Tidak ada pengajuan')
  await expect(page.getByRole('link',{name:/Kehadiran tim/})).toContainText('Belum ada sesi')
  await expect(page.getByRole('link',{name:/Terlambat/})).toHaveAttribute('href',/filter=late$/)
  await page.getByText('Kelola outlet',{exact:true}).click()
  await expect(page.getByRole('link',{name:'Rekap absensi'})).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await page.getByRole('link',{name:/Jadwal tim/}).click()
  await expect(page.getByRole('combobox',{name:'Outlet',exact:true}).locator('option:checked')).toHaveText('Mawar')
  await page.getByRole('link',{name:'Beranda'}).click()
  await page.getByRole('button',{name:/Mawar/}).click()
  await picker.getByRole('button',{name:/Melati/}).click()
  await page.getByRole('link',{name:/Setujui jadwal|Persetujuan akun/}).click()
  await expect(page.getByRole('button',{name:/Ayu 1 Jul.*Siap/})).toBeVisible()
})

test('Beranda Manager menampilkan akses penuh dan ringkasan hanya untuk pengelola',async({page,accounts:{admin,owner,worker,captain}})=>{
  for(const actor of [worker,captain]){
    expect((await actor.db.rpc('manager_home')).error?.code).toBe('42501')
  }
  const site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const expected={hours:true,approval:true,attendance:true}
  const rights={hours:false,approval:false,attendance:false}
  expect((await owner.db.rpc('set_outlet_access',{site,person:admin.id,expected,rights})).error).toBeTruthy()
  await page.goto('/')
  await login(page,admin.phone)
  await page.getByText('Kelola outlet',{exact:true}).click()
  await expect(page.getByRole('link',{name:'Karyawan'})).toBeVisible()
  await expect(page.getByRole('link',{name:/Hak akses|Outlet dan jam shift|Aturan absensi/})).toHaveCount(3)
  await expect(page.getByRole('link',{name:/Setujui jadwal|Persetujuan akun/})).toHaveAttribute('href','/jadwal/persetujuan?outlet='+site+'&tanggal='+((await admin.db.rpc('manager_home')).data.sites.find((s:{id:string})=>s.id===site).earliest||new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Jakarta'})))
  await page.getByRole('button',{name:'Melati',exact:true}).click()
  await page.getByRole('dialog').getByRole('button',{name:/Mawar/}).click()
  await page.getByText('Kelola outlet',{exact:true}).click()
  await expect(page.getByRole('link',{name:'Outlet dan jam shift'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Aturan absensi dan QR'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Hak akses'})).toBeVisible()
})

test('Captain hanya melihat outlet sendiri dan tetap bisa membuka jadwal baca saja',async({page,accounts:{owner,captain,worker}})=>{
  const site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const expected={planning:true,split:false}
  expect((await owner.db.rpc('set_outlet_access',{site,person:captain.id,expected,rights:{...expected,planning:false}})).error).toBeNull()
  const home=await captain.db.rpc('captain_home')
  expect(home.error).toBeNull()
  expect(home.data.sites).toHaveLength(1)
  expect(home.data.sites[0]).toMatchObject({id:site,name:'Melati',rights:{planning:false}})
  expect(home.data.sites[0]).not.toHaveProperty('accounts')
  expect(home.data.sites[0]).not.toHaveProperty('pending')
  expect((await worker.db.rpc('captain_home')).error?.code).toBe('42501')
  await page.goto('/')
  await login(page,captain.phone)
  const roster=page.getByRole('link',{name:/Jadwal tim/})
  await expect(roster).toContainText('Hanya lihat')
  await expect(page.getByRole('link',{name:/Kehadiran tim/})).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link')).toHaveText(['Beranda','Jadwal saya','Profil'])
  await expect(page.getByText(/Mawar|Kelola outlet|Hubungi Captain/)).toHaveCount(0)
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await roster.click()
  await expect(page.getByText(/Anda hanya dapat melihat jadwal/)).toBeVisible()
  await page.getByRole('link',{name:'Beranda'}).click()
  await page.getByRole('link',{name:'Jadwal saya'}).click()
  await expect(page.getByRole('region',{name:'Kalender mingguan'})).toBeVisible()
})

test('Beranda Captain menampilkan status sukses ketika seluruh pekan sudah terbit',async({page,accounts:{captain}})=>{
  const {data}=await captain.db.rpc('captain_home')
  data.sites[0]={...data.sites[0],published:49,drafts:0,weekComplete:true}
  await page.route('**/rest/v1/rpc/captain_home',route=>route.fulfill({json:data}))
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await captain.db.auth.getSession()).data.session))
  await page.setViewportSize({width:320,height:740})
  await page.goto('/')
  const done=page.getByText('Jadwal tim pekan ini sudah lengkap',{exact:true})
  await expect(done).toHaveCSS('color','rgb(18, 100, 65)')
  await expect(page.getByText('0 draf')).toHaveCount(0)
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
})

for(const role of ['owner','captain'] as const){
  test('Dashboard '+role+' memprioritaskan kehadiran di ponsel dan desktop',async({page,accounts},info)=>{
    const actor=accounts[role]
    const rpc=role==='owner'?'manager_home':'captain_home'
    const {data}=await actor.db.rpc(rpc)
    for(const site of data.sites) Object.assign(site,{scheduled:12,present:9,missing:2,late:1,review:1,drafts:3,weekComplete:false})
    await page.route('**/rest/v1/rpc/'+rpc,route=>route.fulfill({json:data}))
    await page.addInitScript(({id,theme})=>localStorage.setItem('temu.theme.'+id,theme),
      {id:actor.id,theme:role==='owner'?'Rimbun':'Senja'})
    await page.goto('/')
    await login(page,actor.phone)
    const progress=page.getByRole('progressbar',{name:'Kehadiran hari ini'})
    await expect(progress).toHaveAttribute('value','9')
    await expect(progress).toHaveAttribute('max','12')
    await expect(page.getByRole('link',{name:'Simulasi gaji'})).toHaveCount(role==='owner'?1:0)
    await expect(page.getByRole('link',{name:/Belum absen/})).toHaveAttribute('href',/filter=missing$/)
    for(const width of [320,360,390,768,1366]){
      await page.setViewportSize({width,height:850})
      await page.evaluate(()=>document.fonts.ready)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
      const team=await page.getByRole('link',{name:/Kehadiran tim/}).boundingBox()
      const tools=await page.getByRole('heading',{name:'Tim dan operasional'}).boundingBox()
      expect(team!.y).toBeLessThan(tools!.y)
      if(width===360||width===1366) await page.screenshot({path:info.outputPath(role+'-'+width+'.png'),fullPage:width>360})
    }
  })
}
