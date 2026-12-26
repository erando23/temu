import type { Rights } from '../access/Roles'
import { ScheduleDialog } from './ScheduleDialog'
import { grouped, ShareWeek } from './ShareWeek'
import type { Outlet } from '../people/Directory'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'
import { useAction, type Props } from '../account/account'
import { AddOutlet, choiceOf, labels, ranges, OutletSettings, ShiftHours, slotsFor, type Choice, type Member, type Template } from './ShiftHours'
import { localDay } from './session'
import { asShift, clock, display, hours, monday, offset, shiftName, weekdays, type Day, type Shift } from './pattern'

type Site=Outlet
export type Change=Day & {author:string,review:boolean,ownerOnly:boolean,reason:string|null}
export type Target=Pick<Change,'person'|'day'>
export const keyOf=(row:Target)=>row.person+'|'+row.day
export type Team={
  required?:string[],
  rights:Rights|null,
  staff:Member[], production:boolean, days:Change[], templates:Template[],
  declined:{person:string,day:string,note:string}[],
  requests:{person:string,name:string,day:string}[]
}
const revisionOf=(team:Team)=>team.days.map(d=>d.id+':'+d.status).sort().join('|')
type Entry=Target & Shift & {choice:Choice,reason:string,expected?:string}
type Edits=Record<string,Entry>

const copyWeekEnabled=false
const choices=Object.keys(labels) as Choice[]
const kindOf=(id:Choice)=>id==='night'?'regular':id
function timesFor(team:Team,person:Member,id:Choice){
  if(person.kinds.includes(kindOf(id))) return slotsFor(team.templates,person.job,id,team.production)
}

export function copyWeek(team:Team,previous:Day[],first:string,scope:string,shift:number,today:string):Entry[]{
  const occupied=new Set(team.days.map(keyOf))
  const people=new Map(team.staff.filter(p=>!scope||scope==='job:'+p.position||scope==='person:'+p.id).map(p=>[p.id,p]))
  const start=offset(first,-7)
  const result:Entry[]=[]
  for(const source of previous){
    const member=people.get(source.person)
    if(!member||source.status!=='published'||source.kind==='leave'||source.day<start||source.day>=first) continue
    const index=(new Date(source.day).getUTCDay()+6+shift)%7
    const target={person:member.id,day:offset(first,index)}
    if(target.day<=today||occupied.has(keyOf(target))) continue
    const choice=choiceOf(asShift(source))
    const sessions=timesFor(team,member,choice)
    if(!sessions) continue
    result.push({...target,choice,kind:kindOf(choice),sessions,reason:''})
    occupied.add(keyOf(target))
  }
  return result
}

function needsReason(target:Target,sessions:Shift['sessions'],zone:string,published?:Change){
  const now=new Date()
  const today=localDay(now,zone)
  return target.day<today||target.day===today&&(
    sessions[0].start<=clock(now.toISOString(),zone)||
    (published&&(!published.sessions.length||Date.parse(published.sessions[0].start)<=+now)))
}

