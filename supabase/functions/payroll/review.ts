import {settleDay,type DayInput} from '../_shared/day.ts'
import {calculate,type Terms} from './calculate.ts'
import {planDebt,type Due} from './allocate.ts'

export type Source={
  missing:string[],mixedService:boolean,joined:string,partial:boolean,sourceVersion:string,drafts:boolean,days:DayInput[],
  job:{values:Terms['rates']},person:{values:Terms['rates']},
  month:{approved?:boolean,values:Terms['inputs'],reason?:string},
  evaluation:Pick<Terms,'stage'|'passed'|'minimum'|'points'|'performance'>,
  debts:(Due&{description:string})[],finalMonth:boolean
}
export type Closing=Source&{unfinished:boolean,later:boolean,pending:boolean,rules:string,revision?:string}
export function review(period:string,employeeId:string,data:Source,capacity:number|null){
  const rates={...data.job.values,...data.person.values}
  const terms:Terms={employeeId,joined:data.joined,partial:data.partial,approved:data.month.approved===true,
    sourceVersion:data.sourceVersion,drafts:data.drafts,missing:data.missing,mixedService:data.mixedService,...data.evaluation,rates,
    inputs:data.month.values,reason:data.month.reason}
  const days=data.days.map(d=>settleDay({...d,joined:data.joined,salary:rates.salary??null,mealRecipient:rates.meal===15000}))
  const draft=calculate(period,terms,days)
  const plan=planDebt(draft.preDebt,capacity,data.debts,data.finalMonth)
  return {draft,plan,terms}
}
export function prepare(period:string,id:string,src:Closing,capacity:number|null){
  const {draft,plan}=review(period,id,src,capacity)
  const blockers=[...draft.blockers]
  if(!Array.isArray(src.missing)||typeof src.mixedService!=='boolean')blockers.push('Muat ulang hasil pemeriksaan kelengkapan jadwal.')
  if(src.unfinished)blockers.push('Bulan atau sesi terakhir belum berakhir.')
  if(src.pending)blockers.push('Selesaikan pengajuan dan koreksi yang tertunda.')
  if(src.later)blockers.push('Periksa urutan periode atau selesaikan revisi bulan sebelumnya.')
  if(!plan&&draft.preDebt!==null)blockers.push('Periksa batas potongan dan saldo.')
  const result=plan&&!blockers.length?{net:plan.rounded,lines:draft.lines,plan,capacity,
    employer:draft.employer,days:draft.days,calendar:draft.calendar,preDebt:draft.preDebt}:null
  return {result,blockers,draft}
}
