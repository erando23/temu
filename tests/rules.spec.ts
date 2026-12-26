import { test, expect, login } from './fixtures/accounts'

test.use({suite:'rules',saved:false,viewport:{width:320,height:720}})
test('toleransi mengikuti awal sesi yang sudah terbit, izin dan outlet tetap terpisah',async({accounts:{admin,owner,captain,worker}})=>{
  const site=(await admin.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const settings={site,minutes:30,grace:5}
  for(const user of [captain,worker]){
    for(const name of ['set_attendance_time','manager_qr','rotate_screen']){
      const response=await user.db.rpc(name,name==='set_attendance_time'?settings:{site})
      expect(response.error?.code).toBe('42501')
    }
  }
  expect((await admin.db.rpc('set_attendance_time',{...settings,grace:-1})).error).toBeTruthy()
  const sessions=[{start:'08:00',end:'12:00',theme:'Rimbun'}]
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  const dates=['2025-05-12','2032-05-10']
  for(const day of dates){
    const entries=[{person:worker.id,day,kind:'regular',sessions,reason:'Uji toleransi'}]
    expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
    const {data}=await admin.db.rpc('team_schedule',{site,first_day:day})
    expect((await owner.db.rpc('publish_schedule',{site,first_day:day,drafts:[data.days[0].id]})).error).toBeNull()
  }
  expect((await admin.db.rpc('set_attendance_time',settings)).error).toBeNull()
  for(const day of dates){
    const daily=await captain.db.rpc('team_status',{site,work_day:day})
    const monthly=await owner.db.rpc('attendance_month',{site,month_start:day.slice(0,8)+'01'})
    for(const row of [daily.data.rows[0],monthly.data.sessions[0]]) {
      expect(Date.parse(row.lateAfter)-Date.parse(row.start)).toBe(day===dates[0]?0:300000)
    }
  }
  const rules=(await owner.db.rpc('qr_outlets')).data
  expect(rules.find((o:{id:string})=>o.id!==site).grace).toBe(0)
})

test('Owner mengatur waktu, radius, melihat QR dan mengganti kode tanpa mengubah outlet lain',async({page,accounts:{owner}})=>{
  await page.goto('/profil/aturan-absensi')
  await login(page,owner.phone)
  const outlet=page.getByRole('combobox',{name:'Outlet',exact:true})
  await outlet.selectOption({label:'Mawar'})
  const sheet=page.getByRole('dialog')
  await page.getByRole('button',{name:/Waktu absen/}).click()
  await sheet.getByLabel('Toleransi').fill('10')
  await sheet.getByLabel('Buka absen').fill('45')
  await sheet.getByLabel('Pagi · menit').fill('0')
  await sheet.getByLabel('Split · menit').fill('20')
  await sheet.getByRole('button',{name:'Simpan waktu'}).click()
  await expect(page.getByRole('button',{name:/Waktu absen.*10 menit/})).toBeVisible()
  expect((await owner.db.rpc('qr_outlets')).data.find((o:{name:string})=>o.name==='Mawar').windows).toEqual({morning:0,split:20})
  await page.getByRole('button',{name:/Lokasi dan radius/}).click()
  await sheet.getByText('Masukkan koordinat secara manual').click()
  await sheet.getByLabel('Lintang').fill('-6.2')
  await sheet.getByLabel('Bujur').fill('106.8')
  await sheet.getByLabel('Radius').fill('100')
  await sheet.getByLabel('Masa berlaku QR').fill('20')
  await sheet.getByRole('button',{name:'Buat kode layar'}).click()
  const original=await sheet.getByLabel('Kode layar baru').inputValue()
  expect(original).toHaveLength(32)
  await sheet.getByRole('button',{name:'Sembunyikan kode'}).click()
  await page.getByRole('button',{name:'Tampilkan QR'}).click()
  await expect(sheet.getByRole('img',{name:'QR absen Mawar'})).toBeVisible()
  await sheet.getByRole('button',{name:'Tutup'}).click()
  await page.getByRole('button',{name:'Ganti kode layar'}).click()
  await sheet.getByRole('button',{name:'Batalkan'}).click()
  await page.getByRole('button',{name:'Ganti kode layar'}).click()
  await sheet.getByRole('button',{name:'Cabut dan ganti kode'}).click()
  expect(await sheet.getByLabel('Kode layar baru').inputValue()!==original).toBe(true)
  await sheet.getByRole('button',{name:'Sembunyikan kode'}).click()
  const revoked=await owner.db.functions.invoke('issue-qr',{body:{credential:original}})
  expect(revoked.error?.context?.status).toBe(403)
  await outlet.selectOption({label:'Melati'})
  await expect(page.getByRole('button',{name:'Tampilkan QR'})).toHaveCount(0)
  await outlet.selectOption({label:'Mawar'})
  await expect(page.getByRole('button',{name:/Lokasi dan radius.*100 m/})).toBeVisible()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
})
