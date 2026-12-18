import type { DateKey, Id } from '../../../supabase/functions/_shared/types'
import type { Session, Theme } from './session'

export const kinds={regular:'Reguler',long:'Full',split:'Split shift',off:'Hari libur',leave:'Cuti'}
export type Shift={kind:keyof typeof kinds,sessions:{start:string,end:string,theme:Theme}[]}
export type Day={
  id:Id, person:Id, day:DateKey, kind:Shift['kind'], sessions:Session[], status:'draft'|'published',
  version:number, zone:string, outlet:string
}
export function shiftName(day:Day) {
  if (day.kind==='regular') return day.sessions[0]?.theme==='Senja'?'Shift malam':'Shift pagi'
  return kinds[day.kind]
}
export const display=(day:DateKey,options:Intl.DateTimeFormatOptions={day:'numeric',month:'short'})=>
  new Date(day).toLocaleDateString('id-ID',{...options,timeZone:'UTC'})
export const clock=(instant:string,zone:string)=>new Date(instant).toLocaleTimeString('en-GB',{
  timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23',
})
export const timeText=(instant:string,zone:string)=>clock(instant,zone).replace(':','.')
const endTime=(s:Session)=>clock(s.end,s.zone).replace(/^00:00$/,'24:00')
export function hours(s:Session) {
  const from=clock(s.start,s.zone), to=endTime(s)
  return (from+'–'+to).replaceAll(':','.')+(to<from?' (+1 hari)':'')
}
export const offset=(date:DateKey,n:number)=>new Date(+new Date(date)+n*86400000).toISOString().slice(0,10)
export const monday=(date:DateKey)=>offset(date,-((new Date(date).getUTCDay()+6)%7))
export const weekdays=['Sen','Sel','Rab','Kam','Jum','Sab','Min']
export function asShift(d:Day):Shift {
  return {kind:d.kind,sessions:d.sessions.map(s=>({
    start:clock(s.start,s.zone),end:endTime(s),theme:s.theme,
  }))}
}

type Options={
  staff:{id:Id,position:string}[], person:string, position:string,
  start:DateKey, weekdays:number[], weeks:number, reason:string, days:Day[]
}

export function plan(o:Options, cycle:Shift[]) {
  const people=o.staff.filter(p=>(!o.position || p.position===o.position) && (!o.person || p.id===o.person))
  return people.flatMap(({id:person})=>Array.from({length:o.weeks},(_,week)=>week).flatMap(week=>
    o.weekdays.map(index=>{
      const day=offset(o.start,index+7*week)
      const existing=o.days.filter(d=>d.day===day && d.person===person)
      return {person,day,reason:o.reason,expected:existing.at(-1)?.id,...cycle[week%cycle.length]}
    })
  ))
}
