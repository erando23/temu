import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ShareWeek } from './ShareWeek'
import { useAction, type Props } from '../account/account'
import { display, hours, monday, offset, shiftName, type Day } from './pattern'
import { localDay } from './session'
import { ScheduleDialog } from './ScheduleDialog'
import { Board, keyOf, WeekNav, type Change, type Team } from './Roster'

type Queue='schedule_inbox'|'schedule_decisions'|'account_inbox'
type Request=Day & {reset?:string,nik:string,requestedAt?:string,accepted?:boolean,note?:string,reviewer?:string,started?:boolean,decided:string,profile?:boolean,device?:boolean,site:string,name:string,position:string,author:string,by:string,reason:string|null,previous:Day|null,ownerOnly:boolean}
type Site={id:string,name:string,time_zone:string}
const describe=(day:Day)=>[shiftName(day),...day.sessions.map(hours)].join(' · ')

export function Approvals({client,account,url,initialDate}:Props&{url:URL,initialDate?:string}) {
  const [queue,setQueue]=useState<Queue>(url.searchParams.get('tab')==='akun'?'account_inbox':'schedule_inbox')
  const [sites,setSites]=useState<Site[]>()
  const [failed,setFailed]=useState(false)
  const [attempt,retry]=useState(0)
  const [id,choose]=useState(url.searchParams.get('outlet')||account.outlet_id)
  const [date,move]=useState(initialDate)
  const [busy,lock]=useState(false)
  useEffect(()=>{
    let live=true
    client.from('outlets').select('id,name,time_zone').order('name').then(({data,error})=>{
      if(!live) return
      setFailed(!!error)
      setSites(data??undefined)
    })
    return ()=>{live=false}
  },[client,attempt])
  const site=sites?.find(s=>s.id===id)??sites?.[0]
  const first=monday(date??localDay(new Date(),site?.time_zone??account.time_zone))
  return <div className="account roster approvals captain-week">
    <div className="intro"><h1>{queue==='account_inbox'?'Persetujuan akun':'Persetujuan jadwal'}</h1><a href={'/jadwal/tim?outlet='+id}>Jadwal tim</a></div>
    <div className="approval-tabs" role="group" aria-label="Daftar persetujuan">
      {([['schedule_inbox','Menunggu'],['schedule_decisions','Selesai'],['account_inbox','Akun dan kata sandi']] as const).map(([key,label])=>
        <button className="weekday" key={key} aria-pressed={queue===key} disabled={busy} onClick={()=>setQueue(key)}>{label}</button>)}
    </div>
    {
      failed?<button className="plain" onClick={()=>retry(n=>n+1)}>Gagal memuat outlet · Coba lagi</button>:
      !site?<p>{sites?'Belum ada outlet.':'Memuat outlet…'}</p>:
      queue!=='schedule_inbox'?<Archive key={queue} client={client} queue={queue} sites={sites!} filter={id?site.id:''} select={choose}/>:<>
        <fieldset disabled={busy} className="panel account week-controls">
          <label>Outlet<select value={site.id} onChange={e=>choose(e.target.value)}>
            {sites?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
          <WeekNav first={first} move={move}/>
        </fieldset>
        <ReviewWeek key={site.id+first} site={site} first={first} client={client} account={account} lock={lock}
          jump={d=>{choose(d.site);move(d.day)}}/>
      </>}
    <a href={'/profil/kehadiran?outlet='+id}>Tinjau kehadiran tim</a>
  </div>
}

function ReviewWeek({client,account,site,first,jump,lock}:Pick<Props,'client'|'account'>&{
  site:Site,first:string,jump:(d:Request)=>void,lock:(busy:boolean)=>void
}) {
  const [snapshot,setSnapshot]=useState<{team:Team,inbox:Request[]}|null>()
  const [position,filter]=useState('')
  const [version,bump]=useState(0)
  const [notice,setNotice]=useState('')
  const [picked,open]=useState<Change|'all'>()
  const [excluded,exclude]=useState<string[]>([])
  const {run,busy,error}=useAction()
  const feedback=useRef<HTMLParagraphElement>(null)
  useEffect(()=>{
    if(snapshot&&(notice||error)) feedback.current?.focus()
  },[snapshot,notice,error])
  function refresh(){setSnapshot(undefined);bump(v=>v+1)}
  useEffect(()=>{
    let live=true
    Promise.all([client.rpc('team_schedule',{site:site.id,first_day:first}),client.rpc('schedule_inbox')])
      .then(([week,queue])=>{
        if(live) setSnapshot(week.error||queue.error?null:{team:week.data,inbox:queue.data})
      })
    return ()=>{live=false}
  },[client,site.id,first,version])
  if(!snapshot) return <>
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {snapshot===null?<button className="plain" onClick={refresh}>Gagal memuat pengajuan · Coba lagi</button>:<p>Memuat jadwal sepekan…</p>}
  </>
  const {team,inbox}=snapshot
  if(!team.rights?.approval) return <p className="panel">Anda perlu izin Owner untuk menyetujui jadwal di {site.name}.</p>
  const heads=new Map(team.days.map(d=>[keyOf(d),d]))
  const requests=new Map(inbox.map(d=>[d.id,d]))
  const members=new Map(team.staff.map(p=>[p.id,p]))
  const otherWeeks=new Map<string,Request>()
  for(const d of inbox) if(d.site!==site.id||monday(d.day)!==first) otherWeeks.set(d.site+monday(d.day),d)
  function restriction(d:Change) {
    if(d.person===account.id) return 'Pengelola lain harus menyetujui jadwal pribadi Anda.'
    const request=requests.get(d.id)
    if(d.review&&!request) return 'Pengajuan berubah. Muat ulang jadwal pekan ini.'
    if(d.author===account.id&&d.review&&request?.started!==false) return 'Menunggu pemeriksa lain.'
    if(request?.ownerOnly&&account.role!=='owner') return 'Khusus Owner'
    if(request?.started&&d.kind!=='off'&&!d.reason)
      return 'Shift sudah dimulai atau sudah ada bukti kehadiran. Isi alasan perubahan di Jadwal tim.'
    return ''
  }
  const state=(d:Change)=>d.status==='published'?'Terbit':restriction(d)?'Terbatas':'Siap'
  const visible=[...heads.values()].filter(d=>members.has(d.person)&&
    (!position||members.get(d.person)?.position===position))
  const drafts=visible.filter(d=>d.status==='draft')
  const ready=drafts.filter(d=>!restriction(d))
  const selected=ready.filter(d=>!excluded.includes(d.id))
  const detail=picked&&picked!=='all'?picked:undefined
  const request=detail&&requests.get(detail.id)
  function decide(items:Change[],note?:string) {
    if(busy||!items.length||items.some(d=>!ready.includes(d))) return
    setNotice('')
    lock(true)
    void run(async()=>{
      try {
        const result=note===undefined
          ?await client.rpc('publish_schedule',{site:site.id,first_day:first,drafts:items.map(d=>d.id)})
          :await client.rpc('reject_schedule',{site:site.id,draft:items[0].id,note})
        if(result.error) throw result.error.code==='P0001'?result.error.message:'Periksa hak akses dan jadwal terbaru. Coba lagi.'
        setNotice(note===undefined?items.length+' draf disetujui dan diterbitkan.':'Pengajuan ditolak. Pengaju dapat melihat alasannya.')
      } finally {
        lock(false)
        open(undefined)
        exclude([])
        refresh()
      }
    })
  }
  function info(d:Change) {
    const r=requests.get(d.id)
    const original=r?.previous??team.days.find(p=>p.status==='published'&&p.person===d.person&&p.day===d.day)
    const by=r?.by??members.get(d.author)?.name
    return <>
      {original&&d.status==='draft'&&<small>Semula · {describe(original)}</small>}
      <span>{describe(d)}</span>
      {by&&<small>Diajukan oleh {by}</small>}
      {d.reason&&<small>{d.reason}</small>}
    </>
  }
  return <>
    {otherWeeks.size>0&&<details className="other-weeks">
      <summary>Pengajuan lain · {otherWeeks.size}</summary>
      {[...otherWeeks.values()].map(d=><button className="plain" key={d.id} onClick={()=>jump(d)}>
        {d.outlet} · {display(monday(d.day))}–{display(offset(monday(d.day),6),{dateStyle:'medium'})}
      </button>)}
    </details>}
    {(notice||error)&&<p ref={feedback} tabIndex={-1} className="feedback" role={error?'alert':'status'}>{error||notice}</p>}
    <ShareWeek team={team} client={client} site={site} first={first} disabled={busy} refresh={refresh}/>
    <Board team={team} first={first} zone={site.time_zone} heads={heads} busy={busy} reload={refresh}
      review={{state,position,filter,visible}} edit={t=>open(heads.get(keyOf(t)))}/>
    {!drafts.length?<p className="muted">Tidak ada draf yang sesuai dengan pilihan ini.</p>:
      <div className="week-save">
        {!ready.length&&<p className="muted">Ketuk shift untuk melihat alasan pembatasan.</p>}
        {ready.length>0&&<button className="primary" disabled={busy} onClick={()=>{exclude([]);open('all')}}>
          Setujui jadwal sepekan · {ready.length} draf
        </button>}
      </div>}
    {picked&&<ScheduleDialog close={()=>{if(!busy)open(undefined)}}>
      <div className="account">
        <div className="intro sheet-heading">
          <h2 id="sheet-title">{detail?members.get(detail.person)?.name:'Periksa jadwal'}</h2>
          <button className="plain" aria-label="Tutup" disabled={busy} onClick={()=>open(undefined)}><X size={20}/></button>
        </div>
        {detail?<>
          <strong>{site.name} · {display(detail.day,{dateStyle:'full'})}</strong>
          <div className="shift-info">{info(detail)}</div>
          {detail.status==='published'?<p>Sudah terbit</p>:restriction(detail)?<p>{restriction(detail)}</p>:<>
            <button className="primary" disabled={busy} onClick={()=>decide([detail])}>Setujui dan terbitkan</button>
            {request&&detail.author!==account.id&&<details><summary>Tolak pengajuan</summary>
              <form className="account" onSubmit={e=>{e.preventDefault();decide([detail],String(new FormData(e.currentTarget).get('note')))}} >
                <label>Alasan penolakan<input required maxLength={500} name="note"/></label>
                <button className="plain" disabled={busy}>Tolak dan kirim alasan</button>
              </form>
            </details>}
          </>}
        </>:<>
          <strong>{site.name} · {display(first)}–{display(offset(first,6),{dateStyle:'medium'})}</strong>
          <p>{new Set(selected.map(d=>d.person)).size} karyawan · {selected.length} draf{position&&' · '+position}</p>
          <div className="batch-list">{ready.map(d=>
            <label key={d.id}>
              <input type="checkbox" checked={!excluded.includes(d.id)} disabled={busy}
                onChange={e=>exclude(e.target.checked?excluded.filter(id=>id!==d.id):[...excluded,d.id])}/>
              <span className="shift-info">
                <strong>{members.get(d.person)?.name} · {display(d.day,{weekday:'short',day:'numeric',month:'short'})}</strong>
                {info(d)}
              </span>
            </label>)}</div>
          <button disabled={busy||!selected.length} className="primary" onClick={()=>decide(selected)}>Setujui dan terbitkan · {selected.length}</button>
        </>}
      </div>
    </ScheduleDialog>}
  </>
}

function Archive({client,queue,sites,filter,select}:Pick<Props,'client'>&{
  queue:Exclude<Queue,'schedule_inbox'>,sites:Site[],filter:string,select:(id:string)=>void
}) {
  const [data,setData]=useState<Request[]|null>()
  const [version,bump]=useState(0)
  useEffect(()=>{
    let live=true
    client.rpc(queue).then(({data,error})=>{if(live)setData(error?null:data)})
    return ()=>{live=false}
  },[client,version,queue])
  const requests=data?.filter(d=>!filter||d.site===filter)
  return <>
    <div className="intro">
      <label>Outlet<select value={filter} onChange={e=>select(e.target.value)}>
        <option value="">Semua outlet</option>
        {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      <button className="plain" onClick={()=>bump(v=>v+1)}>Muat ulang</button>
    </div>
    {data===null?<p role="alert">Gagal memuat pengajuan. Muat ulang halaman.</p>:!requests?<p>Memuat pengajuan…</p>:
      !requests.length?<p>{queue==='schedule_decisions'?'Belum ada keputusan':'Tidak ada pengajuan tertunda'}</p>:
      <h2>{queue==='schedule_decisions'?'Keputusan terbaru · '+requests.length:requests.length+' pengajuan menunggu keputusan'}</h2>}
    {requests?.map(d=>queue==='account_inbox'?<article className="panel account" key={d.person}>
      <h2>{d.name} · {d.position}</h2><p>{[d.outlet,d.profile&&'Perubahan profil',d.device&&'Perangkat absen'].filter(Boolean).join(' · ')}</p>
      {d.reset&&<ResetReview key={d.reset} client={client} request={d} refresh={()=>bump(v=>v+1)}/>}
      {(d.profile||d.device)&&<a href={'/profil/tim/detail?id='+d.person+'&outlet='+d.site}>Tinjau permintaan akun</a>}
    </article>:<article className="panel account" key={d.id}>
      <div className="intro"><h2>{d.name} · {d.position}</h2><span className="season">{d.outlet}</span></div>
      <strong>{display(d.day,{dateStyle:'full'})}</strong>
      <p className="session-row">{describe(d)}</p>
      <p>Diajukan oleh {d.by}{d.reason&&' · '+d.reason}</p>
      <div>
        <strong>{d.accepted?'Disetujui':'Ditolak'} · {d.reviewer}</strong>
        <p className="muted">{new Date(d.decided).toLocaleString('id-ID',{timeZone:d.zone,dateStyle:'medium',timeStyle:'short',hourCycle:'h23'})}</p>
        {d.note&&<p>{d.note}</p>}
      </div>
    </article>)}
  </>
}

function ResetReview({client,request,refresh}:Pick<Props,'client'>&{request:Request,refresh:()=>void}){
  const {busy,run,error}=useAction()
  const [verified,verify]=useState(false)
  const [secret,show]=useState('')
  useEffect(()=>{
    if(!secret) return
    const timer=window.setTimeout(()=>{show('');refresh()},15*60*1000)
    return ()=>window.clearTimeout(timer)
  },[secret])
  function decide(accept:boolean){
    void run(async()=>{
      const {data,error}=await client.rpc('decide_password_reset',{ref:request.reset,accept})
      if(error) throw 'Periksa koneksi. Muat ulang halaman. Permintaan mungkin sudah diputuskan atau kedaluwarsa.'
      if(accept) show(data)
      else refresh()
    })
  }
  if(secret) return <div className="account">
    <p role="status">Pengaturan ulang kata sandi disetujui. Sesi lama sudah berakhir.</p>
    <label>Kata sandi sementara<input readOnly autoComplete="off" value={secret} onFocus={e=>e.target.select()}/></label>
    <p>Berikan kata sandi langsung kepada {request.name}. Kata sandi hanya muncul di sini. Kata sandi berlaku selama 15 menit untuk satu kali penggunaan dan harus segera diganti.</p>
    <button className="primary" onClick={()=>{show('');refresh()}}>Selesai</button>
  </div>
  return <div className="account">
    <strong>Atur ulang kata sandi · {request.nik}</strong>
    {request.requestedAt&&<small>{new Date(request.requestedAt).toLocaleString('id-ID')}</small>}
    <p>Periksa langsung identitas karyawan. Jika Anda menyetujui permintaan ini, sesi lama akan berakhir dan kata sandi akan berubah.</p>
    <label><input type="checkbox" checked={verified} onChange={e=>verify(e.target.checked)}/> Saya sudah memverifikasi identitas karyawan</label>
    <button className="primary" disabled={!verified||busy} onClick={()=>decide(true)}>Setujui pengaturan ulang</button>
    <button className="plain" disabled={busy} onClick={()=>decide(false)}>Tolak pengaturan ulang</button>
    {error&&<p role="alert">{error}</p>}
  </div>
}
