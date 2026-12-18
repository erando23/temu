import { ScheduleDialog } from './ScheduleDialog'
import type { Outlet } from '../people/Directory'
import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Copy, Pencil, RefreshCw, X } from 'lucide-react'
import { useAction, type Props } from '../account/account'
import { TimeField } from './TimeField'
import { choiceOf, labels, ranges, OutletSettings, ShiftHours, slotsFor, type Choice, type Member, type Template } from './ShiftHours'
import { localDay } from './session'
import { asShift, clock, display, hours, monday, offset, plan, shiftName, weekdays, type Day, type Shift } from './pattern'

type Site=Outlet & {open_minutes:number}
export type Change=Day & {author:string,review:boolean,ownerOnly:boolean,reason:string|null}
export type Target=Pick<Change,'person'|'day'>
export const keyOf=(row:Target)=>row.person+'|'+row.day
export type Team={
  staff:Member[], production:boolean, days:Change[], templates:Template[],
  declined:{person:string,day:string,note:string}[],
  requests:{person:string,name:string,day:string}[]
}
const revisionOf=(team:Team)=>team.days.map(d=>d.id+':'+d.status).sort().join('|')
type Mutate=(rpc:string,args:Record<string,unknown>,message:string,saved?:boolean)=>void

function initial(kind:Shift['kind'],late=false):Shift {
  const morning={start:'08:00',end:kind==='long'?'20:00':'16:00',theme:'Rimbun' as const}
  const evening={start:'16:00',end:'20:00',theme:'Senja' as const}
  if (kind==='off'||kind==='leave') return {kind,sessions:[]}
  if (kind==='split') return {kind,sessions:[{...morning,end:'12:00'},evening]}
  return {kind,sessions:[late?evening:morning]}
}

function ShiftFields({shift,change,allowed,production}:{
  shift:Shift,change:(shift:Shift)=>void,allowed:Shift['kind'][],production:boolean
}) {
  return <>
    <label>Jenis shift<select required value={shift.kind==='regular'&&shift.sessions[0]?.theme==='Senja'?'night':shift.kind}
      onChange={e=>change(e.target.value==='night'?initial('regular',true):initial(e.target.value as Shift['kind']))}>
      {!allowed.includes(shift.kind)&&<option value="" disabled>Pilih shift yang diizinkan</option>}
      {allowed.includes('regular')&&<><option value="regular">Pagi</option><option value="night">Malam</option></>}
      <option value="long">Full</option>
      {allowed.includes('split')&&<option value="split">Split</option>}
      <option value="off">Libur</option>
    </select></label>
    {shift.sessions.map((slot,i)=>{
      function patch(field:string,value:string) {
        change({...shift,sessions:shift.sessions.map((s,index)=>i===index?{...s,[field]:value}:s)})
      }
      if(production) return <p key={i}>08.30–15.30 · DAPUR Produksi</p>
      return <div className="slot" key={i}>
        <TimeField label={'Mulai sesi '+(i+1)} value={slot.start} change={v=>patch('start',v)}/>
        <TimeField label={'Selesai sesi '+(i+1)} value={slot.end} change={v=>patch('end',v)} end/>
        <label>Tema sesi {i+1}<select value={slot.theme} onChange={e=>patch('theme',e.target.value)}>
          <option>Rimbun</option><option>Senja</option>
        </select></label>
      </div>
    })}
  </>
}