function ShiftPicker({team,target,picked,pending,apply,close,zone,children,readOnly}:{
  team:Team,target:Target,picked?:Change,pending:Edits,zone:string,children?:ReactNode,readOnly:boolean,
  apply:(entry?:Entry)=>void,close:()=>void
}) {
  const person=team.staff.find(m=>m.id===target.person)!
  const edit=pending[keyOf(target)]
  const current=edit?.choice??(picked&&picked.kind!=='leave'?choiceOf(asShift(picked)):undefined)
  const [reason,write]=useState(edit?.reason??(picked?.status==='draft'?picked.reason??'':''))
  const history=team.days.filter(d=>keyOf(d)===keyOf(target))
  const slots=(choice:Choice)=>timesFor(team,person,choice)
  const options=choices.filter(id=>person.kinds.includes(kindOf(id)))
  const reasonInput=useRef<HTMLInputElement>(null)
  const [missing,setMissing]=useState(false)
  function choose(choice:Choice,sessions:Shift['sessions']) {
    const published=history.find(d=>d.status==='published')
    if(choice!=='off'&&!reason.trim()&&needsReason(target,sessions,zone,published)){
      setMissing(true)
      requestAnimationFrame(()=>reasonInput.current?.focus())
      return
    }
    apply({...target,choice,kind:kindOf(choice),sessions,reason:choice==='off'?'':reason.trim(),expected:picked?.id})
  }
  return <ScheduleDialog close={close}>
    <div className="account">
      <div className="intro">
        <div><h2 id="sheet-title">{person.name}</h2>
          <p className="muted">{display(target.day,{dateStyle:'full'})}</p>
        </div>
        <button className="plain" aria-label="Tutup" onClick={close}><X size={21}/></button>
      </div>
      {history.map(d=><div key={d.id}>
        <strong>{d.status==='draft'?d.review?'Perlu persetujuan':'Draf':'Terbit'} · {shiftName(d)} {d.sessions.map(hours).join(' · ')}</strong>
        {d.reason&&<p className="muted">{d.reason}</p>}
      </div>)}
      {!readOnly&&<>
        {(missing||reason||history.some(d=>d.status==='published'&&d.day<=localDay(new Date(),zone)&&d.sessions.length>0))&&<label>Alasan perubahan jika shift sudah dimulai atau sudah ada bukti kehadiran
          <input ref={reasonInput} maxLength={500} value={reason} onChange={e=>write(e.target.value)}/>
          {missing&&!reason.trim()&&<span role="alert">Isi alasan. Pilih kembali shift.</span>}
        </label>}
        <div className="shift-options" role="group" aria-label="Pilih shift">
          {options.map(id=>{
            const times=slots(id)
            return <button key={id} disabled={!times} aria-pressed={current===id} onClick={()=>times&&choose(id,times)}>
              <strong>{labels[id]}</strong>
              {id!=='off'&&<small>{times?ranges(times):'Belum diatur'}</small>}
            </button>
          })}
        </div>
        {options.some(id=>!slots(id))&&<p className="muted">Hubungi Manager jika jam shift belum diatur.</p>}
        {person.captain&&<p className="muted">Captain dapat menyetujui jadwal sendiri jika shift belum dimulai dan belum ada bukti kehadiran.</p>}
        {edit&&<button className="plain" onClick={()=>apply()}>Urungkan pilihan</button>}
      </>}
      {children}
    </div>
  </ScheduleDialog>
}

