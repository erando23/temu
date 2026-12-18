import { test, expect } from './fixtures/accounts'

test.use({suite:'p208',saved:false})
test('Menu dan tautan mesin nonaktif termasuk untuk Owner',async ({page,accounts:{owner}})=>{
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await owner.db.auth.getSession()).data.session))
  await page.goto('/')
  await page.getByText('Kelola outlet',{exact:true}).click()
  await expect(page.getByRole('link',{name:'Aturan absensi'})).toBeVisible()
  await expect(page.getByRole('link',{name:/P208/})).toHaveCount(0)
  await page.goto('/profil/p208')
  await expect(page.getByRole('heading',{name:'Halaman tidak ditemukan'})).toBeVisible()
  expect((await owner.db.rpc('p208_setup')).error).toBeTruthy()
})
