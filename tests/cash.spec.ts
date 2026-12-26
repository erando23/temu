import {test,expect} from './fixtures/accounts'

test.use({suite:'cash',viewport:{width:320,height:740}})

test('A4 privat, pemisahan halaman, pilihan baru dan pencabutan akses',async({page,accounts:{owner}})=>{
  test.setTimeout(90000)
  const slips=Array.from({length:23},(_,i)=>({id:String(i),person:String(i),site:'1',outlet:'Melati',
    current:true,version:2,events:[],net:2550000,employee:{name:'Nama sangat panjang '.repeat(4),job:'Kasir',nik:'K'+i},
    lines:[{label:'Pokok',value:2549999}],plan:{cash:0,goods:0,rounding:1}}))
  let count=1
  await page.route('**/rest/v1/rpc/cash_board',route=>count?
    route.fulfill({json:slips.slice(0,count)}):route.fulfill({status:403,json:{code:'42501'}}))
  await page.addInitScript(s=>{
    localStorage.setItem('temu.session',s)
    window.print=()=>{
      const clone=document.querySelector('.cash-paper')!.cloneNode(true) as HTMLElement
      clone.id='test-print'
      document.body.append(clone)
    }
  },JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/profil/kas')
  for(const n of [1,4,5,23]){
    count=n
    await page.getByLabel('Periode').fill('2025-'+String([1,4,5,23].indexOf(n)+1).padStart(2,'0'))
    await expect(page.getByRole('button',{name:'Cetak atau simpan sebagai PDF'})).toBeDisabled()
    if(n===1){
      await page.getByText('Pecahan per amplop dan sisa kas').click()
      await page.getByLabel('Kas awal yang disiapkan (Rp)').fill('2550000')
      await page.getByLabel(/100.000 · Perlu 25/).fill('25')
      await expect(page.getByText(/Pecahan uang belum cukup/)).toBeVisible()
      await page.getByLabel(/50.000 · Perlu 1/).fill('1')
      await expect(page.getByText(/Selisih kas fisik .*Rp\s*0/)).toBeVisible()
      await expect(page.getByText(/Pecahan uang belum cukup/)).toHaveCount(0)
    }
    await page.getByRole('button',{name:'Pilih semua'}).click()
    await page.getByRole('button',{name:'Cetak atau simpan sebagai PDF'}).click()
    await expect(page.locator('#test-print .cash-ticket')).toHaveCount(n)
    await page.emulateMedia({media:'print'})
    const pdf=await page.pdf({preferCSSPageSize:true})
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBe(Math.ceil(n/4))
    expect(await page.locator('#test-print .cash-ticket').evaluateAll(nodes=>nodes.every(x=>x.scrollHeight<=x.clientHeight+1))).toBeTruthy()
    await page.locator('#test-print').evaluate(x=>x.remove())
    await page.emulateMedia({media:'screen'})
  }
  await page.getByRole('button',{name:'Cetak lembar tanda tangan tanpa nominal'}).click()
  await expect(page.locator('#test-print')).not.toContainText('Rp')
  await page.locator('#test-print').evaluate(x=>x.remove())
  count=0
  await page.getByRole('button',{name:'Cetak atau simpan sebagai PDF'}).click()
  await expect(page.getByText(/Periksa pilihan/)).toBeVisible()
  await expect(page.locator('.cash-paper')).toHaveCount(0)
})