export function Board({team,first,zone,heads,edit,busy,edits,reload,review,readOnly=false,quickApply}:{
  team:Team,first:string,zone:string,heads:Map<string,Change>,edit:(d:Target)=>void,busy:boolean,edits?:Edits,readOnly?:boolean,reload:()=>void
  quickApply?:(entry:Entry)=>void
  review?:{state:(d:Change)=>string,position:string,filter:(position:string)=>void,visible:Change[]}
}) {
  const today=localDay(new Date(),zone)
  const [position,setPosition]=useState('')
  const filter=review?review.position:position
  const setFilter=review?review.filter:setPosition
  const staff=team.staff.filter(p=>!filter||filter===p.position)
  const hidden=filter&&edits?Object.values(edits).filter(e=>!staff.some(p=>p.id===e.person)).length:0
  const dates=weekdays.map((_,i)=>offset(first,i))
  const [quick,setQuick]=useState<Choice>()
  const options=quickApply?choices.filter(id=>staff.some(p=>timesFor(team,p,id))):[]
  const active=quick&&options.includes(quick)?quick:undefined
  function pick(target:Target,person:Member,filled:boolean){
    // Existing shifts always open the editor, even when a shortcut is active.
    if(!filled&&quickApply&&active){
      const sessions=timesFor(team,person,active)
      if(sessions&&(active==='off'||!needsReason(target,sessions,zone))){
        quickApply({...target,choice:active,kind:kindOf(active),sessions,reason:''})
        return
      }
    }
    edit(target)
  }
  const counts=new Map<string,number>()
  function row(person:Member){
    const cells=dates.map(day=>{
      const target={person:person.id,day}
      const key=keyOf(target)
      const d=heads.get(key)
      const entry=edits?.[key]
      const shift=entry??d
      const name=entry?labels[entry.choice]:d?shiftName(d).replace('Shift ','').replace('Hari ','').replace('Split shift','Split'):''
      const state=review&&d?review.state(d):entry?'Belum disimpan':d?.status==='draft'?d.review?'Perlu persetujuan':'Draf':d?'Terbit':''
      if(state&&!review) counts.set(state,(counts.get(state)??0)+1)
      return {target,shift,name,state}
    })
    return cells
  }
  const groups=grouped(staff).map(([label,people])=>({label,rows:people.map(p=>({p,cells:row(p)}))}))
  if(review) for(const d of review.visible) {
    const state=review.state(d)
    counts.set(state,(counts.get(state)??0)+1)
  }
  const emptyLabel=review||readOnly?'Kosong':'+ Atur'
  return <section className="panel calendar board weekly" aria-label="Jadwal per orang">
    <div className="intro">
      <h2>{staff.length} karyawan</h2>
      <button className="plain" aria-label="Muat ulang" onClick={reload} disabled={busy}><RefreshCw size={17}/></button>
      <select aria-label="Saring tim" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">Semua jabatan</option>
        {[...new Set(team.staff.map(p=>p.position))].map(p=><option key={p}>{p}</option>)}
      </select>
    </div>
    {hidden>0&&<p role="status">{hidden} pilihan yang tidak terlihat karena filter juga akan disimpan. <button className="plain" onClick={()=>setFilter('')}>Tampilkan semua</button></p>}
    {staff.length>0&&edits&&!readOnly&&!quickApply&&<p className="muted">Ketuk hari di bawah nama untuk memilih shift.</p>}
    <div className="week-key">
      {[...counts].map(([state,count])=><span key={state} data-status={state}>{state} {count}</span>)}
    </div>
    <div className="week-heading">
      {options.length>0&&<>
        <div className="quick-shifts" role="group" aria-label="Isi cepat">
          {options.map(id=><button key={id} type="button" disabled={busy} aria-pressed={active===id}
            data-shift={id==='regular'?'Rimbun':id==='night'?'Senja':id}
            onClick={()=>setQuick(active===id?undefined:id)}>{labels[id]}</button>)}
        </div>
        <small aria-live="polite">{active?'Ketuk + untuk menerapkan '+labels[active]+'. Ketuk lagi '+labels[active]+' untuk selesai.':'Pilih shift untuk mengisi jadwal dengan cepat atau ketuk tanggal.'}</small>
      </>}
      <div className="days">
        {dates.map((day,i)=><div key={day} aria-current={day===today?'date':undefined}>
          {weekdays[i]}<strong>{Number(day.slice(-2))}</strong>
        </div>)}
      </div>
    </div>
    {!team.staff.length&&<p>Belum ada anggota tim pekan ini.</p>}
    {groups.map(({label,rows})=><section className="job-group" key={label}>
      <h3>{label} <span>{rows.length}</span></h3>
      {rows.map(({p,cells})=><div className="member" key={p.id}>
      <div className="staff-name"><span aria-hidden>{p.name.split(' ').map(w=>w[0]).join('').slice(0,2)}</span>
        <div><strong>{p.name}</strong><small>{p.captain?'Captain':p.position}</small></div>
        <small className="week-count">{cells.filter(c=>c.shift).length}/7 hari</small>
      </div>
      {cells.map(({target,shift,name,state})=>
        <button key={target.day} className="team-cell" disabled={busy||(!shift&&(readOnly||!!review))}
          data-shift={shift?.kind==='regular'?shift.sessions[0]?.theme:shift?.kind}
          data-status={state}
          aria-label={[p.name,display(target.day),name||emptyLabel,state].join(' ')} onClick={()=>pick(target,p,!!shift)}>
          {name||(review||readOnly?'–':'+')}
        </button>
      )}
      </div>)}
    </section>)}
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
  const copyRequest=useRef<AbortController|null>(null)
  useEffect(()=>()=>copyRequest.current?.abort(),[])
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
      if(dirty.current===null) setEdits({})
      setTeam(data)
    })
    return ()=>{cancelled=true}
  },[client,site.id,first,version])

  function mutate(name:string,args:Record<string,unknown>,message:string,saved=false) {
    setNotice('')
    void run(async()=>{
      const {error}=await client.rpc(name,{site:site.id,...args})
      if (error) throw error.code==='P0001'?error.message:error.code==='42501'?
        'Periksa hak akses. Pengelola lain harus menyetujui revisi.':'Periksa data dan koneksi. Coba lagi.'
      setRefreshing(true)
      setNotice(message)
      requestAnimationFrame(()=>document.getElementById('jadwal-actions')?.scrollIntoView({block:'start'}))
      if(saved) {
        dirty.current=null
        setEdits({})
        setPicked(undefined)
      }
      reload()
    })
  }
  if (!team) return failed?<button className="plain" onClick={reload}>Gagal memuat jadwal · Coba lagi</button>:<p>Memuat tim…</p>
  const heads=new Map(team.days.map(d=>[keyOf(d),d]))
  const latest=picked&&heads.get(keyOf(picked))
  const revision=revisionOf(team)
  if (team.production&&!admin) return <p>Manager mengelola jadwal DAPUR Produksi.</p>
  if(settings){
    if(!team.rights?.hours) return <p className="panel">Hanya pengelola yang mendapat izin Owner yang dapat mengubah outlet dan jam shift di sini.</p>
    return <>
      <section className="panel account"><OutletSettings site={site} client={client} refresh={refresh}/></section>
      {team.production?<p className="panel">DAPUR Produksi · Full 08.30–15.30 atau Libur.</p>:
        <ShiftHours site={site} refreshing={refreshing} templates={team.templates} members={team.staff}
          session={session} reload={()=>{setRefreshing(true);reload()}}/>}
    </>
  }
  const canPlan=admin||!!team.rights?.planning
  const canPublish=admin?!!team.rights?.approval:canPlan
  const editorKey=(picked?keyOf(picked):'new')+'|'+revision
  const last=offset(first,6)
  const requests=admin?team.requests:team.requests.filter(r=>r.day>=first&&r.day<=last)
  const ready=team.days.filter(d=>d.status==='draft'&&(d.person===account.id?!admin&&!d.ownerOnly:!d.review))
  function apply(target:Target,entry?:Entry){
    const next={...edits}
    if(entry) next[keyOf(target)]=entry
    else delete next[keyOf(target)]
    dirty.current=Object.keys(next).length?revision:null
    setEdits(next)
    setNotice('')
    setPicked(undefined)
  }
  const decide=(days:Change[],approve=true)=>mutate('publish_schedule',{first_day:first,drafts:days.map(d=>d.id),approve},
    approve?'Jadwal terbit.':'Draf dibatalkan.')
  const name=(id:string)=>team.staff.find(p=>p.id===id)?.name??'Anggota tim'

  function prepareCopy(form:FormData){
    if(!team||pending||busy) return
    setNotice('')
    void run(async()=>{
      const request=new AbortController()
      copyRequest.current=request
      const {data,error}=await client.rpc('team_schedule',{site:site.id,first_day:offset(first,-7)}).abortSignal(request.signal)
      if(request.signal.aborted) return
      if(error||!data) throw 'Gagal memuat jadwal pekan sebelumnya. Periksa hak akses dan koneksi.'
      const entries=copyWeek(team,data.days,first,String(form.get('scope')),Number(form.get('shift')),localDay(new Date(),site.time_zone))
      if(!entries.length) throw 'Tidak ada jadwal terbit yang cocok untuk kolom kosong pada tanggal mendatang.'
      dirty.current=revision
      setEdits(Object.fromEntries(entries.map(e=>[keyOf(e),e])))
      setNotice(entries.length+' pilihan belum disimpan. Periksa jam dan hari libur sebelum menyimpan.')
    })
  }

  return <>
    {!canPlan?<p className="panel">Anda hanya dapat melihat jadwal. Minta izin Owner untuk menyusunnya.</p>:
      !canPublish&&<p className="panel">Anda dapat membuat draf. Anda perlu izin Owner untuk menerbitkan atau menyetujui jadwal.</p>}
    <div className="actions" id="jadwal-actions">
      {admin&&canPublish&&!pending&&<a className="plain acc-link" href={'/jadwal/persetujuan?outlet='+site.id+'&tanggal='+first}>
        Setujui jadwal{team.days.some(d=>d.status==='draft')?' · '+team.days.filter(d=>d.status==='draft').length+' draf':''}
      </a>}
      {canPublish&&!pending&&!!ready.length&&<button className="primary" disabled={busy} onClick={()=>decide(ready)}>Setujui dan terbitkan jadwal sepekan · {ready.length} draf</button>}
    </div>
    <ShareWeek client={client} team={team} site={site} first={first} disabled={pending||busy} refresh={reload}/>
    {requests.length>0&&<details className="panel week-details"><summary>Menunggu jadwal · {requests.length}</summary>
      {requests.map(q=><p key={q.person+q.day}>{q.name} · {display(q.day,{dateStyle:'long'})}</p>)}
    </details>}
    {(notice||error)&&<p ref={feedback} tabIndex={-1} className="feedback" role={error?'alert':'status'}>{error||notice}</p>}
    {team.declined.length>0&&<details className="panel week-details"><summary>Ditolak · {team.declined.length}</summary>
      {team.declined.map(d=><p key={d.day+d.person}>Ditolak · {name(d.person)} · {display(d.day)} — {d.note}</p>)}
    </details>}
    <Board team={team} first={first} zone={site.time_zone} heads={heads} edit={setPicked} busy={busy} edits={edits} readOnly={!canPlan}
      quickApply={!admin&&canPlan?entry=>apply(entry,entry):undefined} reload={()=>{
      if(pending&&!discardChanges()) return
      if(pending) {setEdits({});setPicked(undefined)}
      setRefreshing(true)
      reload()
    }}/>
    {picked&&team.staff.some(m=>m.id===picked.person)&&
      <ShiftPicker readOnly={!canPlan} key={editorKey} team={team} zone={site.time_zone} target={picked}
        picked={latest} pending={edits} close={()=>setPicked(undefined)} apply={entry=>apply(picked,entry)}>
        {canPublish&&latest?.status==='draft'&&<div className="actions">
          {ready.includes(latest)&&<button className="plain" disabled={busy||pending}
            onClick={()=>{setPicked(undefined);decide([latest])}}>{latest.person===account.id?'Setujui jadwal sendiri':'Terbitkan shift'}</button>}
          {latest.person===account.id&&!ready.includes(latest)&&<p>Pengelola lain harus menyetujui jadwal pribadi Anda.</p>}
          {latest.review&&admin&&latest.person!==account.id&&<a href={'/jadwal/persetujuan?outlet='+site.id+'&tanggal='+first}>Tinjau pengajuan</a>}
          {((admin&&!latest.review)||latest.author===account.id)&&<button className="plain" disabled={busy||pending}
            onClick={()=>{setPicked(undefined);decide([latest],false)}}>Batalkan draf</button>}
        </div>}
      </ShiftPicker>}
    {canPlan&&pending&&<div className="week-save">
      <button className="primary" disabled={busy} onClick={()=>mutate('save_schedule',{entries:changes},
        changes.length+' draf tersimpan. Periksa status sebelum menerbitkan.',true)}>
        Simpan draf · {changes.length}
      </button>
    </div>}
    {copyWeekEnabled&&canPlan&&last>localDay(new Date(),site.time_zone)&&<details className="panel week-details">
      <summary>Salin dan geser jadwal pekan sebelumnya</summary>
      <form className="account" onSubmit={e=>{e.preventDefault();prepareCopy(new FormData(e.currentTarget))}}>
        <p className="muted">Gunakan shift dan hari libur yang sudah terbit pada {display(offset(first,-7))}–{display(offset(first,-1))} dengan jam terbaru. Temu hanya mengisi sel kosong mulai besok. Temu melewati cuti dan shift yang tidak tersedia.</p>
        <label>Tujuan salinan<select name="scope">
          <option value="">Semua karyawan outlet ini</option>
          <optgroup label="Jabatan">{[...new Set(team.staff.map(p=>p.position))].map(job=>
            <option key={job} value={'job:'+job}>{job}</option>)}</optgroup>
          <optgroup label="Karyawan">{team.staff.map(p=><option key={p.id} value={'person:'+p.id}>{p.name} · {p.position}</option>)}</optgroup>
        </select></label>
        <label>Rotasi hari<select name="shift">
          {weekdays.map((day,i)=><option key={day} value={i}>{i?'Geser '+i+' hari · Senin → '+day:'Hari yang sama'}</option>)}
        </select></label>
        <button className="plain" disabled={busy||pending}>Siapkan salinan</button>
        {pending&&<small>Simpan atau batalkan pilihan sebelum menyalin lagi.</small>}
      </form>
    </details>}
    {['admin','owner'].includes(account.role)&&<a href={'/profil/tim/akses?outlet='+site.id}>Hak akses dan izin Split · {site.name}</a>}
    {admin&&team.rights?.attendance&&<a href={'/profil/aturan-absensi?outlet='+site.id}>Aturan absensi dan QR · {site.name}</a>}
  </>
}

