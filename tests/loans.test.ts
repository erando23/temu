import {expect,it} from 'vitest'
import {allocate,planDebt,type Due} from '../supabase/functions/payroll/allocate'
const goods:Due={id:'g',kind:'goods',issued:'2025-01-01',balance:430000,due:200000}
const newer:Due={id:'b',kind:'cash',issued:'2025-03-01',balance:150000,due:150000}
const older:Due={...newer,id:'a',issued:'2025-02-01',balance:100000,due:100000}
const loans=[goods,newer,older]
it('kasbon lebih dulu',()=>{
  expect(allocate(350000,250000,200000)).toEqual({cash:250000,goods:100000,carry:100000})
  expect(allocate(0,250000,200000)).toEqual({cash:0,goods:0,carry:450000})
  expect(()=>allocate(-1,20,40)).toThrow()
  expect(()=>allocate(0.5,20,40)).toThrow()
})
it('tertua dahulu dan simulasi tidak mengubah saldo',()=>{
  const preview=planDebt(500000,180000,loans,false)!
  expect(preview.rows.map(r=>[r.id,r.cut])).toEqual([['a',100000],['b',80000],['g',0]])
  expect(planDebt(500000,180000,loans,false)).toEqual(preview)
  expect(older.balance).toBe(100000)
})
it('tahan kapasitas kosong, batasi kas, potong sebelum pembulatan',()=>{
  expect(planDebt(800000,null,loans,false)).toBeNull()
  expect(planDebt(null,20000,loans,false)).toBeNull()
  expect(planDebt(100000.75,350000,loans,false)).toMatchObject({cash:100000,goods:0,rounded:1000})
  expect(planDebt(100001,350000,loans,false)?.rounded).toBe(0)
  expect(planDebt(500000,0,loans,false)).toMatchObject({carry:450000,rounded:500000})
  expect(planDebt(330050,null,[],false)?.rounded).toBe(331000)
})
it('angsuran terakhir dan piutang resign',()=>{
  expect(planDebt(500000,450000,[{...goods,due:30000,balance:30000}],false)?.goods).toBe(30000)
  expect(planDebt(500000,350000,loans,true)).toMatchObject({cash:250000,goods:100000,receivable:330000,rounded:150000})
  expect(planDebt(500000,350000,loans,false)).toMatchObject({carry:100000,receivable:0,remaining:330000})
})
