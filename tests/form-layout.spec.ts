import {test,expect,login} from './fixtures/accounts'

test.use({suite:'form-layout',saved:false})

test('Formulir dan riwayat terbaca pada layar kecil dan besar',async({page,accounts},info)=>{
  const {captain,worker,owner}=accounts
  async function check(name:string){
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:850})
      await page.evaluate(()=>document.fonts.ready)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth),name).toBe(width)
      if(width!==320) await page.screenshot({path:info.outputPath(name+'-'+width+'.png')})
    }
  }
  await page.goto('/jadwal/izin')
  await login(page,captain.phone)
  const kind=page.getByRole('combobox',{name:'Jenis'})
  await kind.selectOption('sick')
  await expect(page.getByLabel('Foto surat dokter')).toBeVisible()
  await check('sakit')
  await kind.selectOption('early')
  await expect(page.getByLabel('Jam pulang')).toBeVisible()
  await check('pulang-awal')
  await page.goto('/profil')
  await page.getByText('Data pribadi',{exact:true}).click()
  await page.getByRole('button',{name:'Ajukan perubahan profil'}).click()
  await expect(page.getByLabel('Nama kontak darurat')).toBeVisible()
  await check('profil')
  await page.evaluate(s=>localStorage.setItem('temu.session',s),JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/profil/tim/detail?id='+worker.id)
  await expect(page.locator('.identity h2')).toHaveCSS('color','rgb(255, 255, 255)')
  await page.getByText('Data diri',{exact:true}).click()
  await expect(page.getByText('Alamat tempat tinggal')).toBeVisible()
  await check('karyawan')
  await page.goto('/profil/laporan')
  await expect(page.getByRole('region',{name:'Rincian laporan'})).toBeVisible()
  await check('laporan')
})
