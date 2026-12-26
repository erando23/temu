import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Clock3, Hourglass, Minus, RefreshCw, X } from 'lucide-react'
import { useAction, type Props } from '../account/account'
import { Compare, type Month } from '../import/Reconcile'
import { ScheduleDialog } from '../schedule/ScheduleDialog'
import { WeekNav } from '../schedule/Roster'
import { display, monday, offset, timeText, weekdays } from '../schedule/pattern'
import { localDay } from '../schedule/session'
import { summarize, type Person } from './summary'
import './attendance.css'

type Site={id:string,name:string,time_zone:string}
const statuses={
  alfa:['Alfa',X],
  excused:['Izin disetujui',Check],
  present:['Hadir',Check], late:['Terlambat',Clock3], missing:['Belum absen',Clock3], absent:['Tidak absen',X],
  review:['Perlu diperiksa',CircleAlert], pending:['Belum dimulai',Hourglass], empty:['Tanpa sesi',Minus]
} as const
const metrics={present:'Hadir',late:'Terlambat',missing:'Belum absen',absent:'Tidak absen',review:'Periksa',alfa:'Alfa'}
type Metric=keyof typeof metrics


export default function Recap({client,account,url,initialDate}:Props&{url:URL,initialDate?:string}){
  const [sites,setSites]=useState<Site[]|null>()
  const [id,choose]=useState(url.searchParams.get('outlet')||account.outlet_id)
  const [version,refresh]=useState(0)
  const requested=url.searchParams.get('bulan')??''
  const monthOnly=!initialDate&&/^20\d\d-(0[1-9]|1[0-2])$/.test(requested)
  const [monthly,toggle]=useState(monthOnly)
  const [date,move]=useState(initialDate??(monthOnly?requested+'-01':undefined))
  useEffect(()=>{
    let live=true
    client.from('outlets').select('id,name,time_zone').order('name').then(({data,error})=>{
      if(live) setSites(error?null:data)
    })
    return ()=>{live=false}
  },[client,version])
  const site=sites?.find(s=>s.id===id)??sites?.[0]
  const today=localDay(new Date(),site?.time_zone??account.time_zone)
  const day=date??today
  const first=monthly?day.slice(0,7)+'-01':monday(day)
  const nextMonth=offset(first,32).slice(0,7)+'-01'
  const last=monthly?offset(nextMonth,-1):offset(first,6)
  return <div className="account roster captain-week recap">
    <div className="intro"><h1>Rekap absensi</h1>
      <a href={'/profil/kehadiran?outlet='+site?.id+'&tanggal='+day}>Kehadiran tim</a>
    </div>
    {!site?sites===null?<button className="plain" onClick={()=>refresh(n=>n+1)}>Gagal memuat outlet · Coba lagi</button>:
      <p>{sites?'Belum ada outlet.':'Memuat outlet…'}</p>:<>
      <section className="panel account week-controls">
        <label className="recap-site">Outlet<select value={site.id} onChange={e=>choose(e.target.value)}>
          {sites?.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <div className="recap-tabs">
          <button className="weekday" aria-pressed={!monthly} onClick={()=>toggle(false)}>Mingguan</button>
          <button className="weekday" aria-pressed={monthly} onClick={()=>toggle(true)}>Bulanan</button>
        </div>
        {monthly?<div className="intro">
          <label className="week-date">{display(first,{month:'long',year:'numeric'})}
            <input type="month" aria-label="Bulan kerja" value={first.slice(0,7)} onChange={e=>{if(e.target.value)move(e.target.value+'-01')}}/>
          </label>
          <div className="actions">
            <button className="plain" aria-label="Bulan sebelumnya" onClick={()=>move(offset(first,-1))}><ChevronLeft/></button>
            <button className="plain" onClick={()=>move(undefined)}>Bulan ini</button>
            <button className="plain" aria-label="Bulan berikutnya" onClick={()=>move(nextMonth)}><ChevronRight/></button>
          </div>
        </div>:<WeekNav first={first} move={move}/>}
      </section>
      <Report key={site.id+first+last} client={client} role={account.role} site={site} first={first} last={last} today={today} monthly={monthly}/>
    </>}
  </div>
}

type Employee=ReturnType<typeof summarize>[number]
type Selection={id:string,person:string,day:Employee['days'][number]}

function Report({client,role,site,first,last,today,monthly}:Pick<Props,'client'>&{
  site:Site,role:string,first:string,last:string,today:string,monthly:boolean
}) {
  const [data,setData]=useState<{people:Employee[],now:string}|null>()
  const [version,refresh]=useState(0)
  const [search,find]=useState('')
  const [filter,select]=useState<Metric>()
  const [expanded,expand]=useState('')
  const [picked,open]=useState<Selection>()
  function reload(){open(undefined);select(undefined);refresh(n=>n+1)}
  useEffect(()=>{
    let live=true
    let timer:number
    setData(undefined)
    const months=[...new Set([first.slice(0,7),last.slice(0,7)])]
    async function load(){
      const [assignments,...results]=await Promise.all([
        client.from('placements').select('starts_on,ends_on,employees!inner(id,name,position,role)')
          .eq('outlet_id',site.id).lte('starts_on',last).or('ends_on.is.null,ends_on.gt.'+first)
          .neq('employees.role','owner').returns<{starts_on:string,ends_on:string|null,employees:Person}[]>(),
        ...months.map(m=>client.rpc('attendance_month',{site:site.id,month_start:m+'-01'}))
      ])
      if(!live) return
      if(!assignments.data||results.some(r=>r.error||!r.data)) {setData(null);return}
      const people=new Map(assignments.data.filter(p=>!p.ends_on||p.ends_on>p.starts_on).map(p=>[p.employees.id,p.employees]))
      const pages=results.map(r=>r.data as Month)
      const rows=pages.flatMap(m=>m.sessions).filter(s=>s.workDate>=first&&s.workDate<=last)
      for(const r of rows) if(!people.has(r.employeeId)) people.set(r.employeeId,{id:r.employeeId,name:r.name,position:''})
      const dates=Array.from({length:monthly?Number(last.slice(-2)):7},(_,i)=>offset(first,i))
      const report=summarize([...people.values()],rows,dates)
      setData({people:report,now:pages[0].now})
      open(previous=>{
        if(!previous) return
        const person=report.find(p=>p.id===previous.id)
        const day=person?.days.find(d=>d.day===previous.day.day)
        if(person&&day) return {id:person.id,person:person.name,day}
      })
      if(rows.some(s=>!s.retired&&(s.status==='missing'||s.status==='pending'))) timer=window.setTimeout(wake,60000)
    }
    function wake(){
      if(document.hidden) timer=window.setTimeout(wake,60000)
      else void load().catch(()=>{if(live)setData(null)})
    }
    void load().catch(()=>{if(live)setData(null)})
    return ()=>{live=false;clearTimeout(timer)}
  },[client,site.id,first,last,monthly,version])
  if(!data) return data===null?<div role="alert">Gagal memuat rekap. Periksa koneksi dan hak akses outlet.
    <button className="plain" onClick={reload}>Coba lagi</button></div>:<p role="status">Memuat rekap…</p>
  const keys=(Object.keys(metrics) as Metric[]).filter(k=>!['absent','alfa'].includes(k)||data.people.some(p=>p.totals[k]))
  const people=data.people.filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())&&(!filter||p.totals[filter]>0))
  const header=<div className="recap-days recap-header">{weekdays.map((name,i)=>{
    const date=offset(first,i)
    return <span key={name} aria-current={!monthly&&date===today?'date':undefined}>{name}{!monthly&&<b>{Number(date.slice(-2))}</b>}</span>
  })}</div>
  return <section className="account recap-list" aria-label="Rekap per karyawan">
    <div className="recap-metrics" data-count={keys.length} role="group" aria-label="Saring berdasarkan status">
      {keys.map(k=>{
        const Icon=statuses[k][1]
        return <button key={k} data-kind={k} aria-pressed={filter===k} onClick={()=>select(filter===k?undefined:k)}>
        <strong>{data.people.reduce((sum,p)=>sum+p.totals[k],0)}</strong><Icon size={13} aria-hidden/> {metrics[k]}
        </button>
      })}
    </div>
    <p className="muted">Rekap dihitung per hari. Karyawan yang terlambat tetap dihitung hadir. Setelah outlet tutup, kehadiran pada satu dari dua sesi Split dihitung sementara sebagai 0,5 hari tanpa uang makan hingga diperiksa.</p>
    <div className="recap-search">
      <input type="search" aria-label="Cari karyawan" placeholder="Cari karyawan" value={search} onChange={e=>find(e.target.value)}/>
      <button className="plain" aria-label="Perbarui" onClick={reload}><RefreshCw size={18}/></button>
    </div>
    <div className="panel recap-panel">
      <div className="intro"><strong>{people.length} karyawan</strong>
        {filter?<button className="plain" onClick={()=>select(undefined)}>Semua status</button>:
          <small>Diperbarui {timeText(data.now,site.time_zone)}</small>}
      </div>
      {!people.length?<p>{data.people.length?'Tidak ada yang cocok.':'Belum ada karyawan pada periode ini.'}</p>:
        monthly?<div className="recap-line recap-header"><span>Karyawan</span>{keys.map(k=><span key={k}>{metrics[k]}</span>)}<span/></div>:header}
      {people.map(p=><div key={p.id} className="recap-employee">
        {monthly?<button className="recap-line" aria-label={'Rincian '+p.name+' · '+keys.map(k=>metrics[k]+' '+p.totals[k]).join(', ')}
          aria-expanded={expanded===p.id} onClick={event=>{
            const row=event.currentTarget
            if(expanded!==p.id) requestAnimationFrame(()=>row.scrollIntoView({block:'start'}))
            expand(expanded===p.id?'':p.id)
          }}>
          <strong>{p.name}</strong>{keys.map(k=><b key={k} data-kind={p.totals[k]?k:undefined}>{p.totals[k]}</b>)}<ChevronDown size={15}/>
        </button>:<div className="intro"><strong>{p.name}</strong><small>{p.position}</small></div>}
        {(!monthly||expanded===p.id)&&<>
          {monthly&&header}
          <div className="recap-days">{p.days.map((d,i)=>{
            const [label,Icon]=statuses[d.state]
            const history=d.rows.some(s=>s.retired)
            return <button key={d.day} disabled={!d.rows.length} data-kind={d.state}
              aria-label={[p.name,display(d.day),label,d.detail,history?'Ada riwayat sesi':''].join(' ')}
              style={monthly&&!i?{gridColumnStart:(new Date(first).getUTCDay()+6)%7+1}:undefined}
              onClick={()=>open({id:p.id,person:p.name,day:d})}>
              {monthly&&<small>{Number(d.day.slice(-2))}</small>}
              <Icon size={16} aria-hidden/>
              {!monthly&&d.detail&&<small>{d.detail}</small>}
              {history&&<sup>•</sup>}
            </button>
          })}</div>
        </>}
      </div>)}
    </div>
    <p className="muted">Tanda – berarti tidak ada sesi. Ikon jam pasir berarti sesi belum dimulai. Setelah outlet tutup, sesi tanpa bukti berstatus “Tidak absen”.</p>
    {picked&&<ScheduleDialog close={()=>open(undefined)}>
      <div className="account monitor">
        <div className="intro"><h2 id="sheet-title">{picked.person} · {display(picked.day.day,{dateStyle:'medium'})}</h2>
          <button className="plain" aria-label="Tutup" onClick={()=>open(undefined)}><X/></button></div>
        <strong>{site.name} · {statuses[picked.day.state][0]} {picked.day.detail}</strong>
        {picked.day.rows.map(s=><Compare key={s.id} row={s} role={role} client={client} reload={reload} now={data.now}/>)}
        {picked.day.resolution?.canFinalize&&!picked.day.resolution.final&&
          <Decision key={picked.day.resolution.revision} review={picked.day.resolution} client={client} site={site.id} reload={reload}/>}
      </div>
    </ScheduleDialog>}
  </section>
}

function Decision({review,client,site,reload}:Pick<Props,'client'>&{review:NonNullable<Selection['day']['resolution']>,site:string,reload:()=>void}){
  const {busy,error,run}=useAction()
  return <form className="account review" onSubmit={event=>{
    event.preventDefault()
    const reason=String(new FormData(event.currentTarget).get('reason')).trim()
    void run(async()=>{
      if(!reason) throw 'Isi alasan keputusan.'
      const result=await client.rpc('finalize_attendance',{site,target:review.dayId,revision:review.revision,reason})
      if(result.error) throw 'Keputusan belum tersimpan. Perbarui rekap. Periksa bukti dan hak akses.'
      reload()
    })
  }}>
    <label>Alasan keputusan<textarea name="reason" required maxLength={500}/></label>
    <button className="primary" disabled={busy}>{review.outcome==='half'?'Sahkan Split 0,5 hari':'Tetapkan Alfa'}</button>
    {error&&<p role="alert">{error}</p>}
  </form>
}
