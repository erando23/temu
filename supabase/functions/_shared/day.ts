import type {DateKey,Id,Instant,Rp} from './types.ts'
import {milestones} from './reviews.ts'
import {lateCategory} from './timing.ts'

export type Slot={
  id:Id,start:Instant,verifiedAt:Instant|null,lateAfter?:Instant,forgotNumber?:number|null,
  status:'verified'|'alfa'|'half'|'excused'|'pending'|'missing'|'review'|'absent'
}
export type DayInput={
  employeeId:Id,outletId:Id,workDate:DateKey,joined:DateKey,
  kind:'regular'|'long'|'kitchen'|'split'|'off'|'leave',sessions:Slot[],
  exception?:'sick'|'leave'|'early'|'half'|null,pending?:boolean,
  salary:Rp|null,mealRecipient:boolean,overtime?:Rp
}
export type DayResult=Pick<DayInput,'employeeId'|'outletId'|'workDate'>&{
  scheduled:boolean,weight:0|0.5|1,discipline:boolean|null,meal:Rp,overtime:Rp,
  deduction:{numerator:number,denominator:number}|null,reason:string,review:boolean,attendanceFinal:boolean
}
export function settleDay(input:DayInput):DayResult{
  const {employeeId,outletId,workDate,joined,kind,sessions,exception,salary,overtime=0}=input
  const scheduled=kind!=='off'&&workDate>=joined
  const result={employeeId,outletId,workDate,scheduled,overtime}
  const verified=sessions.filter(s=>s.status==='verified')
  const split=kind==='split'
  const hold=(reason:string):DayResult=>({...result,weight:split&&verified.length===1?0.5:0,
    discipline:null,deduction:null,meal:0,reason,review:true,attendanceFinal:false})
  const date=new Date(workDate+'T00:00:00Z')
  if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==workDate||!Number.isSafeInteger(overtime)||overtime<0)
    return hold('Periksa tanggal atau lembur')
  if(input.pending)return hold('Menunggu keputusan')
  const free={numerator:0,denominator:1}
  if(!scheduled||kind==='leave'){
    if(sessions.length||exception)return hold('Sesi tidak sesuai dengan jadwal')
    return {...result,weight:0,meal:0,discipline:!scheduled,deduction:free,review:false,attendanceFinal:true,
      reason:!scheduled?'Di luar jadwal kerja':'Cuti'}
  }
  if(sessions.length!==(split?2:1)||new Set(sessions.map(s=>s.id)).size!==sessions.length||
    sessions.some(s=>s.status!=='verified'&&s.verifiedAt!==null))return hold('Periksa sesi')
  if(verified.some(s=>!s.verifiedAt||!Number.isFinite(Date.parse(s.verifiedAt))||!Number.isFinite(Date.parse(s.start))||
    (s.lateAfter!=null&&!Number.isFinite(Date.parse(s.lateAfter)))||
    (s.forgotNumber!=null&&(!Number.isSafeInteger(s.forgotNumber)||s.forgotNumber<1))))return hold('Periksa waktu masuk')
  const alfa=!exception&&sessions.every(s=>s.status==='alfa')
  const incomplete=split&&!exception&&verified.length===1&&sessions.some(s=>s.status==='half')
  const excused=exception==='leave'||exception==='sick'
  const partial=exception==='early'||exception==='half'
  const validException=excused?sessions.every(s=>s.status==='excused'):
    partial&&verified.length>0&&sessions.every(s=>s.status==='verified'||s.status==='excused')
  if(exception?!validException:!alfa&&!incomplete&&verified.length!==sessions.length)
    return hold('Absensi belum ditetapkan')

  const weight=alfa||excused?0:partial||incomplete?0.5:1
  let late=false,penalty=0
  for(const s of verified){
    const at=s.verifiedAt!
    const delayed=Date.parse(at)>Date.parse(s.lateAfter??s.start)
    const forgot=(s.forgotNumber??0)>=3
    late ||= delayed||forgot
    penalty=Math.max(penalty,forgot?10000:0,delayed?[0,10000,15000][lateCategory(s.start,at)]:0)
  }
  const meal=input.mealRecipient&&weight===1&&kind!=='regular'&&workDate>=milestones(joined,'').meal?15000:0
  const discipline=!late&&(weight===1||exception==='sick')
  const reason=alfa?'Alfa':exception==='sick'?'Sakit dibayar':exception==='leave'?'Izin tidak dibayar':
    incomplete?'Sesi Split belum lengkap':exception==='early'?'Pulang awal':partial?'Izin setengah hari':late?'Terlambat':'Hadir'
  // Preserve fractions until the monthly net is rounded. One deduction per date.
  let deduction:DayResult['deduction']={numerator:penalty,denominator:1}
  if(weight!==1&&exception!=='sick'){
    const days=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate()
    const denominator=weight===0?days:2*days
    const numerator=salary===null?NaN:salary+(weight===0?0:5000*denominator)
    deduction=Number.isSafeInteger(numerator)&&salary!==null&&salary>=0?{numerator,denominator}:null
  }
  return {...result,weight,meal,discipline,reason,deduction,review:deduction===null,attendanceFinal:true}
}
