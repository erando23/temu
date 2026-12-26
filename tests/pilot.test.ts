import {expect,it} from 'vitest'
import {reconcile,unexplained} from '../scripts/reconcile-period'
const rows=[{employeeId:'a',component:'gaji',legacy:20000,temu:30000},{employeeId:'b',component:'gaji',legacy:30000,temu:20000}]
const pilot={period:'2025-11',outlet:'A',roster:['a','b'],components:['gaji'],rows,rightsReviewed:true,deductionsReviewed:true,restorePassed:true,ownerApproval:'Uji'}
it('selisih saling menutup tetap ditahan',()=>{
  expect(unexplained(rows)).toEqual(['a','b'])
  expect(reconcile(pilot).ready).toBe(false)
})
it('butuh alasan, pemeriksa, daftar lengkap, pemulihan dan persetujuan',()=>{
  const ok={...pilot,rows:rows.map(r=>({...r,reason:'Koreksi',approvedBy:'Owner uji'}))}
  expect(reconcile(ok).ready).toBe(true)
  for(const change of [{ownerApproval:' '},{restorePassed:false},{rightsReviewed:false},{deductionsReviewed:false},
    {components:['gaji','pajak']},{roster:['a','b','c']},{rows:rows.map(r=>({...r,reason:'Koreksi'}))}]){
    expect(reconcile({...ok,...change}).ready).toBe(false)
  }
  expect(()=>unexplained([])).toThrow()
  expect(()=>unexplained([...rows,...rows])).toThrow()
})
