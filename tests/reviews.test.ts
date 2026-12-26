import {expect,it} from 'vitest'
import {score,monthOf,milestones,performance,sop,defaults} from '../supabase/functions/_shared/reviews'

it('skor berbobot menerima nol dan menolak data kosong atau tidak sah',()=>{
  expect(score([0,100,100,100,100,100],defaults.map(d=>d.weight))).toBe(75)
  expect(score([80.1,80.1],[60,40])).toBe(80.1)
  for(const values of [[],[null as unknown as number],[NaN],[-1],[101]]) expect(()=>score(values,[100])).toThrow()
  expect(()=>score([90],[99])).toThrow()
})
it('batas SOP dan performa berbeda, rentang lengkap tanpa tumpang tindih',()=>{
  const bands=[{from:0,to:60,percent:20},{from:60,to:80,percent:75}]
  expect([79,80,80.1].map(v=>performance(v,bands))).toEqual([75,75,100])
  expect([79,80,81].map(v=>sop(v,80))).toEqual([79,100,100])
  for(const from of [59,61]) expect(()=>performance(80,[bands[0],{...bands[1],from}])).toThrow()
  expect(()=>performance(70,[])).toThrow()
})
it('bulan kalender dan kelayakan tidak otomatis',()=>{
  for(const n of [1,2,3,4,9,10]) expect(monthOf('2026-01-15','2026-'+String(n).padStart(2,'0'))).toBe(n)
  expect(milestones('2025-12-10','Front Runner')).toMatchObject({rotation:'2026-01-10',meal:'2026-02-01',bonus:null,health:'2026-10-01'})
  expect(milestones('2025-12-10','Staff Kitchen','2026-03-10')).toMatchObject({rotation:'2025-12-24',bonus:'2026-04-01'})
  expect(milestones('2026-01-01','Kasir','2026-04-01').bonus).toBe('2026-04-01')
  expect(milestones('2026-01-31','Front Runner','2026-06-20')).toMatchObject({rotation:'2026-02-28',bonus:'2026-07-01'})
})
