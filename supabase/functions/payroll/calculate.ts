import type {DateKey,Period,Rp} from '../_shared/types.ts'
import type {DayResult} from '../_shared/day.ts'
import {milestones,sop} from '../_shared/reviews.ts'
import {healthReport} from '../_shared/health.ts'

export const fixed={salary:'Gaji pokok',transport:'Transport',position:'Tunjangan jabatan',fuel:'Bensin',
  meal:'Uang makan',sop:'Bonus SOP',discipline:'Bonus disiplin',performance:'Bonus performa',health:'Bonus kesehatan'}
export const bpjs={bpjs:'BPJS karyawan',employer:'BPJS pemberi kerja'}
export const monthly={thr:'THR',
  overtime:'Lembur',extra:'Tugas tambahan',fine:'Denda',adjustment:'Penyesuaian Owner'}
export type Rates=Partial<Record<keyof typeof fixed|keyof typeof bpjs,Rp|null>>
export type Inputs=Partial<Record<keyof typeof monthly,Rp|null>>
export type Terms={
  employeeId:string,joined:DateKey,partial:boolean,approved:boolean,sourceVersion:string,drafts:boolean,missing?:string[],mixedService?:boolean,
  stage:'intern'|'probation'|'hold'|'passed'|null,passed:DateKey|null,
  minimum:number|null,points:number,performance:number|null,rates:Rates,inputs:Inputs,reason?:string
}
export type Draft={
  base:number,lines:{label:string,value:number}[],blockers:string[],sourceVersion:string,preDebt:number|null,
  rounded:Rp|null,rounding:number|null,employer:Rp,days:number,calendar:number
}