export function WeekNav({first,move}:{first:string,move:(day?:string)=>void}) {
  return <div className="intro">
    <label className="week-date">
      <CalendarDays size={16} aria-hidden/>{first.slice(0,7)===offset(first,6).slice(0,7)?Number(first.slice(-2)):display(first)}–{display(offset(first,6),{dateStyle:'medium'})}
      <input aria-label="Tanggal dalam pekan" type="date" value={first} onChange={e=>{if(e.target.value)move(monday(e.target.value))}}/>
    </label>
    <div className="actions">
      <button className="plain" aria-label="Pekan sebelumnya" onClick={()=>move(offset(first,-7))}><ChevronLeft/></button>
      <button className="plain" onClick={()=>move(undefined)}>Pekan ini</button>
      <button className="plain" aria-label="Pekan berikutnya" onClick={()=>move(offset(first,7))}><ChevronRight/></button>
    </div>
  </div>
}

export function Roster(session:Props & {settings?:boolean,initialSite?:string|null,initialDate?:string}) {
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
  const [selected,select]=useState(session.initialDate?monday(session.initialDate):undefined)
  const first=selected??monday(localDay(new Date(),site?.time_zone??account.time_zone))
  useEffect(()=>{
    let cancelled=false
    client.from('outlets').select('id,name,time_zone,opens_at,closes_at').order('name').then(({data,error})=>{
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
  return <div className={settings?'account roster hours-settings':'account roster captain-week'}>
    <div className="intro"><h1>{settings?'Outlet dan jam shift':'Jadwal tim'}</h1>
      {settings&&['admin','owner'].includes(account.role)&&<AddOutlet client={client} created={id=>{
        setSite(id)
        select(undefined)
        refresh()
      }}/>}
      {captain&&site&&sites.length===1&&<span className="season">{site.name}</span>}
      {!settings&&!captain&&<div className="actions">
        <a href={site?"/jadwal/jam?outlet="+site.id:"/jadwal/jam"}>Jam shift</a>
      </div>}
    </div>
    {failed?<button className="plain" onClick={refresh}>Gagal memuat outlet · Coba lagi</button>:site&&<>
      <section className="panel account week-controls">
        <div className="slot">
          {(!captain||sites.length>1)&&<label>Outlet<select value={site.id} onChange={e=>{if(discardChanges()){setSite(e.target.value);select(undefined)}}}>
            {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>}
        </div>
        {!settings&&<WeekNav first={first} move={move}/>}
      </section>
      <Week refresh={refresh} settings={settings} dirty={dirty} discardChanges={discardChanges} key={site.id+first+(settings?site.name:"")} site={site} session={session} first={first}/>
      {settings&&<nav className="actions" aria-label="Jadwal outlet">
        <a href={'/profil/aturan-absensi?outlet='+site.id}>Aturan absensi dan QR</a>
        <a href={'/jadwal/tim?outlet='+site.id}>Jadwal tim</a>
        <a href={'/jadwal/persetujuan?outlet='+site.id+'&tanggal='+first}>Persetujuan jadwal</a>
      </nav>}
    </>}
  </div>
}
