import type { Id, Instant, DateKey } from '../../../supabase/functions/_shared/types'

export type Theme='Rimbun'|'Senja'
export type Session={
  id:Id, employeeId:Id, outletId:Id, workDate:DateKey, zone:string,
  start:Instant, end:Instant, theme:Theme, version:number, openMinutes?:number
}
export const localDay=(now:Date,zone:string)=>now.toLocaleDateString('sv-SE',{timeZone:zone})

export function sessionAt(sessions:Session[], now:Instant, openMinutes:number):Session|null {
  const time=Date.parse(now)
  const eligible=sessions.filter(s=>Date.parse(s.end)>time && Date.parse(s.start)<=time+(s.openMinutes??openMinutes)*60000)
  // Earlier sessions still in progress take precedence over early check-in.
  return eligible.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))[0] ?? null
}

export function themeAt(sessions:Session[],now:Instant,openMinutes:number,zone:string):Theme {
  const active=sessionAt(sessions,now,openMinutes)
  if (active) return active.theme
  const date=new Date(now)
  const today=localDay(date,zone)
  const sameDay=sessions.filter(s=>s.workDate===today)
  if (sameDay.some(s=>Date.parse(s.start)>+date)) {
    const past=sameDay.filter(s=>Date.parse(s.end)<=+date)
    if (past.length) return past.sort((a,b)=>Date.parse(b.end)-Date.parse(a.end))[0].theme
  }
  const hour=Number(date.toLocaleString('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}))
  return hour<15 ? 'Rimbun' : 'Senja'
}
