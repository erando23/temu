import type { Month } from '../import/Reconcile'
import { timeText } from '../schedule/pattern'

type Row=Month['sessions'][number]
export type Person={id:string,name:string,position:string}
type State='empty'|'pending'|'present'|'late'|'missing'|'review'

function attendanceDay(rows:Row[]) {
  const active=rows.filter(s=>!s.retired)
  const verified=active.filter(s=>s.status==='verified')
  const late=verified.some(s=>s.verifiedAt&&Date.parse(s.verifiedAt)>Date.parse(s.lateAfter??s.start))
  const state:State=!active.length?'empty':
    active.some(s=>s.status==='review'||s.status==='pending'&&s.receipt)?'review':
    active.some(s=>s.status==='missing')?'missing':verified.length<active.length?'pending':
    late?'late':'present'
  const detail=active.length>1?verified.length+'/'+active.length:
    verified[0]?.verifiedAt?timeText(verified[0].verifiedAt,verified[0].zone):''
  return {state,detail,rows}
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
    const totals={present:0,late:0,missing:0,review:0}
    for(const {state} of days){
      if(state==='pending'||state==='empty') continue
      totals[state]++
      if(state==='late') totals.present++
    }
    return {...person,days,totals}
  }).sort((a,b)=>a.name.localeCompare(b.name,'id'))
}
