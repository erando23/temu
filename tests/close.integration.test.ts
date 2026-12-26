import {expect,it} from 'vitest'
import {prepare,type Closing} from '../supabase/functions/payroll/review'
function sample(id:string):Closing{
  return {missing:[],mixedService:false,joined:'2025-01-01',partial:false,sourceVersion:'v1',rules:'T14.1',unfinished:false,pending:false,later:false,drafts:false,
    job:{values:{salary:3000000,position:null,fuel:null,meal:null,transport:null}},
    person:{values:{health:null}},month:{approved:true,values:{thr:null,
      overtime:0,extra:null,fine:1,adjustment:null}},
    evaluation:{passed:null,stage:'hold',points:100,minimum:null,performance:null},
    debts:[],finalMonth:false,days:[{employeeId:id,outletId:'a',workDate:'2025-11-01',kind:'regular',
      joined:'2025-01-01',salary:null,mealRecipient:false,sessions:[{id,start:'2025-11-01T08:00Z',
        verifiedAt:'2025-11-01T08:00Z',status:'verified'}]}]}
}
it('menahan neto dan bonus saat tanggal aktif belum lengkap atau masa kerja ganda',()=>{
  const s=sample('1')
  s.person.values.health=150000
  s.missing=Array.from({length:29},(_,i)=>'2025-11-'+String(i+2).padStart(2,'0'))
  const preview=prepare('2025-11','1',s,null)
  expect(preview.result).toBeNull()
  expect(preview.blockers.join(' ')).toContain('29 tanggal')
  expect(preview.draft.lines.map(l=>l.label)).not.toContain('Bonus kesehatan')
  expect(prepare('2025-11','1',{...s,missing:[],mixedService:true},null).result).toBeNull()
})
it('24 siap, hanya satu tertahan oleh lembur yang belum disahkan',()=>{
  const batch=Array.from({length:25},(_,i)=>{
    const src=sample(String(i))
    if(i===7){src.month.values.overtime=10000;src.month.approved=false}
    return prepare('2025-11',String(i),src,null)
  })
  expect(batch.filter(x=>x.result?.net===3000000)).toHaveLength(24)
  expect(batch[7].blockers).toContain('Owner belum mengesahkan komponen')
})
it('menahan sesi terakhir, absensi belum final, keputusan dan urutan bulan',()=>{
  for(const key of ['unfinished','pending','later','drafts'] as const){
    expect(prepare('2025-11','1',{...sample('1'),[key]:true},null).result).toBeNull()
  }
  const s=sample('1')
  s.days[0].sessions[0].status='pending'
  s.days[0].sessions[0].verifiedAt=null
  expect(prepare('2025-11','1',s,null).result).toBeNull()
})
it('kapasitas nol berbeda dari belum diperiksa, pembulatan setelah utang',()=>{
  const s=sample('1')
  s.debts=[{id:'a',kind:'cash',description:'Kasbon',issued:'2025-10-01',balance:10001,due:10001}]
  expect(prepare('2025-11','1',s,null).result).toBeNull()
  expect(prepare('2025-11','1',s,0).result?.plan.remaining).toBe(10001)
  expect(prepare('2025-11','1',s,10001).result).toMatchObject({net:2990000,plan:{remaining:0,rounding:2}})
})
