import {displayText} from '../../app/displayText'
import type { Month } from '../import/Reconcile'
import { timeText } from '../schedule/pattern'

type Row=Month['sessions'][number]
export type Person={id:string,name:string,position:string}
type State='excused'|'empty'|'pending'|'present'|'late'|'absent'|'missing'|'review'|'alfa'

export type Punctuality={late?:boolean,forgotNumber?:number|null,lateAfter?:string}
export const forgotRule='Untuk dua kejadian pertama dalam sebulan, status mengikuti jam masuk. Mulai kejadian ketiga pada bulan yang sama, lupa absen dihitung terlambat meski Anda datang tepat waktu.'
export function isLate(s:Punctuality & {start:string,verifiedAt:string|null}){
  return s.late??((s.forgotNumber??0)>=3||!!s.verifiedAt&&Date.parse(s.verifiedAt)>Date.parse(s.lateAfter??s.start))
}

function attendanceDay(rows:Row[]) {
  const active=rows.filter(s=>!s.retired)
  const verified=active.filter(s=>s.status==='verified')
  const exception=active.find(s=>s.exception)?.exception
  const resolution=active.find(s=>s.resolution)?.resolution
  const partial=resolution?.outcome==='half'||(active.length===2&&verified.length===1&&active.some(s=>s.status==='absent'))
  const half=partial||exception?.includes('0,5')
  const required=active.filter(s=>s.status!=='excused')
  const late=verified.some(isLate)
  const state:State=resolution?.final?(resolution.outcome==='alfa'?'alfa':late?'late':'present'):
    !active.length?'empty':!required.length?'excused':
    active.some(s=>s.status==='review'||s.status==='pending'&&s.receipt)?'review':
    active.some(s=>s.status==='absent')?(verified.length?'review':'absent'):
    active.some(s=>s.status==='missing')?'missing':verified.length<required.length?'pending':
    late?'late':'present'
  const detail=exception?displayText(exception):(active.length>1?verified.length+'/'+active.length:
    verified[0]?.verifiedAt?timeText(verified[0].verifiedAt,verified[0].zone):'')
  return {state,detail,rows,half,partial,resolution,late}
}

export function summarize(people:Person[],rows:Row[],dates:string[]) {
  const groups=new Map<string,Row[]>()
  for(const row of rows){
    const key=row.employeeId+row.workDate
    if(!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(row)
  }
  return people.map(person=>{
    const days=dates.map(day=>({day,...attendanceDay(groups.get(person.id+day)??[])}))
    const totals={present:0,late:0,absent:0,missing:0,review:0,alfa:0}
    for(const {state,half,partial,late} of days){
      if(partial&&state==='review'){
        totals.present+=0.5
        if(late) totals.late++
      }
      if(state==='pending'||state==='empty'||state==='excused') continue
      if(state==='present'||state==='late') totals.present+=half?0.5:1
      if(state!=='present') totals[state]++
    }
    return {...person,days,totals}
  }).sort((a,b)=>a.name.localeCompare(b.name,'id'))
}
