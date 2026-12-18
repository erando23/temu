import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Clock3, MapPin } from 'lucide-react'
import { Landscape } from '../../app/Landscape'
import type { Receipt } from '../attendance/Scan'
import type { Props as AccountProps } from '../account/account'
import { useAction } from '../account/account'
import { sessionAt } from './session'
import { display, timeText, hours, kinds, shiftName, weekdays, monday, offset, type Day } from './pattern'
import './schedule.css'

const Scan=lazy(()=>import('../attendance/Scan').then(m=>({default:m.Scan})))

export type Week={openMinutes:number, days:Day[], asked:string[],receipts:Receipt[],outcomes?:{sessionId:string,state:string,at:string|null}[]}
type Snapshot={week?:Week,failed:boolean,retry:()=>void}
export function useWeek(client:SupabaseClient, first:string|null):Snapshot {
  const [result,setResult]=useState<{first:string,week?:Week,failed:boolean}>()
  const [version,update]=useState(0)
  useEffect(()=>{
    if (!first) return
    let cancelled=false
    let sequence=0
    async function load() {
      const request=++sequence
      const {data,error,status}=await client.rpc('my_schedule',{first_day:first})
      if (cancelled || request!==sequence) return
      // A transport failure must not unmount the scanner with a new receipt
      // or an uncertain submission. Never reuse data after an access denial.
      const transient=!!error && (status===0 || status>=500)
      setResult(previous=>({
        first:first!,
        failed:!!error || !data,
        week:transient && previous?.first===first ? previous?.week : !error && data ? data : undefined,
      }))
    }
    function wake() { if (!document.hidden) void load() }
    const timer=setInterval(wake,60000)
    document.addEventListener('visibilitychange',wake)
    void load()
    return ()=>{
      cancelled=true
      clearInterval(timer)
      document.removeEventListener('visibilitychange',wake)
    }
  },[client,first,version])
  const value=result?.first===first ? result : undefined
  return {week:value?.week,failed:!!value?.failed,retry:()=>update(v=>v+1)}
}

function Contact({client,day,asked,hero=false}:{client:SupabaseClient,day:string,asked:boolean,hero?:boolean}) {
  const {run,busy,error}=useAction()
  const [sent,setSent]=useState(false)
  if (sent||asked) return <p role="status">Permintaan terkirim ke Captain.</p>
  return <div className="contact">
    {!hero&&<p className="muted">Minta Captain memastikan jadwal tanggal ini.</p>}
    <button className={hero?"primary":undefined} disabled={busy} onClick={()=>run(async()=>{
      const {error}=await client.rpc('ask_captain',{work_day:day})
      if (error) throw 'Belum terkirim. Periksa koneksi dan penempatan di outlet ini.'
      setSent(true)
    })}>Hubungi Captain <ArrowRight size={16}/></button>
    {error&&<p role="alert">{error}</p>}
  </div>
}

type Props={client:SupabaseClient, today:string, now:Date, snapshot:Snapshot, session:AccountProps, schedule?:boolean}
export function Today({today,now,snapshot,schedule,session}:Props) {
  const {week,failed}=snapshot
  const sessions=week?.days.flatMap(d=>d.sessions)??[]
  const active=sessionAt(sessions.filter(s=>s.outletId===session.account.outlet_id),now.toISOString(),week?.openMinutes??0)
  const day=week?.days.find(d=>d.day===(active?.workDate??today))
  const upcoming=day?.sessions.find(s=>Date.parse(s.start)>+now)
  const target=active??upcoming
  const opening=target && new Date(Date.parse(target.start)-(target.openMinutes??week?.openMinutes??0)*60000)
  const ended=day && day.sessions.length>0 && !target
  const title=failed&&!week?'Jadwal tidak bisa dimuat':!week?'Memuat jadwal…':!day?'Jadwal belum terbit':
    ended?'Shift selesai':target ? hours(target) : kinds[day.kind]
  const proof=week?.receipts.find(r=>r.sessionId===active?.id)
  const verified=week?.outcomes?.find(o=>o.sessionId===active?.id)?.at
  const subtitle=active && !schedule ? (proof||verified?'':session.account.registered?'Absen dibuka · Kamera dan lokasi':'Daftarkan peramban ini untuk mulai.') : active ? (Date.parse(active.start)>+now?'Jendela absen terbuka':'Sesi sedang berlangsung') :
    opening && target ? 'Absen dibuka pukul '+timeText(opening.toISOString(),target.zone) :
    ended?'Semua sesi hari ini telah selesai.':day?'Tidak ada sesi kerja hari ini.':
    week?'Tombol absen muncul saat jadwal sudah terbit dan waktu absen dibuka.':''
  const badge=day&&target?shiftName(day)+(day.kind==='split'?' · Sesi '+(day.sessions.indexOf(target)+1):''):'Shift hari ini'
  if (schedule && !target) return null
  return <section className={schedule?'panel active-session':'hero'}>
    {!schedule&&<Landscape/>}
    <div className="eyebrow">{badge}</div>
    <h2 className={target?'shift-hours':undefined}>{title}</h2>
    {!schedule&&<p className="hero-line"><MapPin size={15} aria-hidden/>{[day?.outlet||session.account.outlet,session.account.position].filter(Boolean).join(' · ')}</p>}
    {subtitle&&<p className="hero-line"><Clock3 size={15} aria-hidden/>{subtitle}</p>}
    {day&&day.day!==today && <p>Tanggal kerja {display(day.day)}</p>}
    {active && upcoming && upcoming.id!==active.id && <p>Berikutnya · {hours(upcoming)}</p>}
    {!schedule&&(active&&verified&&!proof?<div className="scan">
      <p role="status">Absen masuk terverifikasi pukul {timeText(verified,active.zone)}</p>
      <a className="primary" href={'/jadwal?tanggal='+active.workDate}>Lihat bukti</a>
    </div>:active?<Suspense fallback={<p>Memuat pemindai…</p>}><Scan key={active.id} active={active} session={session} refresh={snapshot.retry} stale={failed}
      review={week?.outcomes?.some(o=>o.sessionId===active.id&&o.state==='review')??false}
      receipt={proof}/></Suspense>:
      !week?null:!day?<Contact key={today} client={session.client} day={today} asked={week.asked.includes(today)} hero/>:
      <a className="primary" href="/jadwal">Lihat jadwal <ArrowRight size={18} aria-hidden /></a>)}
  </section>
}

