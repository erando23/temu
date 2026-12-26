import {expect,it} from 'vitest'
import {cashDelta,envelopes,pages,summary} from '../src/features/payroll/cashMath'

it('selisih tetap bertanda untuk pengembalian',()=>{
  expect(cashDelta(2500000,2550000)).toBe(50000)
  expect(cashDelta(2550000,2500000)).toBe(-50000)
})
it('pecahan dihitung per amplop, tanpa memasukkan pengembalian',()=>{
  expect(envelopes([50000,50000,-20000,0])).toMatchObject({50000:2,100000:0})
  expect(envelopes([188000])).toMatchObject({100000:1,50000:1,20000:1,10000:1,5000:1,2000:1,1000:1})
})
it.each([[1,1],[4,1],[5,2],[23,6]])('%i slip utuh, %i halaman', (n,count)=>{
  const items=Array.from({length:n},(_,i)=>i)
  const p=pages(items)
  expect(p.length).toBe(count)
  expect(p.flat()).toEqual(items)
  expect(p.every(page=>page.length<=4)).toBe(true)
})
it('subtotal cetak sesuai hasil akhir untuk prorata dan utang',()=>{
  const x=summary({lines:[{value:2000.555},{value:-500.333}],plan:{cash:100,goods:50,rounding:649.778},net:2000})
  expect(x.income-x.cuts+x.rounding).toBeCloseTo(2000)
})
