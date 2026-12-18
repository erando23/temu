import { useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleDashed, Clock3, CircleAlert, RefreshCw } from 'lucide-react'
import type { Receipt } from './Scan'
import type { Props } from '../account/account'
import { localDay, type Session } from '../schedule/session'
import { timeText, hours, offset, display } from '../schedule/pattern'
import { Issue, type Incident } from './Issue'
import './attendance.css'

const labels={pending:'Bukti tercatat',missing:'Belum ada data',verified:'Terverifikasi',review:'Perlu diperiksa'}
const icons={verified:CircleCheck,missing:CircleDashed,pending:Clock3,review:CircleAlert}
export type TeamRow=Session & {
  lateAfter?:string,name:string,receipt:Receipt|null,incident:Incident|null,state:keyof typeof labels,verifiedAt:string|null,
  risk:'selfie_required'|'location_rejected'|null,observedAt:string|null,hasSelfie:boolean
}
type Board={rows:TeamRow[],history:TeamRow[],serverTime:string}
type Site={id:string,name:string,time_zone:string}

export function summary(receipts:Receipt[],sessions:Session[]) {
  const ids=new Set(receipts.map(r=>r.sessionId))
  const covered=sessions.filter(s=>ids.has(s.id))
  return {people:new Set(covered.map(s=>s.employeeId)).size,sessions:covered.length}
}

