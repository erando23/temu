import { test, expect, login } from './fixtures/accounts'

test.use({saved:false,suite:'week-share'})

test('WhatsApp hanya membuka pratinjau setelah ACC seluruh outlet untuk tiga peran',async({page,browser,accounts:{owner,captain,admin}})=>{
  test.setTimeout(60000)
  const site=(await owner.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  const first_day='2034-01-02'
  const read=async()=> (await owner.db.rpc('team_schedule',{site,first_day})).data
  const roster=await read()
  expect((await owner.db.rpc('set_split_permission',{site,person:captain.id,enabled:true})).error).toBeNull()
  for(const [choice,slots] of Object.entries({
    regular:[{start:'08:00',end:'16:00'}],night:[{start:'16:30',end:'24:00'}],long:[{start:'08:00',end:'19:00'}],
    split:[{start:'08:00',end:'12:00'},{start:'16:30',end:'20:00'}]
  })) expect((await owner.db.rpc('set_shift_hours',{site,job:'',choice,slots})).error).toBeNull()
  const entries=roster.required.map((key:string)=>{
    const [person,day]=key.split('|')
    const i=(Number(day.slice(-2))+roster.staff.findIndex((m:{id:string})=>m.id===person))%4
    if(person===captain.id&&day===first_day) return {person,day,kind:'split',sessions:[
      {start:'08:00',end:'12:00',theme:'Rimbun'},{start:'16:30',end:'20:00',theme:'Senja'}]}
    if(i===1) return {person,day,kind:'regular',sessions:[{start:'08:00',end:'16:00',theme:'Rimbun'}]}
    if(i===2) return {person,day,kind:'regular',sessions:[{start:'16:30',end:'24:00',theme:'Senja'}]}
    if(i===3) return {person,day,kind:'long',sessions:[{start:'08:00',end:'19:00',theme:'Rimbun'}]}
    return {person,day,kind:'off',sessions:[]}
  })
  expect((await owner.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  await page.setViewportSize({width:360,height:760})
  await page.addInitScript(()=>{
    navigator.canShare=data=>data?.files?.[0]?.type==='image/png'
    navigator.share=async data=>{document.body.dataset.shared=data?.files?.[0]?.name}
  })
  await page.goto('/jadwal/tim?tanggal='+first_day)
  await login(page,captain.phone)
  const share=page.getByRole('button',{name:'Bagikan jadwal'})
  await expect(page.getByRole('heading',{name:/Captain 1/})).toBeVisible()
  await expect(page.getByRole('heading',{name:/Kasir \/ Front Runner/})).toBeVisible()
  await expect(share).toBeDisabled()
  const days=(await read()).days
  const drafts=days.filter((d:{person:string})=>d.person!==captain.id).map((d:{id:string})=>d.id)
  expect((await owner.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  await page.getByRole('button',{name:'Muat ulang'}).click()
  await expect(page.getByRole('button',{name:/Lina.*Terbit/}).first()).toBeVisible()
  await expect(share).toBeDisabled()
  await page.getByRole('button',{name:/Setujui dan terbitkan jadwal sepekan/}).click()
  await expect(share).toBeEnabled()
  await share.click()
  const image=page.getByRole('img',{name:/Jadwal Melati/})
  await expect(image).toHaveJSProperty('naturalWidth',1080)
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(360)
  await page.getByRole('button',{name:'Bagikan gambar'}).click()
  await expect(page.locator('body')).toHaveAttribute('data-shared','Jadwal-Melati-2034-01-02.png')
  const download=page.waitForEvent('download')
  await page.getByRole('link',{name:'Unduh PNG'}).click()
  expect((await download).suggestedFilename()).toBe('Jadwal-Melati-2034-01-02.png')
  await (await download).saveAs(test.info().outputPath('jadwal.png'))
  await page.getByText('Kirim sebagai teks').click()
  const link=page.getByRole('link',{name:'Buka WhatsApp'})
  const url=new URL((await link.getAttribute('href'))!)
  expect(url.origin).toBe('https://wa.me')
  expect(url.searchParams.get('text')).toMatch(/Ayu.*Libur.*Lina/s)
  await page.getByRole('button',{name:'Batal'}).click()
  for(const user of [admin,owner]){
    const manager=await browser.newPage()
    try{
      await manager.addInitScript(()=>{navigator.canShare=()=>false})
      await manager.goto('/jadwal/persetujuan?outlet='+site+'&tanggal='+first_day)
      await login(manager,user.phone)
      await manager.getByRole('button',{name:'Bagikan jadwal'}).click({timeout:10000})
      await expect(manager.getByRole('link',{name:'Unduh PNG'})).toBeVisible()
      await expect(manager.getByRole('button',{name:'Bagikan gambar'})).toHaveCount(0)
      await manager.getByText('Kirim sebagai teks').click()
      await expect(manager.getByRole('link',{name:'Buka WhatsApp'})).toHaveAttribute('href',url.href)
    }finally{await manager.close()}
  }
  const published=(await read()).days[0]
  expect((await owner.db.rpc('save_schedule',{site,entries:[{person:published.person,day:published.day,
    kind:'off',sessions:[],expected:published.id}]})).error).toBeNull()
  await share.click()
  await expect(share).toBeDisabled()
  await expect(link).toHaveCount(0)
})
