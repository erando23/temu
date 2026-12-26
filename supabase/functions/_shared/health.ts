import type {DateKey,Id,Period,Rp} from './types.ts'
import type {DayResult} from './day.ts'
import {milestones,monthOf} from './reviews.ts'

const reachesTarget=(days:number,full:number,half:number)=>5*(2*full+half)>=8*days

export function health(month:number,days:number,full:number,half:number,amount:Rp|null):Rp|'review'{
  if(![month,days,full,half].every(Number.isSafeInteger)||month<1||days<1||days>31||
    full<0||half<0||full+half>days)return 'review'
  if(month<10||!reachesTarget(days,full,half))return 0
  return amount===null||!Number.isSafeInteger(amount)||amount<0?'review':amount
}

export function healthReport(employeeId:Id,period:Period,joined:DateKey,rows:DayResult[],amount:Rp|null,drafts=false,missing:string[]=[],mixedService=false){
  const dates=new Map<DateKey,DayResult>()
  const issues=new Set<string>()
  if(missing.length)issues.add('Jadwal untuk '+missing.length+' tanggal belum terbit. Tentukan hari kerja, libur, atau cuti untuk '+missing.join(', '))
  if(mixedService)issues.add('Ada dua masa kerja dalam satu bulan. Periksa penempatan.')
  if(drafts)issues.add('Selesaikan draf jadwal')
  for(const row of rows){
    if(row.employeeId!==employeeId||row.workDate.slice(0,7)!==period||row.workDate<joined)continue
    const previous=dates.get(row.workDate)
    if(previous&&(previous.outletId!==row.outletId||previous.weight!==row.weight||previous.scheduled!==row.scheduled))
      issues.add('Jadwal bentrok pada '+row.workDate)
    if(!row.attendanceFinal)issues.add('Periksa absensi '+row.workDate)
    dates.set(row.workDate,row)
  }
  const work=[...dates.values()].filter(d=>d.scheduled)
  const days=work.length,full=work.filter(d=>d.weight===1).length,half=work.filter(d=>d.weight===0.5).length
  const start=milestones(joined,'').health
  const eligible=period+'-01'>=start
  const value=eligible?health(monthOf(joined,period),days,full,half,amount):0
  if(!days)issues.add('Belum ada hari kerja terjadwal')
  else if(value==='review'&&!issues.size)issues.add('Periksa nominal bonus kesehatan')
  const bonus:Rp|'review'=issues.size?'review':value
  return {days,full,half,start,bonus,issues:[...issues],ratio:days?(full+half/2)/days:null,
    reason:issues.size?'Perlu diperiksa':!eligible?'Periode bonus kesehatan belum dimulai':!reachesTarget(days,full,half)?'Kehadiran di bawah 80%':'Memenuhi syarat'}
}
