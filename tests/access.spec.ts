import { test, expect, login } from './fixtures/accounts'

test.use({suite:'access',saved:false,viewport:{width:320,height:720}})

test('Owner mengatur Admin dan Captain hanya di outlet pilihan',async({accounts:{owner,admin,captain},page})=>{
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  await page.goto('/profil/tim/akses')
  await login(page,owner.phone)
  const selector=page.getByRole('combobox',{name:'Outlet',exact:true})
  const sheet=page.getByRole('dialog')
  const sari=page.getByRole('button',{name:/Sari/})
  const ayu=page.getByRole('button',{name:/Ayu/})
  await sari.click()
  await expect(sheet.getByRole('switch')).toHaveCount(3)
  await sheet.getByRole('switch',{name:'Persetujuan jadwal'}).uncheck()
  await sheet.getByRole('button',{name:'Batal'}).click()
  await expect(sari).toContainText('3/3')
  await sari.click()
  await sheet.getByRole('switch',{name:'Persetujuan jadwal'}).uncheck()
  await sheet.getByRole('switch',{name:'Aturan absensi & QR'}).uncheck()
  await sheet.getByRole('button',{name:'Simpan izin'}).click()
  await expect(sari).toContainText('1/3')
  await ayu.click()
  await sheet.getByRole('switch',{name:'Susun jadwal tim'}).uncheck()
  await sheet.getByRole('switch',{name:'Shift Split'}).check()
  await sheet.getByRole('button',{name:'Simpan izin'}).click()
  await expect(page.getByRole('status')).toContainText('Ayu')
  await selector.selectOption({label:'Mawar'})
  await expect(sari).toContainText('3/3')
  await expect(ayu).toHaveCount(0)
  await page.reload()
  await expect(sari).toContainText('1/3')
  await ayu.click()
  await expect(sheet.getByRole('switch',{name:'Shift Split'})).toBeChecked()
  await expect(sheet.getByRole('switch',{name:'Susun jadwal tim'})).not.toBeChecked()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  const first_day='2032-05-10'
  const week=await captain.db.rpc('team_schedule',{site,first_day})
  expect(week.data.rights).toEqual({planning:false,split:true})
  expect((await captain.db.rpc('save_schedule',{site,entries:[]})).error?.code).toBe('42501')
  expect((await captain.db.rpc('publish_schedule',{site,first_day,drafts:[]})).error?.code).toBe('42501')
  expect((await admin.db.rpc('publish_schedule',{site,first_day,drafts:[]})).error?.code).toBe('42501')
  expect((await admin.db.rpc('reject_schedule',{site,draft:owner.id,note:'Tidak boleh'})).error?.code).toBe('42501')
  expect((await admin.db.rpc('manager_qr',{site})).error?.code).toBe('42501')
  expect((await admin.db.rpc('set_attendance_time',{site,minutes:60,grace:10})).error?.code).toBe('42501')
  expect((await admin.db.rpc('set_open_minutes',{site,minutes:60})).error?.code).toBe('42501')
  const sites=(await admin.db.rpc('qr_outlets')).data
  const scoped=sites.find((s:{id:string})=>s.id===site)
  expect(scoped.restricted).toBe(true)
  expect(scoped).not.toHaveProperty('lat')
  const other=sites.find((s:{id:string})=>s.id!==site)
  expect((await admin.db.rpc('set_open_minutes',{site:other.id,minutes:60})).error).toBeNull()
})

test('hanya Owner dapat mengubah izin, tombol lama tidak melewati pembatasan',async({accounts:{admin,owner,captain,worker}})=>{
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const rights={hours:false,approval:true,attendance:true}
  const current=(await owner.db.rpc('outlet_access')).data.find((r:{site:string,person:string})=>r.site===site&&r.person===admin.id)
  const args={person:admin.id,site,expected:current.rights,rights}
  for(const user of [admin,captain,worker]){
    expect((await user.db.rpc('outlet_access')).error?.code).toBe('42501')
    expect((await user.db.rpc('set_outlet_access',args)).error?.code).toBe('42501')
    expect((await user.db.rpc('set_split_permission',{site,person:captain.id,enabled:true})).error?.code).toBe('42501')
  }
  expect((await owner.db.rpc('set_outlet_access',{...args,rights:{...rights,team_pay:true}})).error?.code).toBe('22023')
  expect((await owner.db.rpc('set_outlet_access',args)).error).toBeNull()
  expect((await owner.db.rpc('set_outlet_access',{...args,rights:args.expected})).error?.code).toBe('40001')
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:null})).error?.code).toBe('42501')
  expect((await owner.db.rpc('set_outlet_access',{...args,expected:args.rights,rights:args.expected})).error).toBeNull()
})