function Planner({team,first,mutate,picked,target,busy,markDirty}:{
  team:Team,first:string,mutate:Mutate,picked?:Change,target?:Target,busy:boolean,markDirty:()=>void
}) {
  const [position,setPosition]=useState('')
  const [person,setPerson]=useState(target?.person??'')
  const [selected,setDays]=useState([target?weekdays.findIndex((_,i)=>offset(first,i)===target.day):0])
  const [weeks,setWeeks]=useState(1)
  const [rotate,setRotate]=useState(false)
  const people=team.staff.filter(p=>(!person||p.id===person)&&(!position||p.position===position))
  const allowed=people[0]?.kinds.filter(k=>people.every(p=>p.kinds.includes(k)))??[]
  const [main,setMain]=useState(()=>picked?asShift(picked):initial(allowed[0]??'regular'))
  const [second,setSecond]=useState(()=>initial(allowed[0]??'regular',allowed.includes('regular')))
  const [reason,setReason]=useState(picked?.reason??'')
  const options={staff:team.staff,person,position,start:first,weekdays:selected,weeks,reason,days:team.days}
  function normalize(shift:Shift):Shift {
    if(team.production&&shift.kind==='long') return {kind:'long',sessions:[{start:'08:30',end:'15:30',theme:'Rimbun'}]}
    return shift
  }
  const cycle=(rotate?[main,second]:[main]).map(normalize)
  const valid=cycle.every(s=>allowed.includes(s.kind))
  const entries=valid?plan(options,cycle):[]
  const fields={allowed,production:team.production}
  function choose(nextPerson:string,nextPosition:string) {
    setPosition(nextPosition)
    setPerson(nextPerson)
    const group=team.staff.filter(p=>(!nextPosition||p.position===nextPosition)&&(!nextPerson||p.id===nextPerson))
    const adapt=(s:Shift)=>group.every(p=>p.kinds.includes(s.kind))?s:initial('long')
    setMain(adapt)
    setSecond(adapt)
  }
  const replaces=entries.some(e=>e.expected)
  return <form id="atur" className="account panel" onChange={markDirty} onSubmit={e=>{
    e.preventDefault()
    if ((replaces||entries.length>1)&&!confirm('Simpan '+entries.length+' jadwal sebagai draf? Jadwal terbit tetap berlaku sampai draf diterbitkan.')) return
    mutate('save_schedule',{entries},entries.length+' draf tersimpan. Terbitkan setiap pekan setelah diperiksa.',true)
  }}>
    <h2 tabIndex={-1}><CalendarDays/> Atur shift</h2>
    {person&&selected.length===1&&<strong>{people[0]?.name} · {display(offset(first,selected[0]),{weekday:'long',day:'numeric',month:'long'})}</strong>}
    {people.some(p=>p.captain)&&<p className="muted">Jadwal Captain perlu persetujuan terpisah dari Admin atau Owner.</p>}
    <details open={!target}>
      <summary>Orang, hari dan pengulangan</summary>
      <div className="account">
    <div className="slot staff-filters">
      <label>Jabatan<select value={position} onChange={e=>choose('',e.target.value)}>
        <option value="">Semua jabatan</option>
        {[...new Set(team.staff.map(p=>p.position))].map(p=><option key={p}>{p}</option>)}
      </select></label>
      <label>Karyawan<select value={person} onChange={e=>choose(e.target.value,position)}>
        <option value="">Semua karyawan</option>
        {team.staff.filter(p=>!position||p.position===position).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
    </div>
    <div className="actions" aria-label="Hari kerja">
      {weekdays.map((label,i)=><button key={i} className="weekday" type="button" aria-pressed={selected.includes(i)}
        onClick={()=>{markDirty();setDays(selected.includes(i)?selected.filter(n=>n!==i):[...selected,i])}}>
        {label} {Number(offset(first,i).slice(-2))}
      </button>)}
    </div>
    <label>Ulangi selama<select value={weeks} onChange={e=>{setWeeks(+e.target.value);if(+e.target.value===1)setRotate(false)}}>
      {[1,2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n} pekan</option>)}
    </select></label>
    {weeks>1&&<label><input type="checkbox" checked={rotate} onChange={e=>setRotate(e.target.checked)}/> Rotasi dua pola bergantian</label>}
      </div>
    </details>
    {rotate&&<strong>Pekan pertama</strong>}
    <ShiftFields {...fields} shift={main} change={setMain}/>
    {rotate&&<><strong>Pekan kedua</strong><ShiftFields {...fields} shift={second} change={setSecond}/></>}
    {!valid&&<p role="alert">Pilih jenis shift yang sesuai dengan jabatan saat ini.</p>}
    {!team.production&&<p className="muted">Jam selesai lebih awal berarti selesai esok hari.</p>}
    <label>Alasan perubahan<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <p className="muted">Setelah shift dimulai, tulis alasan untuk persetujuan Admin atau Owner.</p>
    <p>{people.length} orang · {entries.length} jadwal</p>
    <button className="primary" disabled={busy||!entries.length}>Simpan draf</button>
  </form>
}