type Filter='all'|'missing'|'review'|'late'
export function Team({account,client,now,initialDate,outlet,initialFilter}:Props & {
  now:Date,initialDate?:string,outlet?:string|null,initialFilter?:string|null
}) {
  const filter=(initialFilter==='missing'||initialFilter==='review'||initialFilter==='late')?initialFilter:'all'
  const [sites,setSites]=useState<Site[]>([])
  const [selected,select]=useState(account.role==='captain'?account.outlet_id:outlet||account.outlet_id)
  const [date,choose]=useState(initialDate??'')
  const site=sites.find(o=>o.id===selected)??{id:account.outlet_id,name:account.outlet,time_zone:account.time_zone}
  const today=localDay(now,site.time_zone)
  const day=date||today
  useEffect(()=>{
    if(account.role==='captain') return
    void client.from('outlets').select('id,name,time_zone').order('name').then(({data})=>setSites(data??[]))
  },[client,account.role])
  return <section className="panel team monitor">
    <div className="intro">
      <h1>Kehadiran tim</h1>
      {account.role==='captain'?<a href="/profil/tim">Karyawan</a>:<a href={'/profil/rekonsiliasi?outlet='+site.id+'&tanggal='+day}>Rekap absensi</a>}
      {sites.length?<label>Outlet<select value={site.id} onChange={e=>select(e.target.value)}>
        {sites.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>:<strong className="muted">{site.name}</strong>}
    </div>
    <div className="day-nav">
      <button className="plain" aria-label="Hari sebelumnya" onClick={()=>choose(offset(day,-1))}><ChevronLeft/></button>
      <input aria-label="Tanggal kerja" type="date" value={day} onChange={e=>choose(e.target.value)}/>
      <button className="plain" aria-label="Hari berikutnya" onClick={()=>choose(offset(day,1))}><ChevronRight/></button>
      <button className="plain" disabled={day===today&&!date} onClick={()=>choose('')}>Hari ini</button>
    </div>
    <BoardView key={site.id+day} initialFilter={filter} client={client} account={account} site={site} day={day}/>
    {account.role==='captain'&&<a href={'/profil/rekonsiliasi?outlet='+site.id+'&tanggal='+day}>Tinjau dan koreksi jam</a>}
  </section>
}

function BoardView({client,account,site,day,initialFilter}:Pick<Props,'account'|'client'>&{site:Site,day:string,initialFilter:Filter}) {
  const [notice,setNotice]=useState('')
  const [filter,setFilter]=useState(initialFilter)
  const [data,setData]=useState<Board>()
  const [version,update]=useState(0)
  const [failed,setFailed]=useState(false)
  const reload=()=>update(v=>v+1)
  useEffect(()=>{
    let cancelled=false,sequence=0
    async function load() {
      const request=++sequence
      const result=await client.functions.invoke<Board>('team-status',{body:{site:site.id,day},timeout:15000})
      if(cancelled||request!==sequence) return
      setFailed(!!result.error||!result.data)
      // A failed refresh must not unmount an open report. Drop it on access denial.
      if(result.error&&(!result.response||result.response.status>=500)) return
      if(result.error) setNotice('')
      setData(result.data??undefined)
    }
    function wake(){ if(!document.hidden) void load() }
    const timer=setInterval(wake,30000)
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('online',wake)
    void load()
    return ()=>{
      cancelled=true
      clearInterval(timer)
      document.removeEventListener('visibilitychange',wake)
      window.removeEventListener('online',wake)
    }
  },[client,site.id,day,version])
  const warning=failed&&<><p role="alert">{data?'Pembaruan gagal. Data terakhir masih ditampilkan.':'Kehadiran gagal dimuat. Periksa koneksi atau akses outlet.'}</p>
    <button className="primary" onClick={reload}>Coba lagi</button></>
  if(!data) return warning||<p role="status">Memuat kehadiran…</p>
  const {rows,history}=data
  const count=summary(rows.flatMap(s=>s.receipt?[s.receipt]:[]),rows)
  const alerts=[...rows,...history].filter(r=>r.risk&&r.state==='review')
  const needsCheck=(s:TeamRow)=>s.state==='review'||s.incident?.approved===null
  const lateArrival=(s:TeamRow)=>!needsCheck(s)&&s.state==='verified'&&!!s.verifiedAt&&Date.parse(s.verifiedAt)>Date.parse(s.lateAfter??s.start)
  const matches=(s:TeamRow)=>filter==='all'||(filter==='review'?needsCheck(s):filter==='late'?lateArrival(s):s.state==='missing'&&!needsCheck(s))
  const filters=[
    ['all','Semua',rows.length],
    ['missing','Belum',rows.filter(s=>s.state==='missing'&&!needsCheck(s)).length],
    ['review','Periksa',rows.filter(needsCheck).length],
    ['late','Terlambat',rows.filter(lateArrival).length],
  ] as const
  function render(s:TeamRow,retired=false) {
    const at=s.verifiedAt??s.receipt?.receivedAt
    const state=needsCheck(s)?'review':s.state
    const Icon=icons[state]
    const late=at&&Date.parse(at)>Date.parse(s.lateAfter??s.start)
    const status=s.incident?.approved===null?'Menunggu Owner':
      state==='pending'&&!s.receipt?'Sesi belum dimulai':labels[state]
    return <article id={'s'+s.id} key={s.id} hidden={!retired&&!matches(s)}>
      <details className="check-row">
        <summary>
          <Icon data-state={state} size={21} aria-hidden/>
          <span><strong>{s.name}</strong>
            <small>{s.workDate!==day&&display(s.workDate)+' · '}{hours(s)}</small>
          </span>
          <span data-state={state} data-receipt={s.receipt?.id}>
            {at&&<b>{timeText(at,s.zone)}</b>}
            <small>{status}</small>
            {late&&s.verifiedAt&&<small className="late">Terlambat</small>}
          </span>
          <ChevronDown size={16} aria-hidden/>
        </summary>
        <div className="check-detail">
          {s.receipt&&<details>
            <summary>QR {timeText(s.receipt.receivedAt,s.zone)}</summary>
            <p className="muted">ID bukti · {s.receipt.id}</p>
            <p className="muted">Diterima server · {s.receipt.receivedAt}</p>
          </details>}
          {s.verifiedAt&&<p>Jam disahkan · {timeText(s.verifiedAt,s.zone)}</p>}
          {late&&!s.verifiedAt&&<p>QR melewati toleransi · perlu verifikasi</p>}
          {s.risk&&s.observedAt&&<p>Perubahan lokasi · {timeText(s.observedAt,s.zone)} · {
            s.risk==='location_rejected'?'QR ditolak, periksa manual':'Periksa selfie dan bukti masuk'}</p>}
          <Issue retired={retired} client={client} account={account} row={s} reload={()=>{
            setNotice(s.name+(s.incident?' · Keputusan tersimpan':' · Absen manual terkirim ke Owner'))
            reload()
          }}/>
        </div>
      </details>
    </article>
  }
  return <>
    {warning}
    <div className="daily-total">
      <div><strong>QR · {count.people} orang · {count.sessions} sesi</strong>
        <p>{new Set(rows.map(r=>r.employeeId)).size} orang dijadwalkan · {rows.length} sesi</p>
      </div>
      <button className="plain" aria-label="Perbarui" title={site.time_zone} onClick={reload}><RefreshCw size={17}/>{timeText(data.serverTime,site.time_zone)}</button>
    </div>
    {rows.length>0&&<div className="check-filters" role="group" aria-label="Filter sesi">
      {filters.map(([key,label,total])=><button key={key} aria-pressed={filter===key}
        onClick={()=>{setFilter(key);setNotice('')}}>{label} {total}</button>)}
    </div>}
    {notice&&<p role="status" className="muted">{notice}</p>}
    {alerts.length>0&&<aside role="alert" className="session-row">
      <strong>Aktivitas berisiko · {alerts.length} sesi</strong>
      <p>Periksa perubahan lokasi dan bukti bersama Captain dan Owner.</p>
      {alerts.map(s=><a key={s.id} onClick={()=>setFilter('all')} href={'#s'+s.id}>{s.name} · {hours(s)}</a>)}
    </aside>}
    {!rows.length&&<p>Tidak ada sesi terbit pada tanggal ini.</p>}
    {rows.length>0&&!rows.some(matches)&&<p role="status">Tidak ada sesi yang cocok.</p>}
    <div>{rows.map(s=>render(s))}</div>
    {history.length>0&&<section className="team" aria-label="Bukti sesi yang diganti">
      <h2>Bukti sesi yang diganti</h2>
      <p className="muted">Periksa bukti pada jam semula. Sesi ini tidak masuk hitungan jadwal aktif.</p>
      {history.map(s=>render(s,true))}
    </section>}
  </>
}
