import {test,expect,login} from './fixtures/accounts'

const roles=[['worker',/Lina/],['captain',/Ayu/],['extra0',/Staf 0/],['admin',/Sari/]] as const
test.use({suite:'password',extraWorkers:1,saved:false,viewport:{width:360,height:740}})
for(const [role,name] of roles)test(role+' ganti sandi dan masuk ulang',async({page,accounts})=>{
  const user=accounts[role]
  if(role==='extra0')expect((await user.db.rpc('register_device',{device:user.device})).error).toBeNull()
  await page.addInitScript(device=>localStorage.setItem('temu.browser',device),user.device)
  await page.goto('/profil')
  await login(page,user.phone)
  await page.getByText('Pengaturan akun',{exact:true}).click()
  await page.getByRole('button',{name:'Ganti kata sandi'}).click()
  await page.getByLabel('Kata sandi baru',{exact:true}).fill('GantiBaru!2026')
  await page.getByLabel('Ulangi kata sandi').fill('GantiBaru!2026')
  await page.getByRole('button',{name:'Simpan kata sandi'}).click()
  await expect(page.getByText('Kata sandi sudah diubah.')).toBeVisible()
  await page.getByRole('button',{name:'Keluar',exact:true}).click()
  await login(page,user.phone,'GantiBaru!2026')
  await expect(page.getByRole('heading',{name})).toBeVisible()
})