export function calculate(period:Period,t:Terms,days:DayResult[]):Draft{
  if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Periode tidak valid')
  const first=period+'-01'
  const calendar=new Date(Date.UTC(+period.slice(0,4),+period.slice(5),0)).getUTCDate()
  const blockers=new Set<string>()
  const active=new Map<string,DayResult>()
  for(const d of days){
    if(d.employeeId!==t.employeeId||d.workDate.slice(0,7)!==period||d.workDate<t.joined)continue
    if(active.has(d.workDate))blockers.add('Periksa tanggal yang tercatat dua kali '+d.workDate)
    if(d.review||!d.attendanceFinal)blockers.add('Periksa absensi atau gaji pokok '+d.workDate)
    active.set(d.workDate,d)
  }
  const work=[...active.values()].filter(d=>d.scheduled)
  if(!work.length||work.length>calendar)blockers.add('Periksa jumlah hari kerja')
  if(!t.approved||!t.sourceVersion)blockers.add('Owner belum mengesahkan komponen')
  if(t.drafts)blockers.add('Selesaikan draf jadwal')
  if(t.missing?.length)blockers.add('Jadwal untuk '+t.missing.length+' tanggal belum terbit. Tentukan hari kerja, libur, atau cuti untuk '+t.missing.join(', '))
  if(t.mixedService)blockers.add('Ada dua masa kerja dalam satu bulan. Periksa penempatan.')
  const dates=milestones(t.joined,'',t.passed??undefined)
  const eligible=first>=dates.meal
  const passed=t.stage==='passed'&&dates.bonus!==null&&first>=dates.bonus
  if(t.stage==='passed'&&!t.passed)blockers.add('Tanggal kelulusan belum diisi')
  if(first>=dates.review&&(!t.stage||t.stage==='probation'))blockers.add('Keputusan masa kerja belum tersedia')

  // Common denominator retains half-days and percentages to two decimal places.
  const unit=BigInt(calendar*2*10000)
  const lines:Draft['lines']=[]
  let net=0n
  const decimal=(n:bigint)=>Number(n)/Number(unit)
  function line(label:string,n:bigint){
    net+=n
    lines.push({label,value:decimal(n)})
  }
  function amount(label:string,n:number|null|undefined,signed=false){
    if(n===null)return 0n
    if(n===undefined||!Number.isSafeInteger(n)||Math.abs(n)>1e12||(!signed&&n<0)){
      blockers.add('Periksa '+label.toLowerCase())
      return 0n
    }
    return BigInt(n)*unit
  }
  const {rates,inputs}=t
  const prorate=(n:bigint)=>t.partial||t.joined>first?n*BigInt(Math.min(work.length,calendar))/BigInt(calendar):n
  if(rates.salary==null)blockers.add('Gaji pokok belum diisi')
  const base=prorate(amount(fixed.salary,rates.salary))
  line(fixed.salary,base)
  if(eligible){
    for(const k of ['transport','position','fuel'] as const){
      if(rates[k]!==null)line(fixed[k],prorate(amount(fixed[k],rates[k])))
    }
    if(rates.meal===undefined)blockers.add('Tentukan penerima uang makan')
    if(rates.meal===15000)line(fixed.meal,amount(fixed.meal,work.reduce((n,d)=>n+d.meal,0)))
    else if(rates.meal!=null)blockers.add('Periksa tarif uang makan')
  }
  if(passed){
    const percent=(key:'sop'|'performance'|'discipline',factor:number|null)=>{
      if(rates[key]===null)return
      if(factor===null||!Number.isFinite(factor)||factor<0||factor>100||Number(factor.toFixed(2))!==factor){
        blockers.add('Periksa evaluasi '+fixed[key]);return
      }
      line(fixed[key],amount(fixed[key],rates[key])*BigInt(Math.round(factor*100))/10000n)
    }
    percent('sop',t.minimum===null?null:sop(t.points,t.minimum))
    percent('performance',t.performance)
    percent('discipline',work.every(d=>d.discipline)?100:0)
  }
  if(first>=dates.health&&rates.health!==null){
    const report=healthReport(t.employeeId,period,t.joined,work,rates.health??null,t.drafts,t.missing,t.mixedService)
    if(report.bonus==='review')report.issues.forEach(i=>blockers.add(i))
    else line(fixed.health,amount(fixed.health,report.bonus))
  }
  let deduction=0n
  for(const d of work){
    const cut=d.deduction
    if(!cut||!Number.isSafeInteger(cut.numerator)||cut.numerator<0||![1,calendar,calendar*2].includes(cut.denominator)){
      blockers.add('Periksa potongan '+d.workDate);continue
    }
    deduction+=BigInt(cut.numerator)*unit/BigInt(cut.denominator)
  }
  line('Potongan kehadiran',-deduction)
  if(rates.bpjs!=null)line(bpjs.bpjs,-amount(bpjs.bpjs,rates.bpjs))
  const employer=decimal(amount(bpjs.employer,rates.employer??null))
  const dailyOvertime=work.reduce((n,d)=>n+d.overtime,0)
  if(dailyOvertime&&inputs.overtime!=null)blockers.add('Periksa lembur yang tercatat dua kali')
  if(inputs.adjustment&&!t.reason?.trim())blockers.add('Alasan penyesuaian wajib diisi')
  for(const key of Object.keys(monthly) as (keyof Inputs)[]){
    const value=key==='overtime'&&dailyOvertime?dailyOvertime:inputs[key]
    if(!eligible&&(key==='overtime'||key==='extra')){
      if(value)blockers.add('Periksa '+monthly[key]+' pada bulan pertama')
      continue
    }
    if(value===null)continue
    const sign=key==='fine'?-1n:1n
    line(monthly[key],sign*amount(monthly[key],value,key==='adjustment'))
  }
  if(net<0n)blockers.add('Periksa hasil yang bernilai negatif')
  const step=unit*1000n
  const rounded=blockers.size?null:((net+step-1n)/step)*step
  return {base:decimal(base),days:work.length,calendar,lines,employer,blockers:[...blockers],
    sourceVersion:t.sourceVersion,preDebt:blockers.size?null:decimal(net),
    rounded:rounded===null?null:decimal(rounded),rounding:rounded===null?null:decimal(rounded-net)}
}