type Entry=ReturnType<typeof plan>[number]
type Edits=Record<string,Entry>

function CaptainShift({team,target,picked,pending,first,apply,close,zone}:{
  team:Team,target:Target,picked?:Change,pending:Edits,first:string,zone:string,
  apply:(entries:Entry[])=>void,close:()=>void
}) {
  const person=team.staff.find(m=>m.id===target.person)!
  const edit=pending[keyOf(target)]
  const current=edit?choiceOf(edit):picked?choiceOf(asShift(picked)):undefined
  const [reason,write]=useState(edit?.reason??(picked?.status==='draft'?picked.reason??'':''))
  const start=weekdays.findIndex((_,i)=>offset(first,i)===target.day)
  const [selected,setDays]=useState([start])
  const options=(Object.keys(labels) as Choice[]).filter(id=>person.kinds.includes(id==='night'?'regular':id))
  const today=localDay(new Date(),zone)
  const todayOrEarlier=selected.some(i=>offset(first,i)<=today)
  const reasonInput=useRef<HTMLInputElement>(null)
  const [missing,setMissing]=useState(false)
  function choose(choice:Choice,sessions:Shift['sessions']) {
    const entries=plan({staff:team.staff,person:person.id,position:'',start:first,weekdays:selected,weeks:1,reason,days:team.days},
      [{kind:choice==='night'?'regular':choice,sessions}])
    const now=new Date()
    const started=entries.some(e=>{
      if(e.day!==today) return e.day<today
      const published=team.days.find(d=>d.status==='published'&&keyOf(d)===keyOf(e))
      return (e.sessions[0]?.start??'00:00')<=clock(now.toISOString(),zone)||
        (published&&(!published.sessions.length||Date.parse(published.sessions[0].start)<=+now))
    })
    if(started&&!reason.trim()){
      setMissing(true)
      reasonInput.current?.focus()
      return
    }
    if(entries.length>1&&entries.some(e=>e.expected||pending[keyOf(e)])&&!confirm('Ganti '+entries.length+' pilihan untuk '+person.name+'?')) return
    apply(entries)
  }
  return <ScheduleDialog close={close}>
    <div className="account">
      <div className="intro">
        <div><h2 id="sheet-title">{person.name}</h2>
          <p className="muted">{display(target.day,{dateStyle:'full'})}</p>
        </div>
        <button className="plain" aria-label="Tutup" onClick={close}><X size={21}/></button>
      </div>
      {picked&&<p className="muted">{picked.status==='draft'?'Draf':'Terbit'} · {shiftName(picked)} {picked.sessions.map(hours).join(' · ')}</p>}
      <details className="repeat-days">
        <summary>Terapkan juga pada hari lain{selected.length>1?' · '+selected.length+' hari':''}</summary>
        <div className="days">{weekdays.map((name,i)=><button className="weekday" key={i}
          aria-pressed={selected.includes(i)} disabled={i===start} onClick={()=>
            setDays(selected.includes(i)?selected.filter(d=>d!==i):[...selected,i])
          }>{name}<br/>{Number(offset(first,i).slice(-2))}</button>)}</div>
      </details>
      {(todayOrEarlier||reason)&&<label>Alasan jika shift sudah mulai atau ada bukti
        <input ref={reasonInput} maxLength={500} value={reason} onChange={e=>{write(e.target.value);setMissing(false)}}/>
        {missing&&<span role="alert">Isi alasan, lalu pilih shift kembali.</span>}
      </label>}
      <div className="shift-options" role="group" aria-label="Pilih shift">
        {options.map(id=>{
          const times=slotsFor(team.templates,person.job,id)
          return <button key={id} disabled={!times} aria-pressed={current===id} onClick={()=>times&&choose(id,times)}>
            <strong>{labels[id]}</strong>
            {id!=='off'&&<small>{times?ranges(times):'Belum diatur'}</small>}
          </button>
        })}
      </div>
      {options.some(id=>!slotsFor(team.templates,person.job,id))&&<p className="muted">Hubungi Admin bila jam shift belum diatur.</p>}
      {person.captain&&<p className="muted">Jadwal Captain perlu persetujuan Admin atau Owner.</p>}
      {edit&&<button className="plain" onClick={()=>apply([])}>Urungkan pilihan</button>}
    </div>
  </ScheduleDialog>
}

