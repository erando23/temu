import {checkClose} from './fixtures/close'
import {test,expect} from './fixtures/accounts'

test.use({suite:'payroll',viewport:{width:320,height:740}})

checkClose('serentak')

test('Manager berizin hanya melihat dan mengirim lembur',async({page,accounts:{admin,owner,worker}})=>{
  const month_start='2025-11-01'
  const result=await owner.db.rpc('save_pay_input',{month_start,person_id:admin.id,category:'access',
    amounts:{overtime:true},reason:'Lembur saja',expected:(await owner.db.rpc('payroll_board',{month_start,person_id:admin.id})).data.access.id,job_name:'Kasir'})
  expect(result.error).toBeNull()
  await page.addInitScript(s=>localStorage.setItem('temu.session',s),JSON.stringify((await admin.db.auth.getSession()).data.session))
  await page.goto('/')
  await page.getByRole('link',{name:'Catat transaksi bulanan'}).click()
  await page.getByLabel('Periode').fill('2025-11')
  await page.getByRole('combobox',{name:'Karyawan'}).selectOption(worker.id)
  await page.getByRole('checkbox',{name:'Lembur tidak berlaku'}).uncheck()
  await page.getByLabel('Lembur (Rp)').fill('36000')
  await expect(page.getByText(/Gaji pokok|BPJS|Simulasi sebelum utang|Sebelum potongan utang|Simulasi gaji|Gaji bersih/)).toHaveCount(0)
  await page.getByLabel('Alasan perubahan').fill('Lembur disetujui')
  await page.getByRole('button',{name:'Kirim ke Owner'}).click()
  await expect(page.getByText(/Transaksi tersimpan/)).toBeVisible()
  const board=await owner.db.rpc('payroll_board',{month_start,person_id:worker.id})
  expect(board.data.month).toMatchObject({approved:false,values:{overtime:36000}})
  await owner.db.rpc('save_pay_input',{month_start,person_id:admin.id,category:'access',amounts:{},
    reason:'Cabut',expected:result.data,job_name:'Kasir'})
  await page.getByRole('button',{name:'Muat ulang'}).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByLabel('Lembur (Rp)')).toHaveCount(0)
})
