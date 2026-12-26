import {displayText} from '../../app/displayText'
import { isLate, type Punctuality } from './summary'
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleDashed, Clock3, CircleAlert, RefreshCw, Coffee, Search } from 'lucide-react'
import type { Receipt } from './Scan'
import type { Props } from '../account/account'
import { localDay, type Session } from '../schedule/session'
import { timeText, hours, offset, display } from '../schedule/pattern'
import { Issue, type Incident } from './Issue'
import './attendance.css'

const labels={alfa:'Alfa',half:'Split 0,5 hari',excused:'Izin disetujui',absent:'Tidak absen',pending:'Bukti tercatat',missing:'Belum absen',verified:'Sudah absen',review:'Perlu diperiksa'}
const icons={alfa:CircleAlert,half:Clock3,excused:Coffee,absent:CircleAlert,verified:CircleCheck,missing:CircleDashed,pending:Clock3,review:CircleAlert}
type Person={employeeId:string,name:string,position?:string}
export type TeamRow=Session & Person & Punctuality & {
  exception?:string,canReview?:boolean,canReport?:boolean,receipt:Receipt|null,incident:Incident|null,state:keyof typeof labels,verifiedAt:string|null,
  risk:'selfie_required'|'location_rejected'|null,observedAt:string|null,hasSelfie:boolean
}
type Board={rows:TeamRow[],history:TeamRow[],daysOff?:Person[],serverTime:string}
type Site={id:string,name:string,time_zone:string}

export function summary(receipts:Receipt[],sessions:Session[]) {
  const ids=new Set(receipts.map(r=>r.sessionId))
  const covered=sessions.filter(s=>ids.has(s.id))
  return {people:new Set(covered.map(s=>s.employeeId)).size,sessions:covered.length}
}

export function attendanceStatus(s:TeamRow) {
  if(s.incident?.approved===null) return 'review'
  if(s.state==='verified'&&isLate(s)) return 'late'
  return s.state
}

type Filter='alfa'|'half'|'excused'|'all'|'absent'|'verified'|'missing'|'review'|'late'|'off'
const statusFilters=[
  ['alfa','Alfa',CircleAlert],['half','Split 0,5',Clock3],
  ['verified','Sudah absen',CircleCheck],['missing','Belum absen',CircleDashed],
  ['absent','Tidak absen',CircleAlert],['late','Terlambat',Clock3],['off','Libur',Coffee],['excused','Izin',Coffee],
] as const