export function Board({team,first,zone,heads,edit,busy,edits,reload,review}:{
  team:Team,first:string,zone:string,heads:Map<string,Change>,edit:(d:Target)=>void,busy:boolean,edits?:Edits,reload:()=>void
  review?:{state:(d:Change)=>string,position:string,filter:(position:string)=>void,visible:Change[]}
}) {
  const today=localDay(new Date(),zone)
  const [current,select]=useState(monday(today)===first?today:first)
  const [position,setPosition]=useState('')
  const filter=review?review.position:position
  const setFilter=review?review.filter:setPosition
  const weekly=!!(edits||review)
  const staff=team.staff.filter(p=>!filter||filter===p.position)
  const dates=weekdays.map((_,i)=>offset(first,i))
  return <section className={weekly?"panel calendar board weekly":"panel calendar board"} aria-label="Jadwal per orang">
    <div className="intro">
      <h2>{weekly?staff.length+' karyawan':display(current,{weekday:'long',day:'numeric',month:'long'})}</h2>
      {weekly&&<button className="plain" aria-label="Muat ulang" onClick={reload} disabled={busy}><RefreshCw size={17}/></button>}
      <select aria-label="Saring tim" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">Semua jabatan</option>
        {[...new Set(team.staff.map(p=>p.position))].map(p=><option key={p}>{p}</option>)}
      </select>
    </div>
    {edits&&<p className="muted">Ketuk hari di bawah nama untuk memilih shift.</p>}
    <div className="days">
      {dates.map((day,i)=>weekly?<div key={day} aria-current={day===today?'date':undefined}>
        {weekdays[i]}<strong>{Number(day.slice(-2))}</strong>
      </div>:<button key={day} aria-pressed={day===current} aria-current={day===today?'date':undefined}
        aria-label={display(day,{dateStyle:'full'})} onClick={()=>select(day)}>
        {weekdays[i]}<strong>{Number(day.slice(-2))}</strong>
      </button>)}
    </div>
    {edits&&<div className="week-key">
      {Object.keys(edits).length>0&&<span data-status="Belum disimpan">Belum disimpan</span>}
      {team.days.some(d=>d.status==='draft'&&!d.review)&&<span data-status="Draf">Draf</span>}
      {team.days.some(d=>d.status==='draft'&&d.review)&&<span data-status="Perlu persetujuan">Menunggu persetujuan</span>}
      {team.days.some(d=>d.status==='published')&&<span data-status="Terbit">Terbit</span>}
    </div>}
    {review&&<div className="week-key">
      {['Siap','Terbatas','Terbit'].map(state=>{
        const count=review.visible.filter(d=>review.state(d)===state).length
        return count>0&&<span key={state} data-status={state}>{state} {count}</span>
      })}
    </div>}
    {!team.staff.length&&<p>Belum ada anggota tim pada pekan ini.</p>}
    {staff.map(p=><div className="member" key={p.id}>
      <div className="staff-name"><span aria-hidden>{p.name.split(' ').map(w=>w[0]).join('').slice(0,2)}</span>
        <div><strong>{p.name}</strong><small>{p.captain?'Captain':p.position}</small></div>
        {weekly&&<small className="week-count">{dates.filter(day=>{
          const key=keyOf({person:p.id,day})
          return edits?.[key]||heads.has(key)
        }).length}/7 hari</small>}
      </div>
      {dates.map(day=>{
        const target={person:p.id,day}
        const d=heads.get(keyOf(target))
        const entry=edits?.[keyOf(target)]
        const name=entry?labels[choiceOf(entry)]:d?shiftName(d).replace('Shift ','').replace('Hari ',''):'+ Atur'
        const shift=entry??d
        const state=review&&d?review.state(d):entry?'Belum disimpan':d?.status==='draft'?d.review?'Perlu persetujuan':'Draf':d?'Terbit':''
        return <button key={day} className="team-cell" data-current={current===day} disabled={busy||!!review&&!d}
          data-shift={shift?.kind==='regular'?shift.sessions[0]?.theme:shift?.kind}
          data-status={weekly?state:undefined}
          aria-label={[p.name,display(day),review&&!d?'Kosong':name,state].join(' ')} onClick={()=>edit(target)}>
          {weekly?(entry||d?name.replace('Split shift','Split'):review?'–':'+'):<>{name}{d&&<small>{state}</small>}</>}
        </button>
      })}
    </div>)}
  </section>
}

