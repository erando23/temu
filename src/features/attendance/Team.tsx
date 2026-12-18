import { useEffect, useState } from 'react'
import type { Receipt } from './Scan'
import type { Props } from '../account/account'
import { localDay, type Session } from '../schedule/session'
import { timeText, hours } from '../schedule/pattern'
import { Issue, type Incident } from './Issue'
import './attendance.css'

const labels={pending:'Bukti tercatat',missing:'Belum ada data',verified:'Terverifikasi',review:'Perlu diperiksa'}
export type TeamRow=Session & {
  name:string,receipt:Receipt|null,incident:Incident|null,state:keyof typeof labels,verifiedAt:string|null,
  risk:'selfie_required'|'location_rejected'|null,observedAt:string|null,hasSelfie:boolean
}
type Board={rows:TeamRow[],history:TeamRow[],serverTime:string}
type Site={id:string,name:string,time_zone:string}

export function summary(receipts:Receipt[],sessions:Session[]) {
  const ids=new Set(receipts.map(r=>r.sessionId))
  const covered=sessions.filter(s=>ids.has(s.id))
  return {people:new Set(covered.map(s=>s.employeeId)).size,sessions:covered.length}
}

export function Team({account,client,now}:Props & {now:Date}) {
  const [sites,setSites]=useState<Site[]>([])
  const [selected,select]=useState(account.outlet_id)
  const [date,choose]=useState('')
  const site=sites.find(o=>o.id===selected)??{id:account.outlet_id,name:account.outlet,time_zone:account.time_zone}
  const day=date||localDay(now,site.time_zone)
  useEffect(()=>{
    if(account.role==='captain') return
    void client.from('outlets').select('id,name,time_zone').order('name').then(({data})=>setSites(data??[]))
  },[client,account.role])
  return <section className="panel team monitor">
    <a href="/">← Beranda</a>
    <h1>Kehadiran tim</h1>
    <div className="slot">
      {sites.length?<label>Outlet<select value={site.id} onChange={e=>select(e.target.value)}>
        {sites.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>:<strong>{site.name}</strong>}
      <label>Tanggal kerja<input type="date" value={day} onChange={e=>choose(e.target.value)}/></label>
      {date&&<button className="plain" onClick={()=>choose('')}>Hari ini</button>}
    </div>
    <a href={'/profil/rekonsiliasi?outlet='+site.id+'&bulan='+day.slice(0,7)}>Tinjau kehadiran</a>
    <BoardView key={site.id+day} client={client} account={account} site={site} day={day}/>
  </section>
}

function BoardView({client,account,site,day}:Pick<Props,'account'|'client'>&{site:Site,day:string}) {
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
  function render(s:TeamRow,retired=false) {
    const at=s.verifiedAt??s.receipt?.receivedAt
    return <article id={'s'+s.id} key={s.id} className="team">
      <div className="team-row">
        <div><h2>{s.name}</h2>
          <p>{s.workDate!==day&&s.workDate+' · '}{hours(s)}</p>
        </div>
        <span data-receipt={s.receipt?.id}>{s.state==='pending'&&!s.receipt?'Sesi belum dimulai':labels[s.state]}</span>
      </div>
      {s.receipt&&<details>
        <summary>QR {timeText(s.receipt.receivedAt,s.zone)}</summary>
        <p className="muted">ID bukti · {s.receipt.id}</p>
        <p className="muted">Diterima server · {s.receipt.receivedAt}</p>
      </details>}
      {s.verifiedAt&&<p>Jam disahkan · {timeText(s.verifiedAt,s.zone)}</p>}
      {at&&Date.parse(at)>Date.parse(s.start)&&
        <p>{s.verifiedAt?'Terlambat':'QR setelah awal sesi · perlu verifikasi'}</p>}
      {s.risk&&s.observedAt&&<p>Perubahan lokasi · {timeText(s.observedAt,s.zone)} · {
        s.risk==='location_rejected'?'QR ditolak, periksa manual':'Periksa selfie dan bukti masuk'}</p>}
      <Issue retired={retired} client={client} account={account} row={s} reload={reload}/>
    </article>
  }
  return <>
    {warning}
    <div className="active-session panel">
      <h2>QR masuk · {count.people} orang · {count.sessions} sesi</h2>
      <p>{new Set(rows.map(r=>r.employeeId)).size} orang dijadwalkan · {rows.length} sesi</p>
    </div>
    <div className="intro">
      <p className="muted">Diperbarui {timeText(data.serverTime,site.time_zone)} · {site.time_zone}</p>
      <button className="plain" onClick={reload}>Perbarui</button>
    </div>
    {alerts.length>0&&<aside role="alert" className="session-row">
      <strong>Aktivitas berisiko · {alerts.length} sesi</strong>
      <p>Periksa perubahan lokasi dan bukti bersama Captain dan Owner.</p>
      {alerts.map(s=><a key={s.id} href={'#s'+s.id}>{s.name} · {hours(s)}</a>)}
    </aside>}
    {!rows.length&&<p>Tidak ada sesi terbit pada tanggal ini.</p>}
    {rows.map(s=>render(s))}
    {history.length>0&&<section className="team" aria-label="Bukti sesi yang diganti">
      <h2>Bukti sesi yang diganti</h2>
      <p className="muted">Periksa bukti pada jam semula. Sesi ini tidak masuk hitungan jadwal aktif.</p>
      {history.map(s=>render(s,true))}
    </section>}
  </>
}
