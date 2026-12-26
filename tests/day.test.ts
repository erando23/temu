import {expect,it} from 'vitest'
import {base,pm,slot} from './fixtures/payroll'
import {settleDay,type DayInput} from '../supabase/functions/_shared/day'
import {health,healthReport} from '../supabase/functions/_shared/health'

const day=(changes:Partial<DayInput>={})=>settleDay({...base,...changes})
const amount=(d:ReturnType<typeof day>)=>d.deduction?d.deduction.numerator/d.deduction.denominator:null
it.each(['long','split'] as const)('%s hanya membayar makan sekali untuk hari penuh',kind=>{
  const sessions=kind==='split'?[slot(),pm]:[slot()]
  expect(day({kind,sessions})).toMatchObject({weight:1,meal:15000,review:false})
  for(const exception of ['early','half'] as const)
    expect(day({kind,sessions,exception})).toMatchObject({weight:0.5,meal:0,review:false})
})
it('Split hanya sesi kedua tetap tanpa uang makan setelah disahkan',()=>{
  const sessions=[{...slot(),status:'half' as const,verifiedAt:null},pm]
  expect(day({kind:'split',sessions})).toMatchObject({weight:0.5,meal:0,review:false})
})
it.each([['08:15:00',0],['08:15:01',10000],['08:30:00',10000],['08:30:01',15000]] as const)('batas sampai detik %s',(time,n)=>{
  expect(amount(day({sessions:[slot(time)]}))).toBe(n)
})
it('toleransi outlet dan koreksi ketiga',()=>{
  expect(amount(day({sessions:[{...slot('08:31:00'),lateAfter:'2026-04-01T08:31:00+07:00'}]}))).toBe(0)
  for(const forgotNumber of [1,2,3]) expect(amount(day({sessions:[{...slot(),forgotNumber}]}))).toBe(forgotNumber===3?10000:0)
})
it('Split memilih potongan terbesar sekali dan makan sekali',()=>{
  const d=day({kind:'split',sessions:[{...slot('08:20:00'),forgotNumber:3},slot('16:40:00','16:00:00','pm')]})
  expect(d).toMatchObject({weight:1,meal:15000,discipline:false})
  expect(amount(d)).toBe(15000)
})
it('Split sementara ditahan, keputusan setengah hari dan Alfa tidak ganda',()=>{
  const absent={...pm,status:'absent' as const,verifiedAt:null}
  const split={kind:'split' as const,sessions:[slot('08:35:00'),absent]}
  expect(day(split)).toMatchObject({weight:0.5,review:true,deduction:null,meal:0})
  const half=day({...split,sessions:[split.sessions[0],{...absent,status:'half'}]})
  expect(half).toMatchObject({weight:0.5,review:false,discipline:false,meal:0})
  expect(amount(half)).toBe(55000)
  const alfa=day({kind:'split',sessions:[{...absent,id:'am',status:'alfa'},{...absent,status:'alfa'}]})
  expect(amount(alfa)).toBe(100000)
  expect(alfa.weight).toBe(0)
  expect(day({kind:'split',sessions:[slot(),{...pm,forgotNumber:1}]})).toMatchObject({meal:15000,discipline:true,weight:1})
})
it('izin, sakit, pulang awal dan cuti',()=>{
  const sessions=[{...slot(),status:'excused' as const,verifiedAt:null}]
  expect(amount(day({exception:'leave',sessions}))).toBe(100000)
  expect(day({exception:'sick',sessions})).toMatchObject({weight:0,discipline:true,meal:0})
  expect(amount(day({exception:'sick',sessions}))).toBe(0)
  expect(day({kind:'leave',sessions:[]})).toMatchObject({weight:0,scheduled:true})
  expect(amount(day({exception:'early',sessions:[slot('08:45:00')]}))).toBe(55000)
  expect(day({exception:'half'})).toMatchObject({weight:0.5,meal:0})
})
it('pembagi kalender, pola makan dan lembur manual',()=>{
  for(const [workDate,n] of [['2026-02-01',28],['2028-02-01',29],['2026-04-01',30],['2026-05-01',31]] as const){
    expect(amount(day({workDate,sessions:[{...slot(),verifiedAt:null,status:'alfa'}]}))).toBe(3000000/n)
  }
  expect(day({kind:'regular'}).meal).toBe(0)
  expect(day({kind:'kitchen'}).meal).toBe(15000)
  expect(day({mealRecipient:false}).meal).toBe(0)
  expect(day({joined:'2026-03-10'}).meal).toBe(0)
  expect(day({joined:'2026-03-01',overtime:27000})).toMatchObject({meal:15000,overtime:27000})
})
it('kesehatan memakai rasio eksak dan nilai penuh',()=>{
  expect(health(10,25,19,2,150000)).toBe(150000)
  expect(health(10,25,19,1,150000)).toBe(0)
  expect(health(9,25,25,0,150000)).toBe(0)
  expect(health(10,0,0,0,150000)).toBe('review')
  expect(health(10,25,25,0,null)).toBe('review')
  expect(health(10,25,25,0,0)).toBe(0)
  expect(health(10,25,25,1,100)).toBe('review')
})
it('19 hari penuh, dua setengah hari dan empat hari sakit mendapat bonus penuh',()=>{
  const rows=Array.from({length:25},(_,i)=>day({
    workDate:'2026-04-'+String(i+1).padStart(2,'0'),
    exception:i<19?null:i<21?'half':'sick',
    sessions:i<21?[slot()]:[{...slot(),status:'excused',verifiedAt:null}]
  }))
  const report=(drafts=false)=>healthReport('lina','2026-04',base.joined,rows,150000,drafts)
  expect(report()).toMatchObject({full:19,half:2,days:25,ratio:0.8,bonus:150000})
  expect(report(true).bonus).toBe('review')
  rows[20]=day({workDate:'2026-04-21',exception:'leave',sessions:[{...slot(),status:'excused',verifiedAt:null}]})
  expect(report()).toMatchObject({ratio:0.78,bonus:0})
})
it('nilai sah diperlukan dan ketidaklengkapan gaji tidak mengubah kehadiran',()=>{
  expect(day({sessions:[{...slot(),verifiedAt:null}]})).toMatchObject({attendanceFinal:false,deduction:null})
  expect(day({salary:null,exception:'early'})).toMatchObject({weight:0.5,review:true,attendanceFinal:true,deduction:null})
  expect(day({sessions:[slot(),slot()],kind:'split'}).review).toBe(true)
  expect(day({kind:'split',sessions:[slot(),{...pm,status:'pending',verifiedAt:null}]}).deduction).toBeNull()
  expect(day({sessions:[{...slot(),status:'pending',verifiedAt:null}]}).meal).toBe(0)
})
it('lintas outlet, libur, duplikat, periode setelah genap sembilan bulan dan data sementara',()=>{
  const first=day(),second=day({outletId:'b',workDate:'2026-04-02'})
  const off=day({kind:'off',workDate:'2026-04-03',sessions:[]})
  const report=(rows:typeof first[],joined='2025-07-01')=>healthReport('lina','2026-04',joined,rows,150000)
  expect(report([first,second,off])).toMatchObject({days:2,full:2,half:0,bonus:150000})
  expect(report([first],'2025-07-10').bonus).toBe(0)
  expect(report([first,first]).days).toBe(1)
  expect(report([first,day({outletId:'b'})]).bonus).toBe('review')
  expect(report([day({pending:true})]).bonus).toBe('review')
  expect(report([off]).bonus).toBe('review')
  expect(report([day({employeeId:'other'})]).bonus).toBe('review')
})