export function Calendar({client,today,snapshot,schedule,initialDate}:Props & {initialDate?:string}) {
  const [selection,select]=useState(initialDate)
  const current=selection??today
  const start=monday(current)
  const sameWeek=start===monday(today)
  const other=useWeek(client,sameWeek?null:start)
  const {week,failed,retry}=sameWeek?snapshot:other
  const day=week?.days.find(d=>d.day===current)
  return <section className="panel calendar" aria-label="Kalender mingguan">
    <div className="week-title">
      <h2>{display(current,{month:'long',year:'numeric'})}</h2>
      <div>
        <button aria-label="Minggu sebelumnya" onClick={()=>select(offset(current,-7))}><ChevronLeft/></button>
        <button onClick={()=>select(undefined)}>Hari ini</button>
        <button aria-label="Minggu berikutnya" onClick={()=>select(offset(current,7))}><ChevronRight/></button>
      </div>
    </div>
    <div className="days">
      {weekdays.map((weekday,i)=>{
        const date=offset(start,i)
        const entry=week?.days.find(d=>d.day===date)
        return <button key={weekday} aria-pressed={current===date} aria-label={display(date,{dateStyle:'full'})+(entry?' · '+shiftName(entry):'')}
          aria-current={date===today?'date':undefined} onClick={()=>select(date===today?undefined:date)}>
          {weekday}<strong>{Number(date.slice(-2))}</strong>
          <span className="mark" data-shift={entry?.kind==='regular'?entry.sessions[0]?.theme:entry?.kind} aria-hidden>
            {entry?shiftName(entry).replace('Shift ','').replace('Hari ','')[0].toUpperCase():'–'}
          </span>
        </button>
      })}
    </div>
    <div className="day-note">
      <CalendarDays aria-hidden size={22}/>
      <div><strong>{display(current,{dateStyle:'full'})}</strong>
        <p className="muted" role="status">{failed?'Gagal memuat jadwal.':!week?'Memuat jadwal…':day?
          shiftName(day)+' · '+day.outlet+(schedule?' · Versi '+day.version:''):'Jadwal belum terbit'}</p>
      </div>
    </div>
    {failed&&<button onClick={retry}>Coba lagi</button>}
    {schedule&&<a href={'/jadwal/riwayat?bulan='+current.slice(0,7)}>Riwayat hadir dan bukti masuk</a>}
    {day?.sessions.map((s,i)=>{
      const outcome=week?.outcomes?.find(o=>o.sessionId===s.id)
      return <div key={s.id} className="session-row">
      <Clock3 size={19}/><span>Sesi {i+1}</span><strong>{hours(s)}</strong>
      {outcome?.at?<span className="proof">Terverifikasi · {timeText(outcome.at,s.zone)}</span>:
        outcome?.state==='review'?<span className="proof">Perlu diperiksa Captain</span>:week?.receipts.filter(r=>r.sessionId===s.id).map(r=><span key={r.id} className="proof">
        QR {timeText(r.receivedAt,s.zone)} · Tercatat
      </span>)}
    </div>})}
    {schedule && week && !day && <Contact key={current} client={client} day={current} asked={week.asked.includes(current)}/>}
  </section>
}
