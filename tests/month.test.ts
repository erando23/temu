import {it,expect} from 'vitest'
import {calculate,type Terms} from '../supabase/functions/payroll/calculate'
import {settleDay} from '../supabase/functions/_shared/day'
import {base,pm,slot} from './fixtures/payroll'

const terms:Terms={
  employeeId:'lina',joined:'2025-01-01',partial:false,approved:true,sourceVersion:'v1',
  stage:'passed',passed:'2025-04-01',drafts:false,minimum:80,points:79,performance:75,
  rates:{salary:3000000,transport:null,position:null,fuel:null,meal:15000,sop:null,discipline:null,performance:null,health:null},
  inputs:{thr:null,overtime:null,extra:null,fine:null,adjustment:null}
}
const rows=(period:string,n=12)=>Array.from({length:n},(_,i)=>settleDay({...base,kind:i?'regular':'split',sessions:i?[slot()]:[slot(),pm],workDate:period+'-'+String(i+1).padStart(2,'0')}))
const draft=(t:Partial<Terms>={})=>calculate('2026-04',{...terms,...t},rows('2026-04'))
it('pajak dan BPJS bulanan lama tidak memotong gaji, BPJS hanya dari pengaturan pribadi',()=>{
  const inputs={...terms.inputs,tax:20000,bpjs:50000,employer:70000}
  expect(draft({inputs})).toMatchObject({preDebt:3015000,employer:0,blockers:[]})
  expect(draft({inputs}).lines.map(l=>l.label)).not.toContain('Pajak')
  expect(draft({inputs,rates:{...terms.rates,bpjs:15000}})).toMatchObject({preDebt:3000000,employer:0})
  expect(draft({inputs,rates:{...terms.rates,employer:30000}})).toMatchObject({preDebt:3015000,employer:30000})
})
it.each([['2026-04',30],['2026-12',31],['2026-02',28],['2028-02',29]] as const)('prorata 12 tanggal termasuk Split %s',(period,n)=>{
  expect(calculate(period,{...terms,partial:true},rows(period)).base).toBeCloseTo(3000000*12/n)
  expect(calculate(period,terms,rows(period)).base).toBe(3000000)
})
it('hari izin diprorata lalu dipotong sekali',()=>{
  const days=rows('2026-04')
  days[1]=settleDay({...base,workDate:'2026-04-02',exception:'leave',sessions:[{...slot(),verifiedAt:null,status:'excused'}]})
  const d=calculate('2026-04',{...terms,partial:true},days)
  expect(d).toMatchObject({base:1200000,preDebt:1115000,rounded:1115000,blockers:[]})
})
it('bonus, tunjangan, biaya pemberi kerja, pembulatan dan pengulangan',()=>{
  const t={rates:{...terms.rates,sop:100000,performance:100000,discipline:50000,health:150000,transport:50000,position:100000,fuel:20000,bpjs:15000,employer:30000},
    inputs:{...terms.inputs,thr:200000,overtime:17000,extra:7000,fine:3000,adjustment:1},reason:'Koreksi'}
  const d=draft(t)
  expect(d).toMatchObject({preDebt:3745001,rounded:3746000,rounding:999,employer:30000,blockers:[]})
  expect(draft(t)).toEqual(d)
})
it('tahan data kosong, negatif, belum disahkan dan periode tanpa jadwal',()=>{
  expect(draft({inputs:{...terms.inputs,fine:undefined}}).rounded).toBeNull()
  expect(draft({inputs:{...terms.inputs,fine:0}}).blockers).toEqual([])
  expect(draft({inputs:{...terms.inputs,fine:4000000}}).rounded).toBeNull()
  expect(draft({approved:false}).rounded).toBeNull()
  expect(draft({drafts:true}).rounded).toBeNull()
  expect(calculate('2026-04',terms,[]).rounded).toBeNull()
  expect(draft({performance:null,rates:{...terms.rates,performance:90000}}).rounded).toBeNull()
  expect(draft({inputs:{...terms.inputs,adjustment:5000}}).rounded).toBeNull()
})
it('probation, bulan penuh berikutnya dan kelulusan eksplisit',()=>{
  const rates={...terms.rates,sop:100000,health:150000}
  expect(draft({rates,joined:'2026-04-01',passed:null,stage:'probation'}).preDebt).toBe(3000000)
  expect(draft({rates,joined:'2026-03-01',passed:null,stage:'probation'}).preDebt).toBe(3015000)
  expect(draft({rates,joined:'2026-01-01',passed:null,stage:'hold'}).preDebt).toBe(3015000)
  expect(draft({rates,joined:'2026-01-01',passed:'2026-04-01'}).preDebt).toBe(3094000)
  expect(draft({rates,joined:'2026-01-01',passed:'2026-04-02'}).preDebt).toBe(3015000)
})

it('masuk di tengah bulan, prorata tunjangan, dan potongan pecahan tidak dibulatkan dini',()=>{
  const work=rows('2026-12').slice(5)
  work[1]=settleDay({...base,workDate:'2026-12-07',exception:'early'})
  const dec=calculate('2026-12',{...terms,partial:true,rates:{...terms.rates,transport:310000}},work)
  expect(dec.preDebt).toBeCloseTo((3000000+310000)*7/31-3000000/62-5000)
  expect(dec.rounded).toBe(695000)
  const joined=draft({joined:'2026-04-08',stage:'probation',passed:null})
  expect(joined).toMatchObject({days:5,base:500000,preDebt:500000})
})

it('tolak sumber ganda dan data sementara, pisahkan lembur dari potongan',()=>{
  const work=rows('2026-04')
  expect(calculate('2026-04',terms,[...work,work[0]]).rounded).toBeNull()
  expect(calculate('2026-04',terms,[{...work[0],review:true}]).rounded).toBeNull()
  const paid=[{...work[0],overtime:15000}]
  expect(calculate('2026-04',terms,paid).preDebt).toBe(3030000)
  expect(calculate('2026-04',{...terms,inputs:{...terms.inputs,overtime:15000}},paid).rounded).toBeNull()
  expect(draft({stage:'probation',passed:null}).rounded).toBeNull()
})