function Week({site,first,session,refresh,dirty,discardChanges,settings}:{
  settings:boolean,
  site:Site,first:string,session:Props,refresh:()=>void,dirty:{current:string|null},discardChanges:()=>boolean
}) {
  const {account,client}=session
  const admin=account.role!=='captain'
  const [team,setTeam]=useState<Team>()
  const [failed,setFailed]=useState(false)
  const [version,update]=useState(0)
  const [picked,setPicked]=useState<Target>()
  const [edits,setEdits]=useState<Edits>({})
  const changes=Object.values(edits)
  const pending=changes.length>0
  const [refreshing,setRefreshing]=useState(false)
  useEffect(()=>{
    if(!pending) return
    const warn=(e:BeforeUnloadEvent)=>{if(dirty.current!==null) e.preventDefault()}
    function leave(e:MouseEvent) {
      if(!e.ctrlKey&&!e.metaKey&&e.target instanceof Element&&e.target.closest('a[href]')&&!discardChanges()){
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload',warn)
    document.addEventListener('click',leave,true)
    return ()=>{
      window.removeEventListener('beforeunload',warn)
      document.removeEventListener('click',leave,true)
    }
  },[pending,discardChanges,dirty])
  const [notice,setNotice]=useState('')
  const {busy:sending,error,run}=useAction()
  const busy=sending||refreshing
  const reload=()=>update(v=>v+1)
  const feedback=useRef<HTMLParagraphElement>(null)
  useEffect(()=>{
    if (error) {
      feedback.current?.focus({preventScroll:true})
      feedback.current?.scrollIntoView({block:'center'})
    }
  },[error,busy])
  useEffect(()=>{
    let cancelled=false
    client.rpc('team_schedule',{site:site.id,first_day:first}).then(({data,error})=>{
      if (cancelled) return
      setFailed(!!error)
      setRefreshing(false)
      if(error) { setTeam(undefined); return }
      if(dirty.current!==revisionOf(data)&&!discardChanges()) return
      if(!admin&&dirty.current===null) setEdits({})
      setTeam(data)
    })
    return ()=>{cancelled=true}
  },[client,site.id,first,version])

  function mutate(name:string,args:Record<string,unknown>,message:string,saved=false) {
    setNotice('')
    void run(async()=>{
      const {error}=await client.rpc(name,{site:site.id,...args})
      if (error) throw error.code==='P0001'?error.message:error.code==='42501'?
        'Periksa kembali hak akses. Revisi harus disetujui pengelola lain.':'Periksa data dan koneksi lalu coba lagi.'
      if(!admin) setRefreshing(true)
      setNotice(message)
      requestAnimationFrame(()=>document.getElementById('jadwal-actions')?.scrollIntoView({block:'start'}))
      if(name==='set_open_minutes') refresh()
      if(saved) {
        dirty.current=null
        setEdits({})
        setPicked(undefined)
      }
      reload()
    })
  }
  if (!team) return failed?<button className="plain" onClick={reload}>Jadwal tidak termuat · Coba lagi</button>:<p>Memuat tim…</p>
  // Refresh the inputs and their optimistic concurrency IDs together. The
  // planner can target several people and dates, including newly added days.
  const heads=new Map(team.days.map(d=>[keyOf(d),d]))
  const latest=picked&&heads.get(keyOf(picked))
  const revision=revisionOf(team)
  if (team.production&&!admin) return <p>Jadwal DAPUR Produksi dikelola Admin.</p>
  if(settings) return team.production?<p className="panel">DAPUR Produksi · Full 08.30–15.30 atau Libur.</p>:
    <ShiftHours site={site} refreshing={refreshing} templates={team.templates} members={team.staff} session={session} reload={()=>{setRefreshing(true);reload()}}/>
  const editorKey=(picked?keyOf(picked):'new')+'|'+revision
  const last=offset(first,6)
  const requests=admin?team.requests:team.requests.filter(r=>r.day>=first&&r.day<=last)
  const published=team.days.filter(d=>d.status==='published')
  const ready=team.days.filter(d=>d.status==='draft'&&!d.review)
  const decide=(days:Change[],approve=true)=>mutate('publish_schedule',{first_day:first,drafts:days.map(d=>d.id),approve},
    approve?'Jadwal terbit.':'Draf dibatalkan.')
  const name=(id:string)=>team.staff.find(p=>p.id===id)?.name??'Anggota tim'
  function edit(d:Target) {
    if(!admin) {setPicked(d);return}
    if((!picked||keyOf(picked)!==keyOf(d))&&!discardChanges()) return
    setPicked(d)
    requestAnimationFrame(()=>{
      document.querySelector<HTMLElement>('#atur h2')?.focus({preventScroll:true})
      document.getElementById('atur')?.scrollIntoView({block:'start'})
    })
  }

  return <>
    <div className="actions" id="jadwal-actions">
      {!pending&&!!ready.length&&<button className="primary" disabled={busy} onClick={()=>decide(ready)}>Terbitkan pekan · {ready.length} draf</button>}
      {!pending&&!!published.length&&<button className="plain" disabled={busy} onClick={()=>{
        const eligible=published.filter(d=>team.staff.find(p=>p.id===d.person)?.kinds.includes(d.kind))
        if(!eligible.length) {setNotice('Tidak ada jadwal yang sesuai dengan izin shift saat ini.');return}
        if(eligible.length!==published.length&&!confirm((published.length-eligible.length)+' jadwal tidak sesuai izin shift saat ini. Salin '+eligible.length+' jadwal lainnya?')) return
        const entries=eligible.map(d=>{
          const shift=asShift(d)
          const worker=team.staff.find(m=>m.id===d.person)!
          const slots=slotsFor(team.templates,worker.job,choiceOf(shift))
          return {person:d.person,day:offset(d.day,7),kind:d.kind,sessions:admin?shift.sessions:slots}
        })
        if(entries.some(e=>!e.sessions)) {setNotice('Ada jam shift yang belum diatur. Hubungi Admin.');return}
        mutate('save_schedule',{entries},'Jadwal terbit disalin ke draf pekan depan.')
      }}><Copy size={16}/>Salin ke pekan depan</button>}
      {admin&&<button className="plain" disabled={busy} onClick={reload}><RefreshCw size={16}/>Muat ulang</button>}
    </div>
    {requests.length>0&&<section className="panel account"><h2>Menunggu jadwal</h2>
      {requests.map(q=><p key={q.person+q.day}>{q.name} · {display(q.day,{dateStyle:'long'})}</p>)}
    </section>}
    {(notice||error)&&<p ref={feedback} tabIndex={-1} className="feedback" role={error?'alert':'status'}>{error||notice}</p>}
    {team.declined.map(d=><p className="panel" key={d.day+d.person}>Ditolak · {name(d.person)} · {display(d.day)} — {d.note}</p>)}
    <Board team={team} first={first} zone={site.time_zone} heads={heads} edit={edit} busy={busy} edits={admin?undefined:edits} reload={()=>{
      if(pending&&!discardChanges()) return
      if(pending) {setEdits({});setPicked(undefined)}
      setRefreshing(true)
      reload()
    }}/>
    {!admin&&picked&&team.staff.some(m=>m.id===picked.person)&&
      <CaptainShift key={editorKey} team={team} first={first} zone={site.time_zone} target={picked}
        picked={latest} pending={edits} close={()=>setPicked(undefined)} apply={entries=>{
          const next={...edits}
          if(!entries.length) delete next[keyOf(picked)]
          for(const entry of entries) next[keyOf(entry)]=entry
          dirty.current=Object.keys(next).length?revision:null
          setEdits(next)
          setNotice('')
          setPicked(undefined)
        }}/>}
    {pending&&<div className="week-save">
      <button className="primary" disabled={busy} onClick={()=>mutate('save_schedule',{entries:changes},
        changes.length+' draf tersimpan. Periksa status sebelum menerbitkan.',true)}>
        {changes.every(e=>team.staff.some(p=>p.id===e.person&&p.captain))?'Ajukan jadwal':'Simpan draf'} · {changes.length}
      </button>
    </div>}
    <div className={admin?'roster-grid':'week-details'}>
      {admin&&<Planner key={editorKey} team={team} first={first} picked={latest} target={picked} busy={busy} mutate={mutate} markDirty={()=>{dirty.current=revision}}/>}
      <details open={admin||undefined}>
        <summary hidden={admin}>Rincian jadwal · {team.days.length}</summary>
        <section className="panel account">
          <h2>Pekan ini · {team.staff.length} orang</h2>
          {!team.days.length&&<p className="muted">Belum ada draf atau jadwal terbit.</p>}
          {team.days.map(d=>{
            const draft=d.status==='draft'
            return <article className="shift" key={d.id}>
              <div className="intro">
                <strong>{display(d.day,{weekday:'short',day:'numeric',month:'short'})} · {name(d.person)}</strong>
                <span className="season">{draft?d.review?'Perlu persetujuan':'Draf':'Terbit'} · v{d.version}</span>
              </div>
              <p>{shiftName(d)} {d.sessions.map(hours).join(' · ')}</p>
              {d.reason&&<p className="muted">{d.reason}</p>}
              <div className="actions">
                {heads.get(keyOf(d))===d&&
                  <button className="plain" disabled={busy} onClick={()=>edit(d)}><Pencil size={15}/>Atur</button>}
                {draft&&!d.review&&<button className="plain" disabled={busy||pending} onClick={()=>decide([d])}>Terbitkan shift</button>}
                {draft&&d.review&&admin&&<a href={'/jadwal/persetujuan?outlet='+site.id+'&tanggal='+first}>Tinjau pengajuan</a>}
                {draft&&((admin&&!d.review)||d.author===account.id)&&<button className="plain" disabled={busy||pending} onClick={()=>decide([d],false)}>Batalkan draf</button>}
              </div>
            </article>
          })}
        </section>
      </details>
    </div>
    {admin&&!team.production&&team.staff.some(p=>p.captain)&&<section className="panel account">
      <h2>Izin Split · {site.name}</h2>
      <p className="muted">Izinkan Captain mengajukan dua sesi dalam satu hari. Setiap jadwal tetap perlu persetujuan.</p>
      {team.staff.filter(p=>p.captain).map(p=><label key={p.id}>
        <input type="checkbox" checked={p.kinds.includes('split')} disabled={busy}
          onChange={e=>mutate('set_split_permission',{person:p.id,enabled:e.target.checked},'Izin Split diperbarui.')}/> {p.name}
      </label>)}
    </section>}
    {admin&&<form className="account panel" onSubmit={e=>{
      e.preventDefault()
      mutate('set_open_minutes',{minutes:Number(new FormData(e.currentTarget).get('minutes'))},'Jendela absen tersimpan.')
    }}>
      <h2>Jendela absen · {site.name}</h2>
      <p className="muted">Perubahan hanya berlaku untuk sesi baru. Sesi yang sudah dibuat tetap memakai waktu buka semula.</p>
      <label>Menit sebelum sesi<input type="number" name="minutes" defaultValue={site.open_minutes} required min={0} max={1440}/></label>
      <button className="plain" disabled={busy}>Simpan waktu buka</button>
    </form>}
  </>
}

export function WeekNav({first,move,captain=true}:{first:string,move:(day?:string)=>void,captain?:boolean}) {
  return <div className="intro">
    {captain?<label className="week-date">
      <CalendarDays size={16} aria-hidden/>{first.slice(0,7)===offset(first,6).slice(0,7)?Number(first.slice(-2)):display(first)}–{display(offset(first,6),{dateStyle:'medium'})}
      <input aria-label="Tanggal dalam pekan" type="date" value={first} onChange={e=>{if(e.target.value)move(monday(e.target.value))}}/>
    </label>:<h2>{display(first)} – {display(offset(first,6),{dateStyle:'long'})}</h2>}
    <div className="actions">
      <button className="plain" aria-label="Pekan sebelumnya" onClick={()=>move(offset(first,-7))}><ChevronLeft/></button>
      <button className="plain" onClick={()=>move(undefined)}>Pekan ini</button>
      <button className="plain" aria-label="Pekan berikutnya" onClick={()=>move(offset(first,7))}><ChevronRight/></button>
    </div>
  </div>
}

export function Roster(session:Props & {settings?:boolean,initialSite?:string|null}) {
  const settings=!!session.settings
  const dirty=useRef<string|null>(null)
  function discardChanges() {
    if(dirty.current!==null&&!confirm('Buang perubahan jadwal yang belum disimpan dan muat draf terbaru?')) return false
    dirty.current=null
    return true
  }
  const {account,client}=session
  const [sites,setSites]=useState<Site[]>([])
  const [id,setSite]=useState(session.initialSite||account.outlet_id)
  const [version,update]=useState(0)
  const [failed,setFailed]=useState(false)
  const site=sites.find(s=>s.id===id)??sites.find(s=>s.id===account.outlet_id)??sites[0]
  const [selected,select]=useState<string>()
  const first=selected??monday(localDay(new Date(),site?.time_zone??account.time_zone))
  useEffect(()=>{
    let cancelled=false
    client.from('outlets').select('id,name,time_zone,open_minutes,opens_at,closes_at').order('name').then(({data,error})=>{
      if (cancelled) return
      setFailed(!!error)
      setSites(data??[])
    })
    return ()=>{cancelled=true}
  },[client,version])
  const refresh=()=>update(v=>v+1)
  function move(day?:string) {
    const next=day??monday(localDay(new Date(),site?.time_zone??account.time_zone))
    if(next!==first&&discardChanges()) select(day)
  }
  const captain=account.role==='captain'
  return <div className={settings?'account roster hours-settings':captain?'account roster captain-week':'account roster'}>
    <div className="intro"><h1>{settings?'Outlet & jam shift':'Jadwal tim'}</h1>
      {captain&&site&&sites.length===1&&<span className="season">{site.name}</span>}
      {!settings&&!captain&&<div className="actions">
        <a href={site?"/jadwal/jam?outlet="+site.id:"/jadwal/jam"}>Jam shift</a>
        <a href={site?'/jadwal/persetujuan?outlet='+site.id+'&tanggal='+first:'/jadwal/persetujuan'}>Persetujuan jadwal</a>
      </div>}
    </div>
    {failed?<button className="plain" onClick={refresh}>Outlet belum termuat · Coba lagi</button>:site&&<>
      <section className="panel account week-controls">
        <div className="slot">
          {(!captain||sites.length>1)&&<label>Outlet<select value={site.id} onChange={e=>{if(discardChanges()){setSite(e.target.value);select(undefined)}}}>
            {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>}
          {!settings&&!captain&&<label>Tanggal dalam pekan<input type="date" value={first} onChange={e=>{if(e.target.value)move(monday(e.target.value))}}/></label>}
        </div>
        {!settings&&<WeekNav first={first} move={move} captain={captain}/>}
        {settings?<OutletSettings key={site.id} site={site} client={client} refresh={refresh}/>:!captain&&<p className="muted">Waktu lokal · {site.time_zone}</p>}
      </section>
      <Week settings={settings} dirty={dirty} discardChanges={discardChanges} key={site.id+first+(settings?site.name:"")} site={site} session={session} first={first} refresh={refresh}/>
      {settings&&<nav className="actions" aria-label="Jadwal outlet">
        <a href={'/jadwal/tim?outlet='+site.id}>Jadwal tim</a>
        <a href={'/jadwal/persetujuan?outlet='+site.id+'&tanggal='+first}>Persetujuan jadwal</a>
      </nav>}
    </>}
  </div>
}