export function Team({account,client,now,initialDate,outlet,initialFilter}:Props & {
  now:Date,initialDate?:string,outlet?:string|null,initialFilter?:string|null
}) {
  const captain=account.role==='captain'
  const [filter,setFilter]=useState<Filter>(initialFilter==='absent'||initialFilter==='missing'||initialFilter==='review'||initialFilter==='late'||
    initialFilter==='verified'||initialFilter==='off'?initialFilter:'all')
  const [sites,setSites]=useState<Site[]>()
  const [selected,select]=useState(outlet||account.outlet_id)
  const [date,choose]=useState(initialDate??'')
  const [retry,refresh]=useState(0)
  useEffect(()=>{
    if(captain) return
    let cancelled=false
    void client.from('outlets').select('id,name,time_zone').order('name').then(({data})=>{
      if(!cancelled) setSites(data??[])
    })
    return ()=>{cancelled=true}
  },[client,captain,retry])
  if(!captain&&!sites) return <p role="status">Memuat outlet…</p>
  if(!captain&&!sites?.length) return <section className="panel team">
    <p role="alert">Daftar outlet tidak tersedia. Periksa koneksi atau akses.</p>
    <button className="primary" onClick={()=>{setSites(undefined);refresh(v=>v+1)}}>Coba lagi</button>
  </section>
  const site=captain?
    {id:account.outlet_id,name:account.outlet,time_zone:account.time_zone}:
    sites!.find(o=>o.id===selected)??sites!.find(o=>o.id===account.outlet_id)??sites![0]
  const today=localDay(now,site.time_zone)
  const day=date||today
  return <section className="panel team monitor daily-monitor">
    <div className="intro">
      <h1>Kehadiran tim</h1>
      {captain?<a href="/profil/tim">Karyawan</a>:<a href={'/profil/rekonsiliasi?outlet='+site.id+'&tanggal='+day}>Rekap absensi</a>}
      {captain&&<strong className="muted">{site.name}</strong>}
    </div>
    {!captain&&sites&&<div className="daily-outlet">
      <label>Outlet<select value={site.id} onChange={e=>select(e.target.value)}>
        {sites.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>
      {sites.length>1&&<button className="plain" aria-label="Outlet berikutnya"
        onClick={()=>select(sites[(sites.indexOf(site)+1)%sites.length].id)}><ChevronRight aria-hidden/></button>}
    </div>}
    <div className="day-nav">
      <button className="plain" aria-label="Hari sebelumnya" onClick={()=>choose(offset(day,-1))}><ChevronLeft/></button>
      <input aria-label="Tanggal kerja" type="date" value={day} onChange={e=>choose(e.target.value)}/>
      <button className="plain" aria-label="Hari berikutnya" onClick={()=>choose(offset(day,1))}><ChevronRight/></button>
      <button className="plain" disabled={day===today&&!date} onClick={()=>choose('')}>Hari ini</button>
    </div>
    <BoardView key={site.id+day} filter={filter} setFilter={setFilter} client={client} account={account} site={site} day={day}/>
    {captain&&<a href={'/profil/rekonsiliasi?outlet='+site.id+'&tanggal='+day}>Tinjau dan koreksi jam</a>}
  </section>
}

function BoardView({client,account,site,day,filter,setFilter}:Pick<Props,'account'|'client'>&{
  site:Site,day:string,filter:Filter,setFilter:(key:Filter)=>void
}) {
  const [search,setSearch]=useState('')
  const [notice,setNotice]=useState('')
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
  const warning=failed&&<><p role="alert">{data?'Gagal memperbarui data. Temu masih menampilkan data terakhir.':'Gagal memuat kehadiran. Periksa koneksi atau hak akses outlet.'}</p>
    <button className="primary" onClick={reload}>Coba lagi</button></>
  if(!data) return warning||<p role="status">Memuat kehadiran…</p>
  const {rows,history,daysOff=[]}=data
  const count=account.role==='captain'?null:summary(rows.flatMap(s=>s.receipt?[s.receipt]:[]),rows)
  const alerts=[...rows,...history].filter(r=>r.risk&&r.state==='review')
  const totals={alfa:0,half:0,excused:0,verified:0,absent:0,missing:0,review:0,late:0,pending:0,off:daysOff.length}
  let upcoming=0
  const people=new Set<string>()
  const present=new Set<string>()
  for(const row of rows){
    const status=attendanceStatus(row)
    totals[status]++
    if(status==='pending'&&!row.receipt) upcoming++
    people.add(row.employeeId)
    if(status==='verified'||status==='late') present.add(row.employeeId)
  }
  totals.verified+=totals.late
  const searchable=people.size+daysOff.length>8||!!search
  const term=search.trim().toLocaleLowerCase('id')
  const found=(s:Person)=>(s.name+' '+(s.position??'')).toLocaleLowerCase('id').includes(term)
  function matches(s:TeamRow){
    const status=attendanceStatus(s)
    return found(s)&&(filter==='all'||filter===status||(filter==='verified'&&status==='late'))
  }
  const off=filter==='all'||filter==='off'?daysOff.filter(found):[]
  const empty=!rows.length&&!daysOff.length
  function selectFilter(key:Filter){
    setFilter(key===filter?'all':key)
    setNotice('')
  }
  function render(s:TeamRow,retired=false) {
    const at=s.verifiedAt??s.receipt?.receivedAt
    const state=attendanceStatus(s)
    const Icon=state==='late'?Clock3:icons[state]
    const status=state==='excused'?displayText(s.exception ?? ''):s.incident?.approved===null?'Menunggu persetujuan':state==='late'?'Terlambat':
      state==='pending'&&!s.receipt?'Sesi belum dimulai':labels[state]
    return <article id={'s'+s.id} key={s.id} hidden={!retired&&!matches(s)}>
      <details className="check-row">
        <summary>
          <Icon data-state={state} size={21} aria-hidden/>
          <span><strong>{s.name}</strong>
            {s.position&&<small>{s.position}</small>}
            <small>{s.workDate!==day&&display(s.workDate)+' · '}{hours(s)}</small>
          </span>
          <span data-state={state} data-receipt={s.receipt?.id}>
            {at&&<b>{timeText(at,s.zone)}</b>}
            <small>{status}</small>
          </span>
          <ChevronDown size={16} aria-hidden/>
        </summary>
        <div className="check-detail">
          {s.exception&&<p>{displayText(s.exception)}</p>}
          {s.forgotNumber&&<p>Lupa absen ke-{s.forgotNumber} bulan ini{s.forgotNumber>=3&&' · Dihitung terlambat'}</p>}
          {s.receipt&&<details>
            <summary>QR {timeText(s.receipt.receivedAt,s.zone)}</summary>
            <p>Lokasi absen · {s.receipt.outlet}</p>
            <p className="muted">ID bukti · {s.receipt.id}</p>
            <p className="muted">Diterima oleh server · {s.receipt.receivedAt}</p>
          </details>}
          {s.verifiedAt&&<p>Jam disahkan · {timeText(s.verifiedAt,s.zone)}</p>}
          {at&&!s.verifiedAt&&Date.parse(at)>Date.parse(s.lateAfter??s.start)&&<p>QR melewati batas toleransi · Perlu verifikasi</p>}
          {s.risk&&s.observedAt&&<p>Perubahan lokasi · {timeText(s.observedAt,s.zone)} · {
            s.risk==='location_rejected'?'QR ditolak · Periksa secara manual':'Periksa swafoto dan bukti masuk'}</p>}
          <Issue retired={retired} client={client} account={account} row={s} reload={()=>{
            setNotice(s.name+(s.incident?' · Keputusan tersimpan':' · Absen manual terkirim'))
            reload()
          }}/>
        </div>
      </details>
    </article>
  }
  return <>
    {warning}
    <div className="daily-total">
      <div><strong>{people.size?present.size+' dari '+people.size+' orang hadir':daysOff.length?daysOff.length+' orang libur':'Tidak ada sesi kerja'}</strong>
        <p>Jadwal disetujui · {rows.length} sesi kerja</p>
      </div>
      <button className="plain" aria-label="Perbarui" title={site.time_zone} onClick={reload}><RefreshCw size={17}/>{timeText(data.serverTime,site.time_zone)}</button>
    </div>
    {!empty&&<>
      <div className="daily-filters" role="group" aria-label="Status absensi tim">
        {statusFilters.filter(([key])=>!['alfa','half','absent','excused'].includes(key)||totals[key]||filter===key).map(([key,label,Icon])=><button key={key} data-state={key} aria-pressed={filter===key} onClick={()=>selectFilter(key)}>
          <Icon aria-hidden size={17}/><span>{label}</span><strong>{totals[key]}</strong>
        </button>)}
      </div>
      <div className="daily-tools">
        <button aria-pressed={filter==='all'} onClick={()=>selectFilter('all')}>Semua</button>
        {(totals.review>0||filter==='review')&&<button aria-pressed={filter==='review'} onClick={()=>selectFilter('review')}>Perlu diperiksa · {totals.review}</button>}
        {searchable&&<label className="people-search"><Search size={16} aria-hidden/>
          <input type="search" aria-label="Cari nama atau jabatan" placeholder="Cari tim" value={search} onChange={e=>setSearch(e.target.value)}/>
        </label>}
        {totals.late>0?<small className="muted">Kehadiran dihitung per sesi. Karyawan yang terlambat tetap dihitung hadir.</small>:
          !searchable&&<small className="muted">{upcoming?upcoming+' sesi belum dimulai':rows.length?'Ketuk nama untuk melihat rincian sesi.':'Tidak ada sesi kerja.'}</small>}
      </div>
    </>}
    {notice&&<p role="status" className="muted">{notice}</p>}
    {alerts.length>0&&<aside role="alert" className="session-row">
      <strong>Aktivitas berisiko · {alerts.length} sesi</strong>
      <p>Periksa perubahan lokasi dan bukti bersama Captain dan Owner.</p>
      {alerts.map(s=><a key={s.id} onClick={()=>{setFilter('all');setSearch('')}} href={'#s'+s.id}>{s.name} · {hours(s)}</a>)}
    </aside>}
    {empty&&<p>Belum ada jadwal kerja atau libur yang disetujui untuk tanggal ini.</p>}
    {!empty&&!rows.some(matches)&&!off.length&&<p role="status">Tidak ada karyawan yang cocok.</p>}
    <div>
      {rows.map(s=>render(s))}
      {off.map(s=><div className="off-row" key={s.employeeId}>
        <Coffee size={18} aria-hidden/><span><strong>{s.name}</strong><small>{s.position}</small></span><b>Libur</b>
      </div>)}
    </div>
    {count&&count.sessions>0&&filter==='all'&&!term&&<small className="muted">QR diterima · {count.people} orang · {count.sessions} sesi</small>}
    {history.length>0&&<section className="team" aria-label="Bukti sesi yang diganti">
      <h2>Bukti sesi yang diganti</h2>
      <p className="muted">Periksa bukti pada jam semula. Sesi ini tidak dihitung dalam jadwal aktif.</p>
      {history.map(s=>render(s,true))}
    </section>}
  </>
}
