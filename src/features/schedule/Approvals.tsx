import { useEffect, useState } from 'react'
import { useAction, type Props } from '../account/account'
import { display, hours, monday, shiftName, type Day } from './pattern'

type Queue='schedule_inbox'|'schedule_decisions'|'account_inbox'
type Request=Day & {accepted?:boolean,note?:string,reviewer?:string,decided:string,profile?:boolean,device?:boolean,site:string,name:string,position:string,author:string,by:string,reason:string|null,previous:Day|null,ownerOnly:boolean}
const describe=(day:Day)=>[shiftName(day),...day.sessions.map(hours)].join(' · ')

export function Approvals({client,account}:Props) {
  const [queue,setQueue]=useState<Queue>('schedule_inbox')
  const [data,setData]=useState<Request[]>()
  const [failed,setFailed]=useState(false)
  const [filter,select]=useState('')
  const [notice,setNotice]=useState('')
  const [version,bump]=useState(0)
  const {run,busy,error}=useAction()
  const refresh=()=>bump(v=>v+1)
  useEffect(()=>{
    let cancelled=false
    client.rpc(queue).then(({data,error})=>{
      if(cancelled) return
      setFailed(!!error)
      setData(error?undefined:data)
    })
    return ()=>{cancelled=true}
  },[client,version,queue])
  function show(next:Queue) {
    if(next===queue) return
    setNotice('')
    select('')
    setData(undefined)
    setQueue(next)
  }
  const sites=new Map(data?.map(d=>[d.site,d.outlet]))
  const active=sites.has(filter)?filter:''
  const requests=data?.filter(d=>!active||d.site===active)
  function decide(d:Request,note?:string) {
    setNotice('')
    void run(async()=>{
      const {error}=note===undefined
        ?await client.rpc('publish_schedule',{site:d.site,first_day:monday(d.day),drafts:[d.id]})
        :await client.rpc('reject_schedule',{site:d.site,draft:d.id,note})
      refresh()
      if(error) throw error.code==='P0001'?error.message:'Periksa akses atau muat ulang pengajuan terbaru.'
      setData(old=>old?.filter(row=>row.id!==d.id))
      setNotice(d.name+' · '+display(d.day)+(note===undefined?' disetujui dan terbit.':' ditolak. Alasan tersedia untuk pengaju.'))
    })
  }
  return <div className="account roster approvals">
    <div className="intro"><h1>Persetujuan jadwal</h1><a href="/jadwal/tim">Jadwal tim</a></div>
    <div className="actions" aria-label="Daftar persetujuan">
      <button className="weekday" aria-pressed={queue==='schedule_inbox'} disabled={busy} onClick={()=>show('schedule_inbox')}>Menunggu</button>
      <button className="weekday" aria-pressed={queue==='schedule_decisions'} disabled={busy} onClick={()=>show('schedule_decisions')}>Selesai</button>
      <button className="weekday" aria-pressed={queue==='account_inbox'} disabled={busy} onClick={()=>show('account_inbox')}>Profil &amp; perangkat</button>
    </div>
    <div className="intro">
      <label>Outlet<select value={active} onChange={e=>select(e.target.value)}>
        <option value="">Semua outlet</option>
        {[...sites].map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <button className="plain" onClick={refresh} disabled={busy}>Muat ulang</button>
    </div>
    {(notice||error)&&<p className="feedback" role={error?'alert':'status'}>{error||notice}</p>}
    {failed?<p role="alert">Pengajuan belum termuat. Coba muat ulang.</p>:!requests?<p>Memuat pengajuan…</p>:
      !requests.length?<section className="panel"><h2>{queue==='schedule_decisions'?'Belum ada keputusan':'Tidak ada pengajuan tertunda'}</h2></section>:
      <h2>{queue==='schedule_decisions'?'Keputusan terbaru · '+requests.length:requests.length+' pengajuan menunggu'}</h2>}
    {requests?.map(d=>{
      if(queue==='account_inbox') return <article className="panel account" key={d.person}>
        <h2>{d.name} · {d.position}</h2><p>{d.outlet} · {[d.profile?'Perubahan profil':'',d.device?'Perangkat absen':''].filter(Boolean).join(' dan ')}</p>
        <a href={'/profil/tim/detail?id='+d.person}>Tinjau permintaan akun</a>
      </article>
      const own=account.id===d.author||account.id===d.person
      return <article className="panel account" key={d.id}>
        <div className="intro"><h2>{d.name} · {d.position}</h2><span className="season">{d.outlet}</span></div>
        <strong>{display(d.day,{dateStyle:'full'})}</strong>
        {d.previous&&<p className="muted">Semula · {describe(d.previous)}</p>}
        <p className="session-row">{describe(d)}</p>
        <p>Diajukan oleh {d.by}{d.reason&&' · '+d.reason}</p>
        {queue==='schedule_decisions'?<div>
          <strong>{d.accepted?'Disetujui':'Ditolak'} · {d.reviewer}</strong>
          <p className="muted">{new Date(d.decided).toLocaleString('id-ID',{timeZone:d.zone,dateStyle:'medium',timeStyle:'short',hourCycle:'h23'})}</p>
          {d.note&&<p>{d.note}</p>}
        </div>:own?<p>Menunggu pemeriksa lain.</p>:d.ownerOnly&&account.role!=='owner'?<p>Khusus Owner</p>:<>
          <button className="primary" disabled={busy} onClick={()=>decide(d)}>Setujui dan terbitkan</button>
          <details><summary>Tolak pengajuan</summary>
            <form className="account" onSubmit={e=>{e.preventDefault();decide(d,String(new FormData(e.currentTarget).get('note')))}}>
              <label>Alasan penolakan<input required maxLength={500} name="note"/></label>
              <button className="plain" disabled={busy}>Tolak dan kirim alasan</button>
            </form>
          </details>
        </>}
      </article>
    })}
    <a href="/profil/kehadiran">Tinjau kehadiran tim</a>
  </div>
}
