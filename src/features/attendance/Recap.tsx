import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Clock3, Hourglass, Minus, RefreshCw, X } from 'lucide-react'
import type { Props } from '../account/account'
import { Compare, type Month } from '../import/Reconcile'
import { ScheduleDialog } from '../schedule/ScheduleDialog'
import { WeekNav } from '../schedule/Roster'
import { display, monday, offset, timeText, weekdays } from '../schedule/pattern'
import { localDay } from '../schedule/session'
import './attendance.css'

type Row=Month['sessions'][number]
type Site={id:string,name:string,time_zone:string}
type Person={id:string,name:string,position:string}
const statuses={
  present:['Hadir',Check], late:['Terlambat',Clock3], missing:['Belum tercatat',X],
  review:['Perlu diperiksa',CircleAlert], pending:['Belum dimulai',Hourglass], empty:['Tanpa sesi',Minus]
} as const
const metrics={present:'Hadir',late:'Telat',missing:'Belum',review:'Periksa'}
type Metric=keyof typeof metrics
const keys=Object.keys(metrics) as Metric[]

function attendanceDay(rows:Row[]) {
  const active=rows.filter(s=>!s.retired)
  const verified=active.filter(s=>s.status==='verified')
  const late=verified.some(s=>s.verifiedAt&&Date.parse(s.verifiedAt)>Date.parse(s.lateAfter??s.start))
  const state:keyof typeof statuses=!active.length?'empty':
    active.some(s=>s.status==='review'||s.status==='pending'&&s.receipt)?'review':
    active.some(s=>s.status==='missing')?'missing':verified.length<active.length?'pending':
    late?'late':'present'
  const detail=active.length>1?verified.length+'/'+active.length:
    verified[0]?.verifiedAt?timeText(verified[0].verifiedAt,verified[0].zone):''
  return {state,detail,rows}
}

export function summarize(people:Person[],rows:Row[],dates:string[]) {
  const groups=new Map<string,Row[]>()
  for(const row of rows){
    const key=row.employeeId+row.workDate
    if(!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(row)
  }
  return people.map(person=>{
    const days=dates.map(day=>({day,...attendanceDay(groups.get(person.id+day)??[])}))
    const totals={present:0,late:0,missing:0,review:0}
    for(const {state} of days){
      if(state==='pending'||state==='empty') continue
      totals[state]++
      if(state==='late') totals.present++
    }
    return {...person,days,totals}
  }).sort((a,b)=>a.name.localeCompare(b.name,'id'))
}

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
    {!site?sites===null?<button className="plain" onClick={()=>refresh(n=>n+1)}>Outlet gagal dimuat · Coba lagi</button>:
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
type Selection={person:string,day:Employee['days'][number]}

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
      setData({people:summarize([...people.values()],rows,dates),now:pages[0].now})
    }
    void load().catch(()=>{if(live)setData(null)})
    return ()=>{live=false}
  },[client,site.id,first,last,monthly,version])
  if(!data) return data===null?<div role="alert">Rekap gagal dimuat. Periksa koneksi dan akses outlet.
    <button className="plain" onClick={reload}>Coba lagi</button></div>:<p role="status">Memuat rekap…</p>
  const people=data.people.filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())&&(!filter||p.totals[filter]>0))
  const header=<div className="recap-days recap-header">{weekdays.map((name,i)=>{
    const date=offset(first,i)
    return <span key={name} aria-current={!monthly&&date===today?'date':undefined}>{name}{!monthly&&<b>{Number(date.slice(-2))}</b>}</span>
  })}</div>
  return <section className="account recap-list" aria-label="Rekap per karyawan">
    <div className="recap-metrics" role="group" aria-label="Saring berdasarkan status">
      {keys.map(k=>{
        const Icon=statuses[k][1]
        return <button key={k} data-kind={k} aria-pressed={filter===k} onClick={()=>select(filter===k?undefined:k)}>
        <strong>{data.people.reduce((sum,p)=>sum+p.totals[k],0)}</strong><Icon size={13} aria-hidden/> {metrics[k]}
        </button>
      })}
    </div>
    <p className="muted">Hitungan per hari. Telat termasuk hadir.</p>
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
              onClick={()=>open({person:p.name,day:d})}>
              {monthly&&<small>{Number(d.day.slice(-2))}</small>}
              <Icon size={16} aria-hidden/>
              {!monthly&&d.detail&&<small>{d.detail}</small>}
              {history&&<sup>•</sup>}
            </button>
          })}</div>
        </>}
      </div>)}
    </div>
    <p className="muted">Tanda – berarti tanpa sesi. Jam pasir menandai sesi yang belum dimulai. Belum tercatat tidak otomatis berarti Alfa.</p>
    {picked&&<ScheduleDialog close={()=>open(undefined)}>
      <div className="account monitor">
        <div className="intro"><h2 id="sheet-title">{picked.person} · {display(picked.day.day,{dateStyle:'medium'})}</h2>
          <button className="plain" aria-label="Tutup" onClick={()=>open(undefined)}><X/></button></div>
        <strong>{site.name} · {statuses[picked.day.state][0]} {picked.day.detail}</strong>
        {picked.day.rows.map(s=><Compare key={s.id} row={s} role={role} client={client} reload={reload} now={data.now}/>)}
      </div>
    </ScheduleDialog>}
  </section>
}
