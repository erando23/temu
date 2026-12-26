import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Props } from '../account/account'
import type { Month } from '../import/Reconcile'
import type { Week } from '../schedule/Today'
import { display } from '../schedule/pattern'
import { summarize } from './summary'

type Totals=ReturnType<typeof summarize>[number]['totals']

export function PersonalHistory({client,account,today,week}:Pick<Props,'client'|'account'>&{today:string,week?:Week}){
  const [totals,setTotals]=useState<Totals|null>()
  const month=today.slice(0,7)
  // Refresh on a changed session or proof, not every time the schedule is polled.
  const revision=week&&JSON.stringify([week.receipts.length,week.outcomes])
  useEffect(()=>{
    if(!revision) return
    let live=true
    void client.rpc('attendance_month',{site:null,month_start:month+'-01'}).then(({data,error})=>{
      if(!live) return
      if(error||!data){setTotals(null);return}
      const rows:Month['sessions']=data.sessions
      const dates=[...new Set(rows.map(r=>r.workDate).filter(day=>day<=today))]
      setTotals(summarize([account],rows,dates)[0].totals)
    })
    return ()=>{live=false}
  },[client,account,month,today,revision])
  return <a className="panel personal-history" href={'/jadwal/riwayat?bulan='+month+'&dari=beranda'}>
    <div className="intro">
      <h2>Riwayat hadir</h2>
      <span>{display(month+'-01',{month:'long',year:'numeric'})}<ChevronRight size={17} aria-hidden/></span>
    </div>
    {totals&&revision?<><div className="session-counts">
      <span><strong>{totals.present}</strong>Hadir</span>
      <span><strong>{totals.late}</strong>Terlambat</span>
      <span><strong>{totals.missing}</strong>Belum tercatat</span>
    </div>
    {totals.absent>0&&<small className="history-review">Tidak absen · {totals.absent} hari</small>}
    {totals.alfa>0&&<small className="history-review">Alfa · {totals.alfa} hari</small>}
    {totals.review>0&&<small className="history-review">{totals.review} hari perlu diperiksa</small>}
    <small>Jumlah hari · Karyawan yang terlambat tetap dihitung hadir</small></>:
      <small>{totals===null||!revision?'Buka riwayat dan bukti masuk':'Memuat ringkasan…'}</small>}
  </a>
}
